import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { revokeDeviceSessions } from "@/modules/auth/tokens";

/**
 * POST /api/e2ee/demandes-cle/:id/refus — « Ce n'est pas moi ».
 *
 * 🔴 ON NE FAIT PAS QUE REFUSER : la session de l'appareil inconnu est
 * révoquée. Quelqu'un qui demande la clé est connecté au compte avec son mot de
 * passe ; s'il n'est pas le titulaire, le laisser en place serait absurde. La
 * réponse rend l'appareil, que le client annonce au temps réel.
 */
export const POST = withAuth(async (_req: NextRequest, userId: string, ctx) => {
  const id = (await ctx.params).id ?? "";
  const d = await prisma.e2eeDemandeCle.findFirst({
    where: { id, userId, etat: "ouverte" },
    select: { appareil: true },
  });
  if (!d) return fail("Demande déjà traitée ou expirée", 409, "DEJA_TRAITEE");
  await prisma.e2eeDemandeCle.updateMany({ where: { id, etat: "ouverte" }, data: { etat: "refusee" } });
  const sessions = await revokeDeviceSessions(userId, d.appareil);
  return ok({ refusee: true, appareil: d.appareil, sessionsRevoquees: sessions });
});
