import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { idUuid } from "@/lib/gestion/outils";
import { bannir } from "@/lib/gestion/comptes";
import { suiviEffacement } from "@/lib/effacement";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/admin/users/:id/effacement — où en sont les appareils du compte. */
export const GET = routeAdmin("users.ban", async (_req, _s, ctx: Ctx) =>
  okAdmin({ appareils: await suiviEffacement(idUuid((await ctx.params).id, "USER_NOT_FOUND")) }),
);

/**
 * POST /api/admin/users/:id/effacement — `{ reason? }` : le compte est bloqué,
 * et ses appareils effacent ce qu'ils gardent de lui. `DELETE …/ban` réactive.
 */
export const POST = routeAdmin("users.ban", async (req, session, ctx: Ctx) => {
  const id = idUuid((await ctx.params).id, "USER_NOT_FOUND");
  const corps = (await req.json().catch(() => ({}))) as { reason?: unknown };
  const motif = typeof corps?.reason === "string" && corps.reason.trim() ? corps.reason.trim() : null;
  session.audit = { motif: `effacement des appareils${motif ? ` : ${motif}` : ""}` };
  await bannir(id, motif, session, { effacer: true });
  return okAdmin({ appareils: await suiviEffacement(id) });
});
