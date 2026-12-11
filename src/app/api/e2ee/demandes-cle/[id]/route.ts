import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";

/**
 * GET /api/e2ee/demandes-cle/:id — le demandeur relit SA demande.
 *
 * 🔴 L'ENVELOPPE NE SE LIT QU'UNE FOIS : rendue, elle est effacée et la demande
 * passe à `livree`. Le serveur ne garde pas la clé scellée plus longtemps que
 * nécessaire, même illisible pour lui.
 */
export const GET = withAuth(async (_req: NextRequest, userId: string, ctx) => {
  const id = (await ctx.params).id ?? "";
  const d = await prisma.e2eeDemandeCle.findFirst({
    where: { id, userId },
    select: { etat: true, enveloppe: true, expireLe: true },
  });
  if (!d) return fail("Demande introuvable", 404, "NOT_FOUND");

  if (d.etat === "servie" && d.enveloppe) {
    const { count } = await prisma.e2eeDemandeCle.updateMany({
      where: { id, userId, etat: "servie" },
      data: { etat: "livree", enveloppe: null },
    });
    if (count === 0) return ok({ etat: "livree" });
    return ok({ etat: "servie", enveloppe: d.enveloppe });
  }
  if (d.etat === "ouverte" && d.expireLe.getTime() <= Date.now()) {
    await prisma.e2eeDemandeCle.updateMany({ where: { id, etat: "ouverte" }, data: { etat: "expiree" } });
    return ok({ etat: "expiree" });
  }
  return ok({ etat: d.etat });
});
