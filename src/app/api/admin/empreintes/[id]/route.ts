import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { idNumerique } from "@/lib/gestion/outils";
import { lireResultat } from "@/lib/gestion/empreintes";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/admin/empreintes/:id — le résultat, une fois autorisé. Journalisé. */
export const GET = routeAdmin("empreintes.read", async (req, session, ctx: Ctx) =>
  okAdmin(await lireResultat(idNumerique((await ctx.params).id), "consultation", session, req)),
);
