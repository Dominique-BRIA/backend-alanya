import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { listerEnseignes } from "@/lib/gestion/enseignes";

/**
 * GET /api/admin/enseignes?statut=en_attente&q=…&page=1 — les enseignes de
 * l'API développeur, avec leur propriétaire et son entreprise (19/12/2026).
 */
export const GET = routeAdmin("enseignes.read", async (req) => {
  const u = new URL(req.url);
  const page = Number.parseInt(u.searchParams.get("page") ?? "1", 10) || 1;
  return okAdmin(await listerEnseignes(u.searchParams.get("statut"), u.searchParams.get("q"), page));
});
