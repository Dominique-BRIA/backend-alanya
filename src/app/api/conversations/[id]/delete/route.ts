import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { invaliderConversation } from "@/lib/cache-redis.mjs";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";

// DELETE /api/conversations/:id/delete — supprime une conversation pour l'utilisateur.
// Supprime les messages, médias, participants et la conversation elle-même.
export const DELETE = withAuth(async (_req: NextRequest, userId: string, ctx) => {
  const { id: convId } = await ctx.params;

  // Vérifie que l'utilisateur est participant
  const participant = await prisma.participant.findUnique({
    where: { convId_userId: { convId, userId } },
  });
  // Un ANCIEN membre garde sa ligne : il n'a plus de droits pour autant.
  if (!participant || !participant.estMembre) {
    return fail("Conversation introuvable", 404, "NOT_FOUND");
  }

  /*
   * 🐛 « QUAND UNE PERSONNE SUPPRIME LA CONVERSATION, ELLE EST SUPPRIMÉE DES
   * DEUX CÔTÉS » (user, 27/11/2026). Cette route effaçait messages, médias,
   * membres et conversation POUR TOUT LE MONDE : l'autre perdait tout, sans
   * l'avoir demandé.
   *
   * 🔴 DÉSORMAIS, POUR MOI SEUL, comme WhatsApp. On pose sur MA ligne la date
   * d'effacement : les messages d'avant ne me sont plus servis (liste des
   * messages, recherche), la conversation sort de ma liste, et elle y revient
   * au prochain message, avec ce seul message. L'autre garde tout. Rien n'est
   * détruit ; je reste membre d'un groupe (le quitter est un autre geste).
   */
  await prisma.participant.update({
    where: { convId_userId: { convId, userId } },
    data: { effaceLe: new Date(), unreadCount: 0, isPinned: 0 },
  });
  await invaliderConversation(convId);

  return ok({ message: "Conversation supprimée", id: convId });
});
