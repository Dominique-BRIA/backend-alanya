import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { listerFonctions } from "@/lib/gestion/fonctions";

/** GET /api/admin/fonctions — les comptes de la console et leurs fonctions. */
export const GET = routeAdmin("fonctions.write", async () => okAdmin(await listerFonctions()));
