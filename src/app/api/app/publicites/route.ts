import { withAuth } from "@/lib/auth-context";
import { ok } from "@/lib/http";
import { publicitesPour } from "@/lib/publicites";
import { versionDeLaRequete } from "@/lib/version-client";

/**
 * GET /api/app/publicites — ce que le panneau d'informations peut montrer
 * (18/12/2026).
 *
 * Renvoie les publicités éligibles pour CE compte, la plus prioritaire en
 * tête. Le client choisit : il écarte celles qu'il a déjà montrées dans cette
 * session quand leur fréquence est `par_session` (voir `lib/publicites.ts`,
 * qui explique pourquoi ce choix-là lui revient).
 *
 * 🔴 LE WEB NE DOIT APPELER QUE NOUS POUR LIRE LES PUBLICITÉS, jamais la
 * console qui les crée. Une seconde origine imposerait d'ouvrir la politique
 * de contenu et CORS, et surtout le panneau d'une conversation dépendrait d'un
 * second service : celui-ci tombe, le panneau tombe avec lui.
 */
export const GET = withAuth(async (req, userId) => {
  const reponse = ok({ publicites: await publicitesPour(userId, versionDeLaRequete(req)) });
  /*
   * ⚠️ RIEN NE DOIT GARDER CETTE RÉPONSE EN CACHE — ni le navigateur, ni un
   * relais, ni Next. Une publicité qu'on active ou dont on change le rang doit
   * se voir au prochain panneau ouvert ; le user a signalé le 22/12/2026 qu'il
   * devait recharger toute l'application pour qu'un réglage prenne effet.
   *
   * Le client a cessé de garder la liste de son côté le même jour. Ce
   * `no-store` est l'autre moitié : sans lui, le cache aurait seulement changé
   * de place.
   */
  reponse.headers.set("Cache-Control", "no-store, max-age=0");
  return reponse;
});
