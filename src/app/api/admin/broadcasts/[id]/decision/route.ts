import { after } from "next/server";
import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { idNumerique } from "@/lib/gestion/outils";
import { deciderDiffusion, presenterDiffusion, traiterDiffusionsDues } from "@/lib/gestion/diffusions";
import { NOM_COMPTE_OFFICIEL } from "@/lib/compte-officiel.mjs";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/admin/broadcasts/:id/decision — `{ valider, motif? }`, par un AUTRE
 * compte que l'auteur. Validée et échue, elle part juste après la réponse.
 */
export const POST = routeAdmin("broadcasts.validate", async (req, session, ctx: Ctx) => {
  const corps = ((await req.json().catch(() => null)) ?? {}) as { valider?: unknown; motif?: unknown };
  const d = await deciderDiffusion(idNumerique((await ctx.params).id, "BROADCAST_NOT_FOUND"), corps, session);
  if (d.statut === "planifiee" && d.planifieeA.getTime() <= Date.now() + 1000) {
    after(() => traiterDiffusionsDues().then(() => undefined));
  }
  return okAdmin(presenterDiffusion(d, NOM_COMPTE_OFFICIEL));
});
