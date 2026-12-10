import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { idUuid } from "@/lib/gestion/outils";
import { changerSessionsWeb } from "@/lib/gestion/comptes";

type Ctx = { params: Promise<{ id: string }> };

/**
 * PUT /api/admin/users/:id/sessions — `{ sessionsWeb: 1…10 }` (10/12/2026) :
 * combien de navigateurs ce compte peut ouvrir en même temps, en plus de son
 * téléphone.
 */
export const PUT = routeAdmin("users.sessions", async (req, session, ctx: Ctx) => {
  const id = idUuid((await ctx.params).id, "USER_NOT_FOUND");
  return okAdmin(await changerSessionsWeb(id, await req.json().catch(() => null), session));
});
