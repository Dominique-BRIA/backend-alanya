import { type NextRequest } from "next/server";
import { empreinteIdRecuperation, nouveauCodeRecuperation } from "@/lib/id-recuperation";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import { verifyPassword } from "@/lib/password";
import { sendRecoveryCodeEmail } from "@/lib/mailer";
import { z } from "zod";

/**
 * LE CODE DE RÉCUPÉRATION DANS LES RÉGLAGES (refait le 28/11/2026).
 *
 * 🔴 LE CODE OUVRE DÉSORMAIS AUSSI LA SAUVEGARDE DES MESSAGES (décision du
 * user) : il ne se garde plus en clair, seulement en empreinte. On ne peut
 * donc plus le REVOIR — seulement en GÉNÉRER UN NOUVEAU (POST, mot de passe à
 * l'appui), qui remplace l'ancien.
 *
 * GET /api/account/recovery-id — l'état, sans le secret :
 *  - `aCode` : le compte a-t-il un code ;
 *  - `codeARelier` : un code d'AVANT, encore en clair, à relier à la
 *    sauvegarde. Rendu tant que l'appareil ne l'a pas relié (`PUT`) ; il est
 *    alors haché et effacé. Rien pour un code neuf.
 *
 * ⚠️ NE JAMAIS AJOUTER CE CODE À `GET /api/me` : ce profil est chargé et mis en
 * cache partout. `/api/me` dit seulement s'il EXISTE.
 */
export const GET = withAuth(async (req: NextRequest, userId: string) => {
  const rl = await rateLimit(`recovery-id:${clientIp(req)}`, 10, 60_000);
  if (!rl.allowed) {
    return fail("Trop de demandes, réessayez plus tard", 429, "RATE_LIMITED");
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { idRecuperation: true, idRecuperationEmpreinte: true, email: true },
  });
  if (!user) return fail("Utilisateur introuvable", 404, "NOT_FOUND");

  return ok({
    aCode: user.idRecuperation !== null || user.idRecuperationEmpreinte !== null,
    codeARelier: user.idRecuperationEmpreinte ? null : user.idRecuperation,
    // Ce qui protège RÉELLEMENT ce compte : code, adresse, ou les deux.
    aAdresse: user.email !== null,
  });
});

/**
 * POST /api/account/recovery-id — GÉNÉRER UN NOUVEAU CODE, mot de passe à
 * l'appui. L'ancien cesse de marcher. Le code neuf est rendu UNE fois : le
 * client le montre, puis le relie à la sauvegarde (serrure « code »).
 *
 * ⚠️ LE MOT DE PASSE EST EXIGÉ, ET PAS SEULEMENT UNE SESSION : un code permet
 * de réinitialiser le mot de passe et d'ouvrir la sauvegarde. Une session
 * volée ne doit pas suffire à s'en fabriquer un.
 */
export const POST = withAuth(async (req: NextRequest, userId: string) => {
  const rl = await rateLimit(`recovery-id:${clientIp(req)}`, 10, 60_000);
  if (!rl.allowed) {
    return fail("Trop de demandes, réessayez plus tard", 429, "RATE_LIMITED");
  }

  const { password } = z
    .object({ password: z.string().min(1, "Mot de passe requis") })
    .parse(await req.json());

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, passwordHash: true, publicNumber: true },
  });
  if (!user) return fail("Utilisateur introuvable", 404, "NOT_FOUND");

  // Un compte sans `passwordHash` est une inscription jamais terminée : il n'y
  // a rien à comparer, et laisser passer reviendrait à ne pas contrôler.
  if (!user.passwordHash || !(await verifyPassword(password, user.passwordHash))) {
    return fail("Mot de passe incorrect", 403, "BAD_PASSWORD");
  }

  const idRecuperation = await nouveauCodeRecuperation(userId);
  // Le nouveau code part aussi par courriel (28/11/2026) : sans cela, la boîte
  // garderait l'ancien, qui ne marche plus. En fond, comme à l'inscription.
  if (user.email) {
    void sendRecoveryCodeEmail(user.email, idRecuperation, {
      alanyaId: user.publicNumber,
      nouveau: true,
      langue: req.headers.get("accept-language"),
    });
  }
  return ok({ idRecuperation, aAdresse: user.email !== null, envoyeParCourriel: user.email !== null });
});

/**
 * PUT /api/account/recovery-id — le code d'AVANT est relié à la sauvegarde :
 * on le hache et l'on efface sa forme en clair. Idempotent.
 */
export const PUT = withAuth(async (_req: NextRequest, userId: string) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { idRecuperation: true, idRecuperationEmpreinte: true },
  });
  if (!user) return fail("Utilisateur introuvable", 404, "NOT_FOUND");
  if (user.idRecuperation && !user.idRecuperationEmpreinte) {
    await prisma.user.update({
      where: { id: userId },
      data: {
        idRecuperation: null,
        idRecuperationEmpreinte: await empreinteIdRecuperation(user.idRecuperation),
      },
    });
  }
  return ok({ relie: true });
});
