import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { idUuid } from "@/lib/gestion/outils";
import { ecrireFonctions } from "@/lib/gestion/fonctions";

type Ctx = { params: Promise<{ id: string }> };

/** PUT /api/admin/users/:id/fonctions — `{ fonctions: [...] }`, la liste entière. */
export const PUT = routeAdmin("fonctions.write", async (req, session, ctx: Ctx) => {
  const id = idUuid((await ctx.params).id, "USER_NOT_FOUND");
  const corps = (await req.json().catch(() => ({}))) as { fonctions?: unknown };
  return okAdmin(await ecrireFonctions(id, corps?.fonctions, session));
});
