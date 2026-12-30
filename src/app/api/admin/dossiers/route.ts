import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { listerAvis } from "@/lib/gestion/dossiers";

/** GET /api/admin/dossiers?page=1 — les avis de suivi de dossier envoyés. */
export const GET = routeAdmin("dossiers.read", async (req) => {
  const page = Number.parseInt(new URL(req.url).searchParams.get("page") ?? "1", 10) || 1;
  return okAdmin(await listerAvis(page));
});
