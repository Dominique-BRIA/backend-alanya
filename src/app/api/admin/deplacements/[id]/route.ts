import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { fermerSuivi, positionsSuivi } from "@/lib/gestion/deplacements";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/admin/deplacements/:id?curseur= — les relevés arrivés depuis la dernière lecture. */
export const GET = routeAdmin<Ctx>("deplacements.suivre", async (req, session, { params }) =>
  okAdmin(await positionsSuivi((await params).id, req.nextUrl.searchParams.get("curseur"), session)),
);

/** DELETE /api/admin/deplacements/:id — arrêter de suivre. */
export const DELETE = routeAdmin<Ctx>("deplacements.suivre", async (_req, session, { params }) => {
  await fermerSuivi((await params).id, session);
  return okAdmin({ ok: true });
});
