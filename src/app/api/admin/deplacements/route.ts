import { routeAdmin } from "@/lib/gestion/session";
import { okAdmin } from "@/lib/gestion/reponses";
import { peut } from "@/lib/gestion/permissions";
import { listerSuivis, ouvrirSuivi } from "@/lib/gestion/deplacements";

/** GET /api/admin/deplacements?page=1 — le journal des suivis, sans aucune position. */
export const GET = routeAdmin("deplacements.read", async (req, session) => {
  const page = Number.parseInt(req.nextUrl.searchParams.get("page") ?? "1", 10) || 1;
  // Lire le journal ENTIER vient du rôle, jamais de la fonction qui suit.
  return okAdmin(await listerSuivis(page, session, peut(session.role, "deplacements.read", [])));
});

/** POST /api/admin/deplacements — { numero, motif } : commencer à suivre une personne. */
export const POST = routeAdmin("deplacements.suivre", async (req, session) =>
  okAdmin(await ouvrirSuivi(((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>, session), 201),
);
