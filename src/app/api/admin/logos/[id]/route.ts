import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { idNumerique } from "@/lib/gestion/outils";
import { modifierLogo, supprimerLogo } from "@/lib/gestion/logos";

type Ctx = { params: Promise<{ id: string }> };

/** PUT / DELETE /api/admin/logos/:id (10/12/2026) : activer, programmer, renommer, supprimer. */
export const PUT = routeAdmin("settings.write", async (req, session, ctx: Ctx) =>
  okAdmin(await modifierLogo(idNumerique((await ctx.params).id), await req.json().catch(() => null), session)),
);

export const DELETE = routeAdmin("settings.write", async (_req, session, ctx: Ctx) => {
  await supprimerLogo(idNumerique((await ctx.params).id), session);
  return okAdmin({ ok: true });
});
