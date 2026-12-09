import { withAuth } from "@/lib/auth-context";
import { fail, ok } from "@/lib/http";
import { marquerVue } from "@/lib/fenetres-app";
import { prisma } from "@/lib/prisma";

/**
 * POST /api/app/fenetres/:id/vue — la fenêtre a été vue (09/12/2026).
 * Une fenêtre « une fois » ne revient plus sur aucun appareil du compte.
 */
export const POST = withAuth(async (_req, userId, ctx) => {
  const { id } = await ctx.params;
  if (!/^\d{1,18}$/.test(id ?? "")) return fail("Fenêtre inconnue", 404, "NOT_FOUND");
  const fenetreId = BigInt(id);
  const existe = await prisma.fenetreApp.count({ where: { id: fenetreId } });
  if (!existe) return fail("Fenêtre inconnue", 404, "NOT_FOUND");
  await marquerVue(fenetreId, userId);
  return ok({ ok: true });
});
