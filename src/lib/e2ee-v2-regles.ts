/**
 * LES RÈGLES PURES du chiffrement des groupes v2 (11/11/2026) : sans base ni
 * réseau, pour être vérifiées seules (`scripts/e2ee-v2-regles-banc.ts`).
 * Utilisées par `e2ee-v2.ts`. Conception : `docs/2026-11-11-e2ee-groupes-v2-conception.md`.
 */

export type VersionDatee = { version: number; creeLe: Date };

/**
 * Les versions qu'un membre a le droit de recevoir (conception § 4).
 *
 * Historique visible (`historiqueDepuis` nul) : toutes.
 *
 * Historique caché — 🔁 FAÇON A (décision du user, 10/12/2026) : seulement
 * les versions créées À PARTIR de son arrivée. À chaque arrivée, une nouvelle
 * version est tirée pour tout le groupe (motif ARRIVEE) : le nouveau venu ne
 * reçoit qu'elle et les suivantes, et ne peut RIEN déchiffrer d'avant — même
 * si un serveur malveillant lui livrait les anciens messages. (Du 10/12 au
 * matin, façon B : la version en vigueur à l'arrivée était aussi due.)
 */
export function versionsDues(versions: VersionDatee[], historiqueDepuis: Date | null): number[] {
  return versions
    .filter((v) => !historiqueDepuis || v.creeLe.getTime() >= historiqueDepuis.getTime())
    .map((v) => v.version);
}

/**
 * La plus petite version due à ce membre, pour que les applications filtrent
 * ce qu'elles lui envoient par l'ancien système (le trousseau entier, sinon).
 * `null` : toutes. `cleVersion + 1` : aucune encore (la nouvelle version
 * n'est pas tirée).
 */
export function versionMinDue(versions: VersionDatee[], historiqueDepuis: Date | null, cleVersion: number): number | null {
  if (!historiqueDepuis) return null;
  const dues = versionsDues(versions, historiqueDepuis);
  return dues.length ? Math.min(...dues) : cleVersion + 1;
}

/**
 * Une nouvelle version est-elle nécessaire ? (façon A, 10-11/12/2026)
 *
 *   · ARRIVÉE : un membre arrivé avec l'historique caché n'a encore aucune
 *     version créée depuis son arrivée ;
 *   · DÉPART (décision du user, 11/12/2026) : quelqu'un a quitté le groupe, ou
 *     en a été exclu, APRÈS la création de la version en cours — il la connaît.
 *
 * N'importe quel membre qui a les clés la tire (motif ARRIVEE ou DEPART).
 */
export function rotationRequise(
  versions: VersionDatee[],
  membres: { historiqueDepuis: Date | null }[],
  departs: { quitteLe: Date | null }[] = [],
): boolean {
  if (versions.length === 0) return false;
  const arrivee = membres.some((m) => m.historiqueDepuis && versionsDues(versions, m.historiqueDepuis).length === 0);
  if (arrivee) return true;
  const derniere = Math.max(...versions.map((v) => v.creeLe.getTime()));
  return departs.some((d) => d.quitteLe !== null && d.quitteLe.getTime() > derniere);
}

/** Ancien nom, gardé pour les appels existants : la rotation due aux seules arrivées. */
export function rotationArriveeRequise(versions: VersionDatee[], membres: { historiqueDepuis: Date | null }[]): boolean {
  return rotationRequise(versions, membres, []);
}

/**
 * Les applications qui savent TIRER une nouvelle version d'elles-mêmes
 * (rattrapage, 11/12/2026) : le téléphone à partir du n° 807, le site à partir
 * de sa construction du 11/12 à 06:14. Le serveur ne refuse un message écrit
 * avec une version périmée que si un membre en a une — sinon personne ne
 * pourrait la tirer, et le groupe serait bloqué.
 */
export const BUILD_MIN_ROTATION: Record<string, number> = { android: 807, web: 29949494 };

export function buildSaitTourner(plateforme: string, build: number | null): boolean {
  if (build === null) return false;
  if (build === 0) return true; // construction de développement
  const min = BUILD_MIN_ROTATION[plateforme];
  return min !== undefined && build >= min;
}

/**
 * NOUVEAU FORMAT (format 2) POSSIBLE POUR CE MEMBRE ? — étape 2, 10/12/2026.
 *
 * Écrire au format 2 dans un groupe dont un membre a encore une application
 * qui ne lit que le format 1, c'est lui rendre ces messages illisibles. On
 * n'écrit donc au format 2 que si CHAQUE membre :
 *   · a une clé de compte (sans elle, il n'ouvre aucun emballage) ;
 *   · n'a aucun appareil vivant dont on ne connaît pas une version qui lit le
 *     format 2. Un appareil « vivant » a une identité qui a relevé depuis
 *     moins de 30 jours ; une application trop ancienne n'annonce pas sa
 *     version, d'où la comparaison des deux nombres.
 * Dans le doute, le groupe reste au format 1 : toujours chiffré, lisible par
 * tous.
 */
export function membrePretFormat2(m: {
  aCleCompte: boolean;
  identitesVivantes: number;
  appareilsAJour: number;
}): boolean {
  return m.aCleCompte && m.appareilsAJour >= m.identitesVivantes;
}

/**
 * Le premier numéro de construction qui lit le format 2, par plateforme. Le
 * téléphone l'a su avant le n° 803, mais 803 est le premier qui annonce sa
 * version : un numéro plus petit ne peut pas se présenter. Le site est
 * toujours à jour après un rechargement. 0 = construction de développement.
 */
export const BUILD_MIN_FORMAT2: Record<string, number> = { android: 803, ios: 1, web: 1 };

export function buildLitFormat2(plateforme: string, build: number | null): boolean {
  if (build === null) return false;
  if (build === 0) return true;
  const min = BUILD_MIN_FORMAT2[plateforme];
  return min !== undefined && build >= min;
}

/** Les versions 1…cleVersion, datées par les lignes connues (epoch sinon). */
export function versionsCompletes(cleVersion: number, lignes: VersionDatee[]): VersionDatee[] {
  const dates = new Map(lignes.map((l) => [l.version, l.creeLe]));
  return Array.from({ length: cleVersion }, (_, i) => ({
    version: i + 1,
    creeLe: dates.get(i + 1) ?? new Date(0),
  }));
}

export type Manquant = { userId: string; versionCompte: number; publique: string; versions: number[] };

/** Ce qu'il reste à emballer, membre par membre (conception § 5.6). */
export function calculerManquants(
  versions: VersionDatee[],
  membres: { userId: string; historiqueDepuis: Date | null }[],
  cles: { userId: string; version: number; publique: string }[],
  existants: { userId: string; version: number; versionCompte: number }[],
): { manquants: Manquant[]; sansCle: string[] } {
  const cleDe = new Map(cles.map((c) => [c.userId, c]));
  const possede = new Set(existants.map((e) => `${e.userId}:${e.versionCompte}:${e.version}`));
  const manquants: Manquant[] = [];
  const sansCle: string[] = [];
  for (const m of membres) {
    const cle = cleDe.get(m.userId);
    if (!cle) {
      sansCle.push(m.userId);
      continue;
    }
    const manque = versionsDues(versions, m.historiqueDepuis).filter(
      (v) => !possede.has(`${m.userId}:${cle.version}:${v}`),
    );
    if (manque.length > 0) {
      manquants.push({ userId: m.userId, versionCompte: cle.version, publique: cle.publique, versions: manque });
    }
  }
  return { manquants, sansCle };
}

/**
 * Le motif de refus d'un dépôt d'emballage, ou `null` s'il est accepté
 * (conception § 9).
 */
export function motifRefusDepot(p: {
  deposant: string;
  destinataire: string;
  version: number;
  versionCompte: number;
  cleVersionGroupe: number;
  /** Le destinataire est membre actif ; son arrivée si l'historique lui est caché. */
  membre: { historiqueDepuis: Date | null } | null;
  /** La version actuelle de la clé de compte du destinataire, s'il en a une. */
  versionCompteDestinataire: number | undefined;
  /** Les versions dont le déposant a un emballage, ou qu'il a créées. */
  detenues: Set<number>;
  versions: VersionDatee[];
}): string | null {
  if (!p.membre) return "PAS_MEMBRE";
  if (p.versionCompteDestinataire !== p.versionCompte) return "VERSION_COMPTE";
  if (p.version > p.cleVersionGroupe) return "VERSION_INCONNUE";
  if (p.destinataire !== p.deposant && !p.detenues.has(p.version)) return "VERSION_NON_DETENUE";
  if (!versionsDues(p.versions, p.membre.historiqueDepuis).includes(p.version)) return "HISTORIQUE_CACHE";
  return null;
}
