/**
 * LE PASSAGE DE LA CLÉ ENTRE LES APPAREILS D'UN COMPTE — les règles (27/11/2026).
 *
 * Voir `E2eeDemandeCle` dans le schéma. Ce fichier ne porte que des règles :
 * les routes s'en servent, et elles se lisent d'un coup d'œil.
 */

/** Une demande vit sept jours : l'autre appareil peut ne s'ouvrir que plus tard. */
export const DUREE_DEMANDE_MS = 7 * 24 * 3600 * 1000;

/** Au plus cinq demandes par compte et par jour. */
export const DEMANDES_PAR_JOUR = 5;

/** Après une réinitialisation, sept jours d'accord explicite. */
export const PRUDENCE_REINITIALISATION_MS = 7 * 24 * 3600 * 1000;

/**
 * Faut-il l'accord explicite d'un autre appareil, ou la clé peut-elle partir
 * d'elle-même ?
 *
 * 🔴 D'ELLE-MÊME SEULEMENT SI LE DEMANDEUR A PROUVÉ LE MOT DE PASSE ACTUEL, ET
 * QU'IL NE VIENT PAS D'UNE RÉINITIALISATION. Ce mot de passe ouvrirait de toute
 * façon la serrure « mot de passe » une fois réparée : la clé ne donne rien de
 * plus que lui. Après un « mot de passe oublié », en revanche, celui qui a pris
 * l'adresse e-mail n'obtenait pas l'historique — il ne doit pas l'obtenir ici
 * sans qu'un appareil du compte dise oui.
 */
export function accordAutomatique(
  motDePasseVerifie: boolean,
  reinitialiseLe: Date | null,
  maintenant: Date = new Date(),
): boolean {
  if (!motDePasseVerifie) return false;
  if (reinitialiseLe && maintenant.getTime() - reinitialiseLe.getTime() < PRUDENCE_REINITIALISATION_MS) {
    return false;
  }
  return true;
}

/** Une clé publique Signal (33 octets) en base64 : 44 caractères. */
export function clePubliqueValide(v: unknown): v is string {
  if (typeof v !== "string" || v.length !== 44) return false;
  try {
    const brut = Buffer.from(v, "base64");
    return brut.length === 33 && brut[0] === 0x05;
  } catch {
    return false;
  }
}
