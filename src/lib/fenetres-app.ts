import { createHash } from "node:crypto";
import { mkdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { filtreDepuisCriteres, gelerCriteres, lireCriteres } from "@/lib/gestion/diffusions";
import { type VersionClient } from "@/lib/version-client";

/**
 * LES FENÊTRES DE LA CONSOLE ET L'APK DÉPOSÉ (09/12/2026).
 *
 * Une fenêtre s'affiche au démarrage du site ou du téléphone quand tout est
 * vrai : elle est active, dans ses dates, pour cette plateforme, pour ce
 * numéro de construction, pour ce compte (mêmes critères que les annonces),
 * et pas encore vue si elle ne doit paraître qu'une fois.
 *
 * Seules les applications de ce lot savent afficher une fenêtre : une
 * application sans version n'en reçoit jamais.
 */

export interface BoutonServi {
  libelle: string | null;
  action: "fermer" | "lien" | "mise_a_jour";
  lien: string | null;
}

export interface FenetreServie {
  id: string;
  titre: string;
  texte: string;
  /** Le premier bouton : ce que lisent les applications d'avant le 11/12/2026. */
  bouton: BoutonServi;
  /**
   * Un ou deux boutons (11/12/2026), le premier en tête. Les applications
   * récentes lisent cette liste ; les anciennes n'affichent que `bouton`.
   */
  boutons: BoutonServi[];
  frequence: "une_fois" | "chaque_demarrage";
}

const MAX_FENETRES = 3;

export async function fenetresPour(userId: string, v: VersionClient | null): Promise<FenetreServie[]> {
  if (!v) return [];
  const maintenant = new Date();
  const candidates = await prisma.fenetreApp.findMany({
    where: {
      active: true,
      OR: [{ debut: null }, { debut: { lte: maintenant } }],
      AND: [
        { OR: [{ fin: null }, { fin: { gt: maintenant } }] },
        { OR: [{ plateformes: { isEmpty: true } }, { plateformes: { has: v.plateforme } }] },
        { OR: [{ buildMin: null }, { buildMin: { lte: v.build } }] },
        { OR: [{ buildMax: null }, { buildMax: { gte: v.build } }] },
        {
          OR: [
            { frequence: "chaque_demarrage" },
            { vues: { none: { userId } } },
          ],
        },
      ],
    },
    orderBy: { creeLe: "desc" },
    take: 20,
  });

  const retenues: FenetreServie[] = [];
  for (const f of candidates) {
    if (retenues.length >= MAX_FENETRES) break;
    if (f.criteres && !(await compteVise(userId, f.criteres))) continue;
    const premier = bouton(f.boutonLibelle, f.boutonAction, f.boutonLien);
    retenues.push({
      id: String(f.id),
      titre: f.titre,
      texte: f.texte,
      bouton: premier,
      boutons: f.bouton2Action ? [premier, bouton(f.bouton2Libelle, f.bouton2Action, f.bouton2Lien)] : [premier],
      frequence: f.frequence === "chaque_demarrage" ? "chaque_demarrage" : "une_fois",
    });
  }
  return retenues;
}

function bouton(libelle: string | null, action: string, lien: string | null): BoutonServi {
  const a = (["lien", "mise_a_jour"].includes(action) ? action : "fermer") as BoutonServi["action"];
  return { libelle, action: a, lien: a === "lien" ? lien : null };
}

/** Le compte répond-il aux critères (ceux des annonces) ? Critères illisibles : non. */
async function compteVise(userId: string, brut: Prisma.JsonValue): Promise<boolean> {
  try {
    const criteres = gelerCriteres(lireCriteres(brut));
    if (criteres.conditions.length === 0) return true;
    const n = await prisma.user.count({ where: { AND: [{ id: userId }, filtreDepuisCriteres(criteres)] } });
    return n > 0;
  } catch {
    return false;
  }
}

export async function marquerVue(fenetreId: bigint, userId: string): Promise<void> {
  await prisma.fenetreAppVue.upsert({
    where: { fenetreId_userId: { fenetreId, userId } },
    create: { fenetreId, userId },
    update: { vueLe: new Date() },
  });
}

/* ══════════════ L'APK déposé depuis la console ══════════════ */

/**
 * Rangé sur le disque du backend, à côté des médias locaux : une seule
 * machine sert toutes les instances de l'API. Un seul APK courant ; le
 * précédent est effacé au dépôt suivant.
 */
export const DOSSIER_APK = path.join(process.cwd(), "storage", "application");

export function cheminApk(fichier: string): string {
  // Le nom vient de nous (`alanya-<build>.apk`, ou `alanya-<build>-32bits.apk`
  // pour les anciens téléphones) ; on refuse tout le reste.
  if (!/^alanya-\d{1,10}(-32bits)?\.apk$/.test(fichier)) throw new Error("Nom d'APK inattendu");
  return path.join(DOSSIER_APK, fichier);
}

/**
 * `ancien` : la version 32 bits, pour les anciens téléphones (10/12/2026). La
 * version principale est en 64 bits depuis que la CI construit un APK par
 * type de processeur.
 */
export async function rangerApk(octets: Uint8Array, build: number, ancien = false) {
  await mkdir(DOSSIER_APK, { recursive: true });
  const fichier = `alanya-${build}${ancien ? "-32bits" : ""}.apk`;
  const provisoire = path.join(DOSSIER_APK, `.${fichier}.${process.pid}.part`);
  await writeFile(provisoire, octets);
  await rename(provisoire, cheminApk(fichier));
  const sha256 = createHash("sha256").update(octets).digest("hex");
  const { size } = await stat(cheminApk(fichier));
  return { fichier, taille: size, sha256 };
}

export async function effacerApk(fichier: string | null | undefined) {
  if (!fichier) return;
  await unlink(cheminApk(fichier)).catch(() => undefined);
}

/** Un APK commence par la signature d'une archive zip (« PK\x03\x04 »). */
export function ressembleAUnApk(octets: Uint8Array): boolean {
  return octets.length > 4 && octets[0] === 0x50 && octets[1] === 0x4b && octets[2] === 0x03 && octets[3] === 0x04;
}

/** Le numéro de construction tiré du nom donné par la CI (`alanya-245.apk`). */
export function buildDepuisNom(nom: string): number | null {
  // `alanya-805.apk`, `alanya-805-32bits.apk` (10/12/2026) : le numéro qui suit
  // « alanya- » d'abord — sans quoi « 32bits » se lirait 32.
  const ci = /alanya-(\d{1,7})(?:-32bits)?\.apk$/i.exec(nom);
  if (ci) return Number(ci[1]);
  const m = /(?:^|[^\d])(\d{1,7})(?:[^\d]*)\.apk$/i.exec(nom);
  return m ? Number(m[1]) : null;
}
