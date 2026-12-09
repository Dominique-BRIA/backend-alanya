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
 * Historique caché (`historiqueDepuis` posé à son arrivée) — 🔁 DÉCISION DU
 * USER, 10/12/2026 : « ne jamais livrer l'historique », SANS nouvelle clé à
 * chaque arrivée. Le nouveau venu reçoit la version EN VIGUEUR à son arrivée
 * (la dernière créée au plus tard à cet instant) et les suivantes. Il ne lit
 * rien d'avant parce que le serveur ne lui livre pas ces messages (filtre de
 * `GET …/messages`), et qu'aucune version plus ancienne ne lui est donnée.
 * Avant, il ne recevait que les versions créées APRÈS son arrivée, ce qui
 * supposait que l'appareil de celui qui ajoute en crée une : sans lui, le
 * nouveau venu restait sans clé.
 */
export function versionsDues(versions: VersionDatee[], historiqueDepuis: Date | null): number[] {
  if (!historiqueDepuis) return versions.map((v) => v.version);
  const arrivee = historiqueDepuis.getTime();
  const enVigueur = versions
    .filter((v) => v.creeLe.getTime() <= arrivee)
    .reduce<number | null>((max, v) => (max === null || v.version > max ? v.version : max), null);
  return versions
    .filter((v) => v.creeLe.getTime() > arrivee || v.version === enVigueur)
    .map((v) => v.version);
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
