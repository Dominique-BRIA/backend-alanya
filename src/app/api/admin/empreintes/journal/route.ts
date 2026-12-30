import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { pagination } from "@/lib/gestion/outils";
import { journalDesAcces } from "@/lib/gestion/empreintes";

/** GET /api/admin/empreintes/journal — qui a demandé, autorisé, consulté, d'où et quand. */
export const GET = routeAdmin("empreintes.read", async (req) =>
  okAdmin(await journalDesAcces(pagination(req.nextUrl.searchParams, 50))),
);
