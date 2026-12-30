import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { creerCle, listerCles } from "@/lib/gestion/dossiers";

/** GET /api/admin/cles-plateforme — les clés de l'API de suivi de dossier. */
export const GET = routeAdmin("dossiers.cles", async () => okAdmin(await listerCles()));

/** POST { nom } — crée une clé ; `secret` n'est rendu qu'ici. */
export const POST = routeAdmin("dossiers.cles", async (req, session) =>
  okAdmin(await creerCle(await req.json().catch(() => ({})), session), 201),
);
