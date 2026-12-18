import { withAuth } from "@/lib/auth-context";
import { fail, ok } from "@/lib/http";
import { marquerVue } from "@/lib/publicites";
import { prisma } from "@/lib/prisma";

/**
 * POST /api/app/publicites/:id/vue — la publicité a été montrée (18/12/2026).
 *
 * Corps facultatif `{ "clic": true }` : la personne a cliqué dessus. Les deux
 * chiffres sont ce que l'annonceur achète, et c'est pour ça qu'ils se comptent
 * ICI et non dans le navigateur — un client ne compte pas sa propre facture.
 */
export const POST = withAuth(async (req, userId, ctx) => {
  const { id } = await ctx.params;
  if (!/^\d{1,18}$/.test(id ?? "")) return fail("Publicité inconnue", 404, "NOT_FOUND");
  const publiciteId = BigInt(id);
  const existe = await prisma.publicite.count({ where: { id: publiciteId } });
  if (!existe) return fail("Publicité inconnue", 404, "NOT_FOUND");
  const corps = (await req.json().catch(() => null)) as { clic?: unknown } | null;
  await marquerVue(publiciteId, userId, corps?.clic === true);
  return ok({ ok: true });
});
