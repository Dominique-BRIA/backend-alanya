import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { auteur } from "@/lib/gestion/outils";
import { creerPublicite, listerPublicites } from "@/lib/gestion/publicites";

/**
 * GET / POST /api/admin/publicites (18/12/2026) — les publicités du panneau
 * d'informations. Mêmes droits que les annonces : c'est le même geste, poser
 * un contenu que verront des gens qu'on n'a pas choisis un par un.
 *
 * ⚠️ alanyaCenter écrit dans la même table. Si sa console crée des publicités
 * de son côté, elle doit appliquer les règles de `lib/gestion/publicites.ts`,
 * et surtout ranger un CHEMIN relatif dans `media_url`, jamais une adresse.
 */
export const GET = routeAdmin("broadcasts.read", async () => okAdmin({ publicites: await listerPublicites() }));

export const POST = routeAdmin("broadcasts.send", async (req, session) =>
  okAdmin(await creerPublicite(await req.json().catch(() => null), auteur(session)), 201),
);
