import { prisma } from "@/lib/prisma";
import type { ApkDepose } from "@/lib/version-client";

/**
 * LES VERSIONS DES APPLICATIONS, VUES DE LA CONSOLE (11/12/2026, demande du
 * user) : une liste des versions connues pour les choisir au lieu de les taper,
 * le format vérifié, les statistiques, et qui utilise quelle version.
 *
 * La source : `appareils_versions`, la DERNIÈRE version vue de chaque appareil
 * de chaque compte (notée par le serveur temps réel à chaque connexion). Une
 * application d'avant le suivi des versions n'y figure pas.
 */

export type Plateforme = "android" | "ios" | "web";
export const PLATEFORMES: Plateforme[] = ["android", "ios", "web"];

/**
 * Le format d'un numéro de construction, par plateforme.
 *
 * - Android et iPhone : le numéro de la CI (809, 1 245…) ;
 * - le site : la MINUTE de sa construction depuis 1970 (29 950 184 pour le
 *   11/12/2026) — d'où un seuil bas qui écarte une faute de frappe.
 * Zéro est la construction locale (développement), jamais une cible.
 */
export function buildPlausible(p: Plateforme, build: number): boolean {
  if (!Number.isSafeInteger(build) || build <= 0) return false;
  if (p === "web") return build >= 20_000_000 && build <= 99_999_999;
  return build <= 999_999;
}

export function messageFormat(p: Plateforme): string {
  return p === "web"
    ? "Version du site : un nombre de 8 chiffres (la minute de sa construction, par exemple 29950184)"
    : `Version ${p === "ios" ? "iPhone" : "Android"} : un numéro de construction entier (par exemple 809)`;
}

/** Ce qu'on montre d'une version : lisible, sans le jargon. */
export function libelleVersion(p: string, build: number | null, version: string | null): string {
  if (build == null) return "Inconnue";
  if (build === 0) return "Développement";
  if (p === "web") {
    const quand = new Date(build * 60_000).toLocaleString("fr-FR", {
      timeZone: "Africa/Douala",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    return `Site du ${quand}`;
  }
  return version && /^\d+\.\d+/.test(version) ? `${version} (n° ${build})` : `n° ${build}`;
}

interface LigneBrute {
  plateforme: string;
  build: number | null;
  version: string | null;
  appareils: bigint;
  comptes: bigint;
  dernier: Date;
}

export interface VersionConnue {
  plateforme: Plateforme;
  build: number;
  libelle: string;
  appareils: number;
  comptes: number;
  dernierVu: string | null;
  /** La version publiée sur la page de téléchargement (Android). */
  publiee: boolean;
}

/**
 * Toutes les versions déjà vues, plus l'APK publiée — de quoi remplir les
 * listes déroulantes. La plus récente en tête, par plateforme.
 */
export async function versionsConnues(apk: ApkDepose | null): Promise<VersionConnue[]> {
  const lignes = await prisma.$queryRaw<LigneBrute[]>`
    SELECT plateforme, build, max(version) AS version,
           count(*) AS appareils, count(DISTINCT "alanyaID") AS comptes, max(vu_le) AS dernier
    FROM appareils_versions
    WHERE build IS NOT NULL AND build > 0
    GROUP BY plateforme, build`;
  const sortie: VersionConnue[] = lignes
    .filter((l) => (PLATEFORMES as string[]).includes(l.plateforme))
    .map((l) => ({
      plateforme: l.plateforme as Plateforme,
      build: Number(l.build),
      libelle: libelleVersion(l.plateforme, l.build, l.version),
      appareils: Number(l.appareils),
      comptes: Number(l.comptes),
      dernierVu: l.dernier.toISOString(),
      publiee: l.plateforme === "android" && apk?.build === l.build,
    }));
  if (apk && !sortie.some((v) => v.plateforme === "android" && v.build === apk.build)) {
    sortie.push({
      plateforme: "android",
      build: apk.build,
      libelle: libelleVersion("android", apk.build, apk.version),
      appareils: 0,
      comptes: 0,
      dernierVu: null,
      publiee: true,
    });
  }
  return sortie.sort((a, b) => a.plateforme.localeCompare(b.plateforme) || b.build - a.build);
}

export interface StatPlateforme {
  plateforme: Plateforme;
  appareils: number;
  comptes: number;
  /** La version la plus récente vue sur cette plateforme. */
  derniere: number | null;
  /** Part des appareils sur cette version la plus récente, en %. */
  aJour: number;
  versions: (VersionConnue & { part: number })[];
}

/**
 * Les statistiques des [jours] derniers jours, par plateforme.
 *
 * ⚠️ SANS LES CONSTRUCTIONS DE DÉVELOPPEMENT (numéro 0) : ce sont nos essais,
 * pas des utilisateurs — elles fausseraient la part « à jour ».
 */
export async function statistiquesVersions(apk: ApkDepose | null, jours = 30): Promise<StatPlateforme[]> {
  const depuis = new Date(Date.now() - jours * 86_400_000);
  const lignes = await prisma.$queryRaw<LigneBrute[]>`
    SELECT plateforme, build, max(version) AS version,
           count(*) AS appareils, count(DISTINCT "alanyaID") AS comptes, max(vu_le) AS dernier
    FROM appareils_versions
    WHERE vu_le >= ${depuis} AND build > 0
    GROUP BY plateforme, build`;
  const totaux = await prisma.$queryRaw<{ plateforme: string; appareils: bigint; comptes: bigint }[]>`
    SELECT plateforme, count(*) AS appareils, count(DISTINCT "alanyaID") AS comptes
    FROM appareils_versions WHERE vu_le >= ${depuis} AND build > 0 GROUP BY plateforme`;
  return PLATEFORMES.map((p) => {
    const t = totaux.find((x) => x.plateforme === p);
    const appareils = Number(t?.appareils ?? 0);
    const versions = lignes
      .filter((l) => l.plateforme === p)
      .map((l) => ({
        plateforme: p,
        build: Number(l.build ?? 0),
        libelle: libelleVersion(p, l.build, l.version),
        appareils: Number(l.appareils),
        comptes: Number(l.comptes),
        dernierVu: l.dernier.toISOString(),
        publiee: p === "android" && apk?.build === l.build,
        part: appareils ? Math.round((Number(l.appareils) * 1000) / appareils) / 10 : 0,
      }))
      .sort((a, b) => b.build - a.build);
    const derniere = versions.find((v) => v.build > 0)?.build ?? null;
    const surDerniere = versions.filter((v) => v.build === derniere).reduce((n, v) => n + v.appareils, 0);
    return {
      plateforme: p,
      appareils,
      comptes: Number(t?.comptes ?? 0),
      derniere,
      aJour: appareils ? Math.round((surDerniere * 1000) / appareils) / 10 : 0,
      versions,
    };
  });
}

export interface CompteSurVersion {
  id: string;
  nom: string;
  numero: string;
  appareil: string;
  vuLe: string;
}

/** Les comptes dont un appareil est sur [build], 50 par page, les plus récents d'abord. */
export async function comptesSurVersion(p: Plateforme, build: number, page = 1) {
  const taille = 50;
  const ou = { plateforme: p, build };
  const [total, lignes] = await Promise.all([
    prisma.appareilVersion.count({ where: ou }),
    prisma.appareilVersion.findMany({
      where: ou,
      orderBy: { vuLe: "desc" },
      skip: (Math.max(1, page) - 1) * taille,
      take: taille,
      select: {
        appareil: true,
        vuLe: true,
        user: { select: { id: true, nom: true, pseudo: true, publicNumber: true } },
      },
    }),
  ]);
  return {
    total,
    page: Math.max(1, page),
    pages: Math.max(1, Math.ceil(total / taille)),
    comptes: lignes.map(
      (l): CompteSurVersion => ({
        id: l.user.id,
        nom: l.user.nom || l.user.pseudo || l.user.publicNumber,
        numero: l.user.publicNumber,
        appareil: p === "web" ? "Navigateur" : p === "ios" ? "iPhone" : "Téléphone Android",
        vuLe: l.vuLe.toISOString(),
      }),
    ),
  };
}

/**
 * Les versions d'un compte, pour sa fiche dans la console : UNE ligne par
 * version (plateforme + numéro), avec le nombre de ses appareils dessus et la
 * dernière fois qu'elle a été vue — et non une ligne par navigateur.
 */
export async function versionsDuCompte(userId: string) {
  const lignes = await prisma.$queryRaw<{ plateforme: string; build: number | null; version: string | null; appareils: bigint; dernier: Date }[]>`
    SELECT plateforme, build, max(version) AS version, count(*) AS appareils, max(vu_le) AS dernier
    FROM appareils_versions WHERE "alanyaID" = ${userId}::uuid
    GROUP BY plateforme, build
    ORDER BY max(vu_le) DESC`;
  return lignes.map((l) => ({
    plateforme: l.plateforme,
    build: l.build,
    libelle: libelleVersion(l.plateforme, l.build, l.version),
    appareils: Number(l.appareils),
    vuLe: l.dernier.toISOString(),
  }));
}
