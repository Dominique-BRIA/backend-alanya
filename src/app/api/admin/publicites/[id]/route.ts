import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { idNumerique } from "@/lib/gestion/outils";
import { modifierPublicite, supprimerPublicite } from "@/lib/gestion/publicites";

type Ctx = { params: Promise<{ id: string }> };

/** PUT / DELETE /api/admin/publicites/:id (18/12/2026). */
export const PUT = routeAdmin("broadcasts.send", async (req, _s, ctx: Ctx) =>
  okAdmin(await modifierPublicite(idNumerique((await ctx.params).id), await req.json().catch(() => null))),
);

export const DELETE = routeAdmin("broadcasts.cancel", async (_req, _s, ctx: Ctx) => {
  await supprimerPublicite(idNumerique((await ctx.params).id));
  return okAdmin({ ok: true });
});
