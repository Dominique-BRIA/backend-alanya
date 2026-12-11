import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { prevenir } from "@/lib/e2ee-contacts-recuperation";

/**
 * POST /api/e2ee/demandes-contacts/:id/fin — le secret est refait : la demande
 * se clôt et les parts rescellées sont EFFACÉES du serveur. Les contacts qui
 * n'avaient pas répondu voient leur carte se refermer.
 */
export const POST = withAuth(async (_req: NextRequest, userId: string, ctx) => {
  const id = (await ctx.params).id ?? "";
  const d = await prisma.e2eeDemandeContacts.findFirst({
    where: { id, ownerId: userId },
    select: { sollicites: true },
  });
  if (!d) return fail("Demande introuvable", 404, "NOT_FOUND");
  await prisma.$transaction([
    prisma.e2eeDemandeContacts.updateMany({ where: { id, etat: "ouverte" }, data: { etat: "reconstituee" } }),
    prisma.e2eeReponseContact.updateMany({ where: { demandeId: id }, data: { enveloppe: null } }),
  ]);
  await prevenir(d.sollicites, "demande_close");
  return ok({ fini: true });
});
