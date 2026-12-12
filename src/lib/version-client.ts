import { type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { HttpError } from "@/lib/http";
import { prisma } from "@/lib/prisma";

/**
 * LA VERSION DES APPLICATIONS (09/12/2026, demande du user).
 *
 * Chaque application à jour se présente par l'en-tête
 * `X-Alanya-Version: <plateforme>/<build>[/<version lisible>]`, par exemple
 * `android/245/1.0.245` ou `web/29436120`. Le BUILD est un entier qui ne fait
 * que croître :
 *  - téléphone : le numéro de construction de la CI (`github.run_number`) ;
 *  - web : la minute de la construction, en minutes depuis 1970.
 * `0` = une construction locale (développement), jamais bloquée.
 *
 * Une application qui n'envoie RIEN est antérieure à ce lot. Elle ne sait
 * afficher ni les fenêtres ni l'écran de mise à jour : la console l'atteint
 * par les annonces ciblées, et peut la faire refuser (`refuserSansVersion`).
 *
 * Le serveur temps réel note la version de chaque appareil à sa connexion
 * (`appareils_versions`) ; l'API, elle, ne lit l'en-tête que pour décider.
 */

export const PLATEFORMES = ["android", "ios", "web"] as const;
export type Plateforme = (typeof PLATEFORMES)[number];

export interface VersionClient {
  plateforme: Plateforme;
  build: number;
  version: string | null;
}

/** Lit `X-Alanya-Version`. `null` : absent ou illisible (application ancienne). */
export function lireVersionClient(valeur: string | null | undefined): VersionClient | null {
  if (!valeur) return null;
  const [p, b, ...reste] = valeur.trim().split("/");
  const plateforme = (p ?? "").toLowerCase();
  if (!(PLATEFORMES as readonly string[]).includes(plateforme)) return null;
  if (!/^\d{1,10}$/.test(b ?? "")) return null;
  const build = Number(b);
  if (!Number.isSafeInteger(build)) return null;
  const version = reste.join("/").trim().slice(0, 40) || null;
  return { plateforme: plateforme as Plateforme, build, version };
}

export function versionDeLaRequete(req: NextRequest): VersionClient | null {
  return lireVersionClient(req.headers.get("x-alanya-version"));
}

/* ══════════════ Les réglages de la console ══════════════ */

export const CLE_REGLAGES_APPLICATION = "application.reglages";
export const CLE_APK = "application.apk";

export interface ReglagesApplication {
  /** En dessous : écran bloquant « Mettre à jour ». `null` : aucun minimum. */
  buildMinAndroid: number | null;
  buildMinIos: number | null;
  /** Un onglet du site plus ancien se recharge de lui-même. */
  buildMinWeb: number | null;
  /** Refuser les applications qui n'envoient pas leur version (anciennes). */
  refuserSansVersion: boolean;
  /** La fiche Play Store, quand l'application y sera publiée. */
  lienPlayStore: string | null;
  /** La fiche App Store, quand la version iPhone y sera publiée (11/12/2026). */
  lienAppStore?: string | null;
  /** Le texte de l'écran de mise à jour ; vide : texte par défaut. */
  messageMiseAJour: string | null;
  /**
   * Les numéros Alanya des comptes de test (12/12/2026) : ceux que Google
   * reçoit pour examiner l'application. Son équipe les ouvre sur plusieurs
   * téléphones à la suite, parfois en même temps — la règle « un compte, un
   * téléphone » ne s'applique donc pas à eux. Voir `lieOuVerifie`.
   */
  comptesTest?: string[];
}

export const REGLAGES_PAR_DEFAUT: ReglagesApplication = {
  buildMinAndroid: null,
  buildMinIos: null,
  buildMinWeb: null,
  refuserSansVersion: false,
  lienPlayStore: null,
  lienAppStore: null,
  messageMiseAJour: null,
  comptesTest: [],
};

/** L'APK déposé depuis la console, servi par la page de téléchargement. */
export interface ApkDepose {
  fichier: string;
  build: number;
  version: string | null;
  taille: number;
  sha256: string;
  deposeLe: string;
  /**
   * La version 32 bits du même numéro, pour les anciens téléphones
   * (10/12/2026). Depuis que la CI construit un APK par type de processeur,
   * le fichier principal est en 64 bits — presque tous les téléphones en
   * service — et pèse le tiers de l'ancien APK universel.
   */
  ancien?: { fichier: string; taille: number; sha256: string } | null;
}

const DUREE_CACHE_MS = 10_000;
let cache: { reglages: ReglagesApplication; apk: ApkDepose | null; lu: number } | null = null;

/**
 * Les réglages, relus au plus toutes les 10 s (comme la maintenance) : la
 * décision se prend à chaque requête authentifiée, sans lecture de base.
 */
export async function reglagesApplication(options: { frais?: boolean } = {}) {
  if (!options.frais && cache && Date.now() - cache.lu < DUREE_CACHE_MS) return cache;
  let reglages = REGLAGES_PAR_DEFAUT;
  let apk: ApkDepose | null = null;
  try {
    const lignes = await prisma.gestionReglage.findMany({ where: { cle: { in: [CLE_REGLAGES_APPLICATION, CLE_APK] } } });
    for (const l of lignes) {
      if (l.cle === CLE_REGLAGES_APPLICATION) reglages = { ...REGLAGES_PAR_DEFAUT, ...(l.valeur as object) };
      if (l.cle === CLE_APK) apk = (l.valeur as unknown as ApkDepose | null) ?? null;
    }
  } catch {
    // La base ne répond pas : on ne bloque personne pour autant.
  }
  cache = { reglages, apk: apk?.fichier ? apk : null, lu: Date.now() };
  return cache;
}

export function oublierReglagesApplication() {
  cache = null;
}

/** Ce compte fait-il partie des comptes de test de la console ? */
export async function estCompteDeTest(userId: string): Promise<boolean> {
  const numeros = (await reglagesApplication()).reglages.comptesTest ?? [];
  if (numeros.length === 0) return false;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { publicNumber: true } });
  return u?.publicNumber != null && numeros.includes(String(u.publicNumber));
}

/* ══════════════ Décisions ══════════════ */

/**
 * Refuse une application sans version quand la console le demande (réglage
 * éteint par défaut). Même place que la maintenance : connexion, rafraîchis-
 * sement et routes authentifiées. La console, les intégrations (clé d'API)
 * et les pages publiques ne passent pas par ici.
 */
export async function refuserSiVersionAbsente(req: NextRequest): Promise<void> {
  if (versionDeLaRequete(req)) return;
  const { reglages } = await reglagesApplication();
  if (!reglages.refuserSansVersion) return;
  throw new HttpError(
    426,
    "Cette version d'Alanya Work n'est plus prise en charge. Installez la dernière version.",
    "MISE_A_JOUR_OBLIGATOIRE",
  );
}

export type EtatMiseAJour = "a_jour" | "conseillee" | "obligatoire";

export interface MiseAJour {
  etat: EtatMiseAJour;
  buildMin: number | null;
  dernierBuild: number | null;
  derniereVersion: string | null;
  lienTelechargement: string | null;
  lienPlayStore: string | null;
  /** Pour un iPhone seulement : sa fiche App Store (il n'installe pas d'APK). */
  lienAppStore: string | null;
  message: string | null;
}

/** La page publique de téléchargement (client web, route `/telecharger`). */
export function lienPageTelechargement(): string {
  return `${env.publicBaseUrl.replace(/\/+$/, "")}/telecharger`;
}

export function etatMiseAJour(
  v: VersionClient | null,
  reglages: ReglagesApplication,
  apk: ApkDepose | null,
): MiseAJour {
  const buildMin =
    v?.plateforme === "android" ? reglages.buildMinAndroid
    : v?.plateforme === "ios" ? reglages.buildMinIos
    : v?.plateforme === "web" ? reglages.buildMinWeb
    : null;
  const dernier = v?.plateforme === "android" && apk ? apk : null;
  let etat: EtatMiseAJour = "a_jour";
  // Build 0 : une construction locale, jamais bloquée ni relancée.
  if (v && v.build > 0) {
    if (buildMin != null && v.build < buildMin) etat = "obligatoire";
    else if (dernier && v.build < dernier.build) etat = "conseillee";
  }
  return {
    etat,
    buildMin,
    dernierBuild: dernier?.build ?? null,
    derniereVersion: dernier?.version ?? null,
    lienTelechargement: v?.plateforme === "android" ? lienPageTelechargement() : null,
    lienPlayStore: v?.plateforme === "android" ? reglages.lienPlayStore : null,
    lienAppStore: v?.plateforme === "ios" ? (reglages.lienAppStore ?? null) : null,
    message: reglages.messageMiseAJour,
  };
}
