import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ErreurAdmin } from "@/lib/gestion/reponses";
import { auteur, ecrireReglage, lireReglage } from "@/lib/gestion/outils";
import { type SessionAdmin } from "@/lib/gestion/session";
import { lireCriteres } from "@/lib/gestion/diffusions";
import { buildPlausible, messageFormat, statistiquesVersions, versionsConnues, type Plateforme } from "@/lib/gestion/versions";
import { buildDepuisNom, effacerApk, rangerApk, ressembleAUnApk } from "@/lib/fenetres-app";
import {
  CLE_APK,
  CLE_REGLAGES_APPLICATION,
  REGLAGES_PAR_DEFAUT,
  lienPageTelechargement,
  oublierReglagesApplication,
  type ApkDepose,
  type ReglagesApplication,
} from "@/lib/version-client";

/**
 * LA PAGE « APPLICATION » DE LA CONSOLE (09/12/2026) : les versions en
 * service, les réglages de mise à jour, l'APK à télécharger, les fenêtres.
 */

/* ══════════════ Réglages ══════════════ */

const buildOuNul = z.union([z.number().int().min(0).max(2_000_000_000), z.null()]);
const reglagesSchema = z
  .object({
    buildMinAndroid: buildOuNul,
    buildMinIos: buildOuNul,
    buildMinWeb: buildOuNul,
    refuserSansVersion: z.boolean(),
    lienPlayStore: z.union([z.string().trim().url().max(300).startsWith("https://"), z.literal(""), z.null()]),
    lienAppStore: z.union([z.string().trim().url().max(300).startsWith("https://"), z.literal(""), z.null()]),
    messageMiseAJour: z.union([z.string().trim().max(500), z.null()]),
    comptesTest: z.array(z.string().trim().regex(/^\d{3,20}$/, "Un compte de test se désigne par son numéro Alanya, en chiffres")).max(10),
  })
  .partial()
  // Le FORMAT de chaque version minimale, selon sa plateforme (11/12/2026) :
  // un numéro Android à la place de celui du site bloquerait tout le monde.
  .superRefine((r, ctx) => {
    for (const [cle, p] of [["buildMinAndroid", "android"], ["buildMinIos", "ios"], ["buildMinWeb", "web"]] as const) {
      const b = r[cle];
      if (b != null && !buildPlausible(p, b)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: messageFormat(p) });
    }
  });

export async function lireReglagesApplication() {
  return (await lireReglage<ReglagesApplication>(CLE_REGLAGES_APPLICATION, REGLAGES_PAR_DEFAUT)).valeur;
}

export async function modifierReglagesApplication(brut: unknown, session: SessionAdmin) {
  const r = reglagesSchema.safeParse(brut);
  if (!r.success) throw new ErreurAdmin(400, r.error.issues[0]?.message ?? "Réglages invalides", "VALIDATION");
  const suivant: ReglagesApplication = { ...(await lireReglagesApplication()), ...r.data };
  if (suivant.lienPlayStore === "") suivant.lienPlayStore = null;
  if (suivant.lienAppStore === "") suivant.lienAppStore = null;
  if (suivant.messageMiseAJour === "") suivant.messageMiseAJour = null;
  session.audit = {
    motif: r.data.refuserSansVersion === undefined ? null
      : r.data.refuserSansVersion ? "refus des applications sans version activé" : "refus des applications sans version levé",
  };
  await ecrireReglage(CLE_REGLAGES_APPLICATION, suivant, session);
  oublierReglagesApplication();
  return suivant;
}

/* ══════════════ APK ══════════════ */

export async function lireApk(): Promise<ApkDepose | null> {
  const r = await prisma.gestionReglage.findUnique({ where: { cle: CLE_APK } });
  const apk = (r?.valeur as unknown as ApkDepose | null) ?? null;
  return apk?.fichier ? apk : null;
}

const TAILLE_MAX_APK = 300 * 1024 * 1024;

/** Dépôt d'un APK : `fichier`, et `build` (sinon tiré du nom), `version` facultative. */
export async function deposerApk(form: FormData, session: SessionAdmin) {
  const fichier = form.get("fichier");
  if (!(fichier instanceof File)) throw new ErreurAdmin(400, "Fichier APK manquant", "VALIDATION");
  if (fichier.size === 0 || fichier.size > TAILLE_MAX_APK) {
    throw new ErreurAdmin(400, "Fichier vide ou trop gros (300 Mo au plus)", "VALIDATION");
  }
  const brutBuild = String(form.get("build") ?? "").trim();
  const build = brutBuild ? Number(brutBuild) : buildDepuisNom(fichier.name);
  if (!build || !Number.isSafeInteger(build) || build < 1) {
    throw new ErreurAdmin(400, "Numéro de construction manquant : indiquez-le", "BUILD_REQUIS");
  }
  const version = String(form.get("version") ?? "").trim().slice(0, 40) || null;
  const octets = new Uint8Array(await fichier.arrayBuffer());
  if (!ressembleAUnApk(octets)) throw new ErreurAdmin(400, "Ce fichier n'est pas un APK", "VALIDATION");

  const precedent = await lireApk();
  /*
   * LA VERSION DES ANCIENS TÉLÉPHONES (10/12/2026) : `variante=ancien` dépose
   * le 32 bits À CÔTÉ du principal, pour le MÊME numéro de construction —
   * deux numéros différents feraient proposer deux versions de l'application.
   */
  if (String(form.get("variante") ?? "") === "ancien") {
    if (!precedent) throw new ErreurAdmin(409, "Déposez d'abord la version principale (64 bits)", "PRINCIPAL_REQUIS");
    if (precedent.build !== build) {
      throw new ErreurAdmin(409, `La version principale est la ${precedent.build} : déposez le 32 bits du même numéro`, "BUILD_DIFFERENT");
    }
    const range = await rangerApk(octets, build, true);
    const apk: ApkDepose = { ...precedent, ancien: range };
    await ecrireReglage(CLE_APK, apk, session);
    if (precedent.ancien && precedent.ancien.fichier !== range.fichier) await effacerApk(precedent.ancien.fichier);
    oublierReglagesApplication();
    session.audit = { motif: `APK anciens téléphones déposé, construction ${build}` };
    return apk;
  }
  const range = await rangerApk(octets, build);
  // Un nouveau numéro principal retire l'ancien 32 bits, qui ne lui correspond plus.
  const ancien = precedent?.ancien && precedent.build === build ? precedent.ancien : null;
  const apk: ApkDepose = { ...range, build, version, deposeLe: new Date().toISOString(), ancien };
  await ecrireReglage(CLE_APK, apk, session);
  if (precedent && precedent.fichier !== apk.fichier) await effacerApk(precedent.fichier);
  if (precedent?.ancien && !ancien) await effacerApk(precedent.ancien.fichier);
  oublierReglagesApplication();
  session.audit = { motif: `APK déposé, construction ${build}` };
  return apk;
}

/* ══════════════ Versions en service ══════════════ */

/**
 * Les appareils vus depuis `jours`, par plateforme et numéro de
 * construction ; plus les comptes dont un téléphone Android n'envoie aucune
 * version (application d'avant ce lot) : ils ont un jeton de notification
 * Android, mais aucune ligne Android dans `appareils_versions`.
 */
export async function versionsEnService(jours = 30) {
  const depuis = new Date(Date.now() - jours * 86_400_000);
  const parBuild = await prisma.appareilVersion.groupBy({
    by: ["plateforme", "build"],
    where: { vuLe: { gte: depuis } },
    _count: { _all: true },
    orderBy: [{ plateforme: "asc" }, { build: "desc" }],
  });
  const comptes = await prisma.$queryRaw<{ plateforme: string; build: number | null; comptes: bigint }[]>`
    SELECT plateforme, build, count(DISTINCT "alanyaID") AS comptes
    FROM appareils_versions WHERE vu_le >= ${depuis}
    GROUP BY plateforme, build`;
  const cle = (p: string, b: number | null) => `${p}/${b ?? ""}`;
  const comptesPar = new Map(comptes.map((c) => [cle(c.plateforme, c.build), Number(c.comptes)]));
  const [androidSansVersion] = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT count(DISTINCT u."alanyaID") AS n
    FROM users u
    WHERE u.last_seen >= ${depuis}
      AND EXISTS (SELECT 1 FROM push_devices d WHERE d."userId" = u."alanyaID" AND d.platform = 'android')
      AND NOT EXISTS (SELECT 1 FROM appareils_versions a WHERE a."alanyaID" = u."alanyaID" AND a.plateforme = 'android')`;
  return {
    jours,
    versions: parBuild.map((l) => ({
      plateforme: l.plateforme,
      build: l.build,
      appareils: l._count._all,
      comptes: comptesPar.get(cle(l.plateforme, l.build)) ?? 0,
    })),
    androidSansVersion: Number(androidSansVersion?.n ?? 0),
  };
}

export async function etatApplication() {
  const [reglages, apk, versions] = await Promise.all([lireReglagesApplication(), lireApk(), versionsEnService()]);
  // Les versions connues (listes déroulantes) et les statistiques (11/12/2026).
  const [connues, statistiques] = await Promise.all([versionsConnues(apk), statistiquesVersions(apk, versions.jours)]);
  return { reglages, apk, versions, connues, statistiques, lienTelechargement: lienPageTelechargement() };
}

/* ══════════════ Fenêtres ══════════════ */

const dateOuNul = z.union([z.string().datetime({ offset: true }), z.null()]);
const fenetreSchema = z
  .object({
    titre: z.string().trim().min(1).max(120),
    texte: z.string().trim().min(1).max(2000),
    boutonLibelle: z.union([z.string().trim().max(60), z.null()]).optional(),
    boutonAction: z.enum(["fermer", "lien", "mise_a_jour"]).default("fermer"),
    boutonLien: z.union([z.string().trim().url().max(500).startsWith("https://"), z.literal(""), z.null()]).optional(),
    // Le second bouton, facultatif (11/12/2026) : nul = pas de second bouton.
    bouton2Libelle: z.union([z.string().trim().max(60), z.null()]).optional(),
    bouton2Action: z.union([z.enum(["fermer", "lien", "mise_a_jour"]), z.null()]).optional(),
    bouton2Lien: z.union([z.string().trim().url().max(500).startsWith("https://"), z.literal(""), z.null()]).optional(),
    plateformes: z.array(z.enum(["android", "ios", "web"])).max(3).default([]),
    buildMin: buildOuNul.optional(),
    buildMax: buildOuNul.optional(),
    criteres: z.unknown().optional(),
    debut: dateOuNul.optional(),
    fin: dateOuNul.optional(),
    frequence: z.enum(["une_fois", "chaque_demarrage"]).default("une_fois"),
    active: z.boolean().default(true),
  })
  .superRefine((f, ctx) => {
    if (f.boutonAction === "lien" && !f.boutonLien) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Le bouton « lien » demande une adresse https" });
    }
    if (f.bouton2Action === "lien" && !f.bouton2Lien) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Le second bouton « lien » demande une adresse https" });
    }
    /*
     * 🔴 UNE PLAGE DE VERSIONS NE VAUT QUE POUR UNE PLATEFORME (11/12/2026) :
     * Android compte 809, le site 29 950 184 — une même plage n'a de sens que
     * pour l'une ou l'autre.
     */
    if (f.buildMin != null || f.buildMax != null) {
      const ps = [...new Set(f.plateformes)];
      if (ps.length !== 1) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pour viser des versions, choisissez une seule plateforme" });
      } else {
        for (const b of [f.buildMin, f.buildMax]) {
          if (b != null && !buildPlausible(ps[0] as Plateforme, b)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: messageFormat(ps[0] as Plateforme) });
          }
        }
      }
    }
    if (f.buildMin != null && f.buildMax != null && f.buildMin > f.buildMax) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Version minimale au-dessus de la maximale" });
    }
    if (f.debut && f.fin && new Date(f.debut) >= new Date(f.fin)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "La fin doit suivre le début" });
    }
  });

function lireFenetre(brut: unknown) {
  const r = fenetreSchema.safeParse(brut);
  if (!r.success) {
    throw new ErreurAdmin(400, r.error.issues[0]?.message ?? "Fenêtre invalide", "VALIDATION");
  }
  const f = r.data;
  // Les critères sont ceux des annonces : validés par le même schéma.
  const criteres = f.criteres == null ? null : lireCriteres(f.criteres);
  return {
    titre: f.titre,
    texte: f.texte,
    boutonLibelle: f.boutonLibelle || null,
    boutonAction: f.boutonAction,
    boutonLien: f.boutonAction === "lien" ? f.boutonLien || null : null,
    bouton2Action: f.bouton2Action ?? null,
    bouton2Libelle: f.bouton2Action ? f.bouton2Libelle || null : null,
    bouton2Lien: f.bouton2Action === "lien" ? f.bouton2Lien || null : null,
    plateformes: [...new Set(f.plateformes)],
    buildMin: f.buildMin ?? null,
    buildMax: f.buildMax ?? null,
    criteres: criteres && criteres.conditions.length ? (criteres as object) : undefined,
    debut: f.debut ? new Date(f.debut) : null,
    fin: f.fin ? new Date(f.fin) : null,
    frequence: f.frequence,
    active: f.active,
  };
}

type LigneFenetre = Awaited<ReturnType<typeof prisma.fenetreApp.findFirstOrThrow>>;

export function presenterFenetre(f: LigneFenetre, vues = 0) {
  return {
    id: Number(f.id),
    titre: f.titre,
    texte: f.texte,
    boutonLibelle: f.boutonLibelle,
    boutonAction: f.boutonAction,
    boutonLien: f.boutonLien,
    bouton2Libelle: f.bouton2Libelle,
    bouton2Action: f.bouton2Action,
    bouton2Lien: f.bouton2Lien,
    plateformes: f.plateformes,
    buildMin: f.buildMin,
    buildMax: f.buildMax,
    criteres: f.criteres,
    debut: f.debut?.toISOString() ?? null,
    fin: f.fin?.toISOString() ?? null,
    frequence: f.frequence,
    active: f.active,
    creePar: f.creePar,
    creeLe: f.creeLe.toISOString(),
    majLe: f.majLe.toISOString(),
    vues,
  };
}

export async function listerFenetres() {
  const lignes = await prisma.fenetreApp.findMany({
    orderBy: { creeLe: "desc" },
    take: 200,
    include: { _count: { select: { vues: true } } },
  });
  return lignes.map((f) => presenterFenetre(f, f._count.vues));
}

export async function creerFenetre(brut: unknown, session: SessionAdmin) {
  const donnees = lireFenetre(brut);
  const f = await prisma.fenetreApp.create({
    data: { ...donnees, criteres: donnees.criteres ?? undefined, creePar: auteur(session) },
  });
  return presenterFenetre(f);
}

export async function modifierFenetre(id: bigint, brut: unknown) {
  const donnees = lireFenetre(brut);
  const existe = await prisma.fenetreApp.count({ where: { id } });
  if (!existe) throw new ErreurAdmin(404, "Fenêtre introuvable", "NOT_FOUND");
  const f = await prisma.fenetreApp.update({
    where: { id },
    data: { ...donnees, criteres: donnees.criteres ?? Prisma.DbNull, majLe: new Date() },
  });
  return presenterFenetre(f, await prisma.fenetreAppVue.count({ where: { fenetreId: id } }));
}

export async function supprimerFenetre(id: bigint) {
  const r = await prisma.fenetreApp.deleteMany({ where: { id } });
  if (!r.count) throw new ErreurAdmin(404, "Fenêtre introuvable", "NOT_FOUND");
}
