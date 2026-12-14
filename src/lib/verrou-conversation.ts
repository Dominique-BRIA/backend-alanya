import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth-context";
import { HttpError } from "@/lib/http";

/**
 * RÉSERVER UNE CONVERSATION — la « prise de main » (14/12/2026).
 *
 * Un compte d'ENTREPRISE (numéro partagé entre plusieurs agents) réserve une
 * conversation depuis un de ses appareils : ses autres appareils la lisent
 * toujours, mais n'y écrivent plus. Le verrou lui-même vit dans
 * `conversation_lock` et se pose par le temps réel (`handleConversationLock`).
 *
 * 🔴 RÉSERVÉ AUX COMPTES RATTACHÉS À UNE ENTREPRISE (décision du user,
 * 14/12/2026). Un particulier n'a qu'un téléphone et un navigateur : la
 * réservation ne lui servait à rien, et une réservation oubliée lui retirait
 * l'écriture et les appels sur ses autres appareils, pour toujours.
 */
export async function peutReserver(userId: string): Promise<boolean> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { idCompany: true } });
  return u?.idCompany != null;
}

/**
 * L'appareil (registre `appareils`) qui fait cette requête HTTP, ou `null`.
 *
 * Lu par la SESSION (`sid` du jeton → `refresh_tokens.device_id` → appareil),
 * jamais par ce que le client affirme : un appareil ne peut pas se faire
 * passer pour celui qui a la main.
 */
export async function appareilDeLaRequete(req: NextRequest, userId: string): Promise<number | null> {
  const { sid } = requireUser(req);
  if (!sid) return null;
  const session = await prisma.refreshToken.findUnique({ where: { id: sid }, select: { deviceId: true } });
  if (!session?.deviceId) return null;
  const a = await prisma.appareil.findUnique({
    where: { cookiesWebId_alanyaId: { cookiesWebId: session.deviceId, alanyaId: userId } },
    select: { appareilId: true },
  });
  return a?.appareilId ?? null;
}

export const MESSAGE_RESERVEE = "Cette conversation est réservée par un autre appareil de ce compte.";

/**
 * Refuse l'ÉCRITURE dans une conversation réservée par un autre appareil.
 *
 * 🐛 L'APPLICATION TÉLÉPHONE ÉCRIVAIT QUAND MÊME : le contrôle n'existait que
 * dans le temps réel (`handleSend`), et le téléphone envoie ses messages par
 * cette route HTTP. Même règle désormais des deux côtés.
 *
 * ⚠️ Même tolérance que le temps réel : un appareil qu'on ne sait pas
 * identifier (jeton d'avant `sid`) n'est pas refusé — il pourrait être le
 * détenteur lui-même.
 */
export async function refuserSiReserveeAilleurs(
  req: NextRequest,
  userId: string,
  convIds: string[],
): Promise<void> {
  if (convIds.length === 0) return;
  const verrous = await prisma.conversationLock.findMany({
    where: { userId, convId: { in: convIds } },
    select: { appareilId: true },
  });
  if (verrous.length === 0) return;
  const moi = await appareilDeLaRequete(req, userId);
  if (moi === null) return;
  if (verrous.some((v) => v.appareilId !== moi)) {
    throw new HttpError(423, MESSAGE_RESERVEE, "CONVERSATION_RESERVEE");
  }
}
