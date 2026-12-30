import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { revoquerCle } from "@/lib/gestion/dossiers";

type Ctx = { params: Promise<{ id: string }> };

/** DELETE /api/admin/cles-plateforme/:id — révoque une clé, sans retour. */
export const DELETE = routeAdmin("dossiers.cles", async (_req, session, ctx: Ctx) => {
  await revoquerCle((await ctx.params).id, session);
  return okAdmin({ ok: true });
});
