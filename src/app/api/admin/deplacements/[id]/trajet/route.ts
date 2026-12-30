import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { trajetSuivi } from "@/lib/gestion/deplacements";

/** GET /api/admin/deplacements/:id/trajet?du=…&au=… — le trajet d'une période, pour l'imprimer. */
export const GET = routeAdmin<{ params: Promise<{ id: string }> }>("deplacements.suivre", async (req, session, { params }) =>
  okAdmin(await trajetSuivi((await params).id, req.nextUrl.searchParams, session)),
);
