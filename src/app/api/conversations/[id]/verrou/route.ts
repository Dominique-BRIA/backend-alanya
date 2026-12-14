import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { assertParticipant } from "@/modules/messaging/access";
import { appareilDeLaRequete, peutReserver } from "@/lib/verrou-conversation";

/**
 * GET /api/conversations/:id/verrou — la réservation de cette conversation, du
 * point de vue de l'appareil qui demande (14/12/2026). Sert à l'application
 * téléphone, qui ouvre une conversation sans passer par la liste.
 *
 *  - `reservable` : ce compte peut réserver (rattaché à une entreprise) ;
 *  - `lock` : la réservation en cours, ou nul ;
 *  - `parMoi` : c'est CET appareil qui a la main.
 */
export const GET = withAuth(async (req: NextRequest, userId: string, ctx) => {
  const { id: convId } = await ctx.params;
  await assertParticipant(convId, userId);
  const [reservable, verrou, moi] = await Promise.all([
    peutReserver(userId),
    prisma.conversationLock.findUnique({
      where: { convId_userId: { convId, userId } },
      select: { appareilId: true, detenteur: true },
    }),
    appareilDeLaRequete(req, userId),
  ]);
  return ok({
    reservable,
    lock: verrou ? { appareilId: verrou.appareilId, detenteur: verrou.detenteur } : null,
    parMoi: verrou != null && moi != null && verrou.appareilId === moi,
    appareilId: moi,
  });
});
