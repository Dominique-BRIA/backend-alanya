import { prisma } from "@/lib/prisma";
import { nomPourAvis } from "@/lib/messages-systeme";

/**
 * L'AVIS AU CORRESPONDANT (30/12/2026) : « X utilise un logiciel qui peut lire
 * et envoyer des messages dans cette discussion. »
 *
 * 🔴 IL N'EST PAS FACULTATIF. Dès qu'un numéro est lié, un tiers — le logiciel
 * de son propriétaire — lit cette discussion. La personne en face doit le
 * savoir. Une seule fois par discussion, au premier message qui passe par là.
 *
 * Il ne touche ni à l'aperçu ni au tri de la liste : c'est une information, pas
 * un message.
 */
export async function avertirCorrespondant(convId: string, userId: string): Promise<void> {
  try {
    const { count } = await prisma.numeroApiAvis.createMany({ data: { convId, userId }, skipDuplicates: true });
    if (count === 0) return;
    const content = JSON.stringify({ code: "numero_logiciel", actorId: userId, actor: await nomPourAvis(userId) });
    await prisma.message.create({ data: { convId, senderId: userId, content, type: "SYSTEM", status: "SENT" } });
  } catch (e) {
    console.error("[numéro lié] avis", convId, e);
  }
}
