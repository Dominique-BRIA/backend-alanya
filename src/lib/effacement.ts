import { prisma } from "@/lib/prisma";
import { dissocie } from "@/lib/telephone-lie";
import { couperEnDirect } from "@/lib/salle-temps-reel";

/**
 * EFFACER À DISTANCE CE QU'UN APPAREIL GARDE D'UN COMPTE (30/12/2026).
 *
 * 🔴 L'ORDRE EST EN BASE, le temps réel ne fait que l'accélérer. Un téléphone
 * éteint, ou dont le compte est gardé mais déconnecté, ne recevra jamais la
 * trame : il relève ses ordres à son prochain démarrage, avant toute
 * connexion, et confirme.
 *
 * ⚠️ CE QUE CELA NE PEUT PAS FAIRE : atteindre une application trop ancienne
 * pour connaître l'ordre, ni un téléphone qui ne revient jamais en ligne. La
 * console affiche donc « confirmé » seulement quand l'appareil l'a dit.
 */

/** Tous les appareils qui ont ouvert ce compte, même déconnectés depuis. */
async function appareilsConnus(userId: string): Promise<Map<string, string | null>> {
  const [lignes, sessions] = await Promise.all([
    prisma.appareil.findMany({ where: { alanyaId: userId, cookiesWebId: { not: null } }, select: { cookiesWebId: true, libelle: true } }),
    prisma.refreshToken.findMany({ where: { userId, deviceId: { not: null } }, distinct: ["deviceId"], select: { deviceId: true } }),
  ]);
  const tous = new Map<string, string | null>(sessions.map((s) => [s.deviceId!, null]));
  for (const l of lignes) tous.set(l.cookiesWebId!, l.libelle);
  return tous;
}

/**
 * Pose l'ordre d'effacement sur chaque appareil du compte, le dissocie de son
 * téléphone et coupe ses connexions en direct. Rend le nombre d'appareils visés.
 */
export async function ordonnerEffacement(userId: string, par: string): Promise<number> {
  const appareils = await appareilsConnus(userId);
  const demandePar = par.slice(0, 120);
  const demandeLe = new Date();
  await prisma.$transaction(
    [...appareils].map(([deviceId, libelle]) =>
      prisma.effacementAppareil.upsert({
        where: { userId_deviceId: { userId, deviceId } },
        create: { userId, deviceId, libelle: libelle?.slice(0, 100), demandePar, demandeLe },
        update: { libelle: libelle?.slice(0, 100), demandePar, demandeLe, recuLe: null },
      }),
    ),
  );
  // Après les ordres : l'application prévenue vient aussitôt les relever.
  await dissocie(userId);
  await couperEnDirect(userId, "effacement");
  return appareils.size;
}

/** Les comptes que cet appareil doit encore effacer. */
export async function ordresDeLAppareil(deviceId: string): Promise<string[]> {
  const l = await prisma.effacementAppareil.findMany({ where: { deviceId, recuLe: null }, select: { userId: true } });
  return l.map((o) => o.userId);
}

/** L'appareil dit avoir effacé ces comptes. */
export async function confirmerEffacement(deviceId: string, userIds: string[]) {
  await prisma.effacementAppareil.updateMany({
    where: { deviceId, userId: { in: userIds }, recuLe: null },
    data: { recuLe: new Date() },
  });
}

/**
 * Une connexion RÉUSSIE lève l'ordre resté en attente sur cet appareil.
 *
 * L'application le relève juste avant de se connecter ; s'il en reste un, elle
 * est trop ancienne pour le connaître. Laissé en place, il effacerait plus
 * tard, à sa mise à jour, un compte réactivé depuis longtemps.
 */
export async function leverOrdre(userId: string, deviceId: string | undefined) {
  if (deviceId) await prisma.effacementAppareil.deleteMany({ where: { userId, deviceId, recuLe: null } });
}

export async function suiviEffacement(userId: string) {
  const l = await prisma.effacementAppareil.findMany({ where: { userId }, orderBy: { demandeLe: "desc" } });
  return l.map((o) => ({
    appareil: o.libelle ?? "Appareil",
    demandePar: o.demandePar,
    demandeLe: o.demandeLe,
    recuLe: o.recuLe,
  }));
}
