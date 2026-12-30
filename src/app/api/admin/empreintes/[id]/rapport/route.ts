import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { idNumerique } from "@/lib/gestion/outils";
import { lireResultat } from "@/lib/gestion/empreintes";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/admin/empreintes/:id/rapport — de quoi écrire le rapport. Journalisé comme tel. */
export const POST = routeAdmin("empreintes.read", async (req, session, ctx: Ctx) =>
  okAdmin(await lireResultat(idNumerique((await ctx.params).id), "rapport", session, req)),
);
