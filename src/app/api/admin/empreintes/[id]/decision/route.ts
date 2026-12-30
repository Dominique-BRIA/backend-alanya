import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { idNumerique } from "@/lib/gestion/outils";
import { deciderDemande } from "@/lib/gestion/empreintes";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/admin/empreintes/:id/decision — `{ autoriser, motif? }`, par un AUTRE compte. */
export const POST = routeAdmin("empreintes.decider", async (req, session, ctx: Ctx) => {
  const corps = ((await req.json().catch(() => null)) ?? {}) as { autoriser?: unknown; motif?: unknown };
  return okAdmin(await deciderDemande(idNumerique((await ctx.params).id), corps, session, req));
});
