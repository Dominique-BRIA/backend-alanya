/**
 * UNE SESSION COUPÉE L'EST TOUT DE SUITE (10/12/2026, décision du user).
 *
 * Le jeton d'accès est un JWT de 15 minutes : sans état, il restait valable
 * après la révocation de sa session (reprise du compte, « déconnecter mes
 * autres appareils », éviction, appareil retiré, bannissement…). Il porte
 * maintenant `sid`, l'identifiant de la session (la ligne `refresh_tokens`)
 * qui l'a émis, et l'API comme le temps réel vérifient qu'elle est ouverte.
 *
 * ⚠️ UNE ROTATION N'EST PAS UNE COUPURE. Le rafraîchissement marque l'ancienne
 * ligne « révoquée », sans raison, avec `rotated_at` et `remplace_par`. On
 * suit donc la chaîne jusqu'à la session courante : elle seule dit si la
 * personne est encore là. Une ligne révoquée AUTREMENT (avec une raison, ou
 * sans rotation : déconnexion, nouveau mot de passe) ferme la session.
 *
 * ⚠️ DANS LE DOUTE, ON NE COUPE PERSONNE : base injoignable, ligne introuvable,
 * ancienne ligne sans successeur connu. Une coupure à tort ne se rattrape pas.
 *
 * Mémoire de 5 secondes par session et par processus : une lecture de base au
 * plus toutes les 5 s par session active, sur un index. `.mjs` pour être
 * partagé par `ws-server.mjs`, qui ne lit pas le TypeScript.
 */

const MEMOIRE_MS = 5_000;
const memoire = new Map();
const CHAMPS = { revoked: true, revokedReason: true, rotatedAt: true, remplacePar: true };

/** La chaîne de la session `sid` mène-t-elle à une session encore ouverte ? (règle pure) */
export function chaineOuverte(lignes) {
  for (const l of lignes) {
    if (!l) return true;
    if (!l.revoked) return true;
    const rotation = l.rotatedAt && !l.revokedReason;
    if (!rotation) return false;
    if (!l.remplacePar) return true;
  }
  return true;
}

/**
 * @param {import("@prisma/client").PrismaClient} prisma
 * @param {string | undefined | null} sid
 * @returns {Promise<boolean>}
 */
export async function sessionOuverte(prisma, sid) {
  if (!sid) return true; // jeton émis avant ce lot : il expirera de lui-même
  const maintenant = Date.now();
  const connu = memoire.get(sid);
  if (connu && maintenant - connu.le < MEMOIRE_MS) return connu.ouverte;

  let ouverte = true;
  try {
    const lignes = [];
    let ligne = await prisma.refreshToken.findUnique({ where: { id: sid }, select: CHAMPS });
    for (let i = 0; i < 8; i++) {
      lignes.push(ligne);
      if (!ligne || !ligne.revoked || ligne.revokedReason || !ligne.rotatedAt || !ligne.remplacePar) break;
      ligne = await prisma.refreshToken.findFirst({ where: { tokenHash: ligne.remplacePar }, select: CHAMPS });
    }
    ouverte = chaineOuverte(lignes);
  } catch {
    ouverte = true;
  }
  if (memoire.size > 50_000) memoire.clear();
  memoire.set(sid, { le: maintenant, ouverte });
  return ouverte;
}
