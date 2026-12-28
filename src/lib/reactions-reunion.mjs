// Réactions en réunion : un émoji qui passe à l'écran de toute la salle.
//
// LISTE FERMÉE. Le serveur ne relaie que ces huit-là : un champ libre
// laisserait envoyer n'importe quel texte en grand chez tout le monde. Les
// applications portent la même liste (web : `reactions-salle.tsx`, mobile :
// `reactions_salle.dart`) ; en ajouter un commence ici.
export const REACTIONS_REUNION = ["👍", "❤️", "👏", "🎉", "😂", "😮", "😢", "🤔"];

// Une personne peut insister, pas couvrir l'écran des autres.
export const REACTIONS_MAX = 10;
export const REACTIONS_FENETRE_MS = 5000;

/** L'émoji s'il est permis, sinon `null`. */
export function reactionPermise(valeur) {
  return typeof valeur === "string" && REACTIONS_REUNION.includes(valeur) ? valeur : null;
}

/**
 * Cet envoi passe-t-il ? `envois` est la liste des derniers instants d'envoi
 * d'une connexion ; elle est mise à jour sur place, et ne dépasse jamais
 * `REACTIONS_MAX` cases.
 */
export function prendrePlaceReaction(envois, maintenant = Date.now()) {
  while (envois.length > 0 && maintenant - envois[0] >= REACTIONS_FENETRE_MS) envois.shift();
  if (envois.length >= REACTIONS_MAX) return false;
  envois.push(maintenant);
  return true;
}
