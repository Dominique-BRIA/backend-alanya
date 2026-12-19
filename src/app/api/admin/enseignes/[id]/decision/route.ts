import { routeAdmin } from "@/lib/gestion/session";
import { ErreurAdmin, okAdmin } from "@/lib/gestion/reponses";
import { deciderDepuisLaConsole } from "@/lib/gestion/enseignes";
import { estDecision } from "@/lib/developer/etat-enseigne";

/**
 * POST /api/admin/enseignes/:id/decision — { decision, motif }
 * decision : valider | refuser | suspendre | reactiver. Le motif est requis
 * pour refuser et suspendre ; il est montré au propriétaire (19/12/2026).
 */
export const POST = routeAdmin(
  "enseignes.decide",
  async (req, session, ctx: { params: Promise<{ id: string }> }) => {
    const { id } = await ctx.params;
    const corps = ((await req.json().catch(() => null)) ?? {}) as { decision?: unknown; motif?: unknown };
    if (!estDecision(corps.decision)) throw new ErreurAdmin(400, "Décision inconnue", "INVALID_DECISION");
    return okAdmin(await deciderDepuisLaConsole(id, corps.decision, corps.motif, session));
  },
);
