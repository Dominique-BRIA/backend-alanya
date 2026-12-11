import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { creerFenetre, listerFenetres } from "@/lib/gestion/application";

/**
 * GET / POST /api/admin/fenetres (09/12/2026) — les fenêtres affichées au
 * démarrage du site et du téléphone. Mêmes droits que les annonces.
 */
export const GET = routeAdmin("broadcasts.read", async () => okAdmin({ fenetres: await listerFenetres() }));

export const POST = routeAdmin("broadcasts.send", async (req, session) =>
  okAdmin(await creerFenetre(await req.json().catch(() => null), session), 201),
);
