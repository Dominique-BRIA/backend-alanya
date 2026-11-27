import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";

/**
 * POST /api/e2ee/demandes-cle/:id/reponse — un appareil qui a la clé la scelle
 * pour le demandeur. Body `{ enveloppe }`.
 *
 * ⚠️ LA PREMIÈRE RÉPONSE GAGNE : deux appareils du compte peuvent répondre en
 * même temps ; le second reçoit 409 et n'a rien à faire.
 */
export const POST = withAuth(async (req: NextRequest, userId: string, ctx) => {
  const id = (await ctx.params).id ?? "";
  let enveloppe: unknown;
  try {
    enveloppe = ((await req.json()) as { enveloppe?: unknown } | null)?.enveloppe;
  } catch {
    return fail("Corps JSON invalide", 400, "BAD_JSON");
  }
  if (typeof enveloppe !== "string" || enveloppe.length < 40 || enveloppe.length > 200) {
    return fail("Enveloppe mal formée", 400, "BAD_BODY");
  }
  const { count } = await prisma.e2eeDemandeCle.updateMany({
    where: { id, userId, etat: "ouverte", expireLe: { gt: new Date() } },
    data: { etat: "servie", enveloppe, serviLe: new Date() },
  });
  if (count === 0) return fail("Demande déjà traitée ou expirée", 409, "DEJA_TRAITEE");
  return ok({ servie: true });
});
