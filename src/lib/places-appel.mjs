/**
 * NOMBRE DE PERSONNES DANS UN APPEL ORDINAIRE (23/12/2026, demande du user).
 *
 * Un appel lancé en tête-à-tête (A appelle B) peut accueillir des invités,
 * mais TROIS PERSONNES AU PLUS, invitations qui sonnent encore comprises. Les
 * appels de groupe et les réunions n'ont pas cette limite.
 *
 * Le serveur refuse l'invitation de trop (`CALL_FULL`) ; les applications
 * grisent le bouton « Inviter » chez tous les participants. Quand quelqu'un
 * sort, refuse ou ne répond pas, la place se libère.
 */
export const PLACES_MAX_APPEL = 3;

/** La limite d'un appel, ou `null` s'il n'en a pas (appel de groupe). */
export function placesMaxPour(estGroupe) {
  return estGroupe ? null : PLACES_MAX_APPEL;
}
