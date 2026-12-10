import path from "node:path";
import { createHash } from "node:crypto";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { prisma } from "@/lib/prisma";
import { logoEnVigueur } from "@/lib/logos-site-regles";

export { logoEnVigueur, type LogoChoisi } from "@/lib/logos-site-regles";

/**
 * LES LOGOS DE FÊTE DU SITE (10/12/2026, décision du user).
 *
 * La console dépose des logos et choisit celui que le SITE affiche — tout de
 * suite (`actif`), ou entre deux dates. Le téléphone n'est pas concerné.
 *
 * 🔴 LE MOINS DE RÉSEAU POSSIBLE :
 *   · l'image est réduite par la console AVANT l'envoi (WebP, 256 px) ;
 *   · son nom est son empreinte : servie avec un cache d'un an, elle n'est
 *     téléchargée qu'une fois par navigateur, et un nouveau logo a un nouveau
 *     nom ;
 *   · la question « quel logo maintenant ? » tient en quelques octets, et le
 *     site la garde en mémoire jusqu'au prochain changement prévu.
 */

export const DOSSIER_LOGOS = path.join(process.cwd(), "storage", "logos");
export const TAILLE_MAX_LOGO = 300 * 1024;
const NOM_FICHIER = /^[0-9a-f]{32}\.webp$/;

export function cheminLogo(fichier: string): string {
  // Le nom vient de nous (`<empreinte>.webp`) ; on refuse tout le reste.
  if (!NOM_FICHIER.test(fichier)) throw new Error("Nom de logo inattendu");
  return path.join(DOSSIER_LOGOS, fichier);
}

/** Un WebP : « RIFF » …… « WEBP ». */
export function estUnWebp(o: Uint8Array): boolean {
  const t = (debut: number, s: string) => [...s].every((c, i) => o[debut + i] === c.charCodeAt(0));
  return o.length > 12 && t(0, "RIFF") && t(8, "WEBP");
}

export async function rangerLogo(octets: Uint8Array): Promise<{ fichier: string; taille: number }> {
  await mkdir(DOSSIER_LOGOS, { recursive: true });
  const fichier = `${createHash("sha256").update(octets).digest("hex").slice(0, 32)}.webp`;
  const provisoire = path.join(DOSSIER_LOGOS, `.${fichier}.${process.pid}.part`);
  await writeFile(provisoire, octets);
  await rename(provisoire, cheminLogo(fichier));
  return { fichier, taille: octets.length };
}

/** Efface le fichier, s'il ne sert plus à aucun autre logo. */
export async function effacerLogoSiOrphelin(fichier: string): Promise<void> {
  if ((await prisma.logoSite.count({ where: { fichier } })) > 0) return;
  await unlink(cheminLogo(fichier)).catch(() => undefined);
}

/*
 * Une courte mémoire, pour absorber une rafale de visites. ⚠️ PAS PLUS DE
 * CINQ SECONDES (recette du 10/12/2026) : chacune des six instances a sa copie,
 * et « oublier » après un clic dans la console ne touche que l'instance qui a
 * reçu le clic. Une mémoire d'une minute faisait voir l'ancien logo aux
 * visiteurs de la minute suivante. La lecture est minuscule, et chaque
 * navigateur ne pose la question qu'une fois par demi-heure.
 */
let memoire: { le: number; valeur: ReturnType<typeof logoEnVigueur> } | null = null;

export function oublierLogoEnVigueur(): void {
  memoire = null;
}

export async function logoDuMoment(): Promise<ReturnType<typeof logoEnVigueur>> {
  const maintenant = Date.now();
  if (memoire && maintenant - memoire.le < 5_000) {
    const pc = memoire.valeur.prochainChangement;
    if (!pc || pc.getTime() > maintenant) return memoire.valeur;
  }
  const lignes = await prisma.logoSite.findMany({
    where: { OR: [{ actif: true }, { debut: { not: null } }] },
    select: { fichier: true, nom: true, actif: true, debut: true, fin: true, majLe: true },
  });
  const valeur = logoEnVigueur(lignes, new Date(maintenant));
  memoire = { le: maintenant, valeur };
  return valeur;
}
