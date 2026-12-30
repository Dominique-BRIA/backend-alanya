import { type NextRequest } from "next/server";
import { refuserSiMaintenance } from "@/lib/maintenance";
import { refuserSiInscriptionFermee } from "@/lib/inscription-libre";
import { prisma } from "@/lib/prisma";
import { ok, fail, handleError } from "@/lib/http";
import { verifySchema } from "@/lib/validation";
import { verifyOtp } from "@/lib/otp";
import { signSetupToken } from "@/lib/jwt";
import { generateUniquePublicNumber } from "@/lib/publicNumber";
import { empreinteIdRecuperation, tirerIdRecuperation } from "@/lib/id-recuperation";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import { sendRecoveryCodeEmail } from "@/lib/mailer";

const MAX_ATTEMPTS = 5;

// POST /api/auth/verify
// Vérifie le code OTP. En cas de succès, crée (ou retrouve) l'utilisateur avec son
// numéro public à 6 chiffres et renvoie un « setupToken » pour l'étape pseudo + mot de passe.
export async function POST(req: NextRequest) {
  try {
    await refuserSiMaintenance();
    // Création de compte réservée à l'administration, si la console l'a décidé
    // (30/12/2026). Les DEUX portes sont gardées : voir `inscription-libre.ts`.
    await refuserSiInscriptionFermee();
    const rl = await rateLimit(`verify:${clientIp(req)}`, 10, 60_000);
    if (!rl.allowed) return fail("Trop de tentatives, réessayez plus tard", 429, "RATE_LIMITED");

    const { email, code } = verifySchema.parse(await req.json());

    const record = await prisma.emailVerification.findFirst({
      where: { email, consumed: false },
      orderBy: { createdAt: "desc" },
    });
    if (!record) return fail("Aucun code en attente pour cet email", 400, "NO_OTP");
    if (record.expiresAt < new Date()) return fail("Code expiré", 400, "OTP_EXPIRED");
    if (record.attempts >= MAX_ATTEMPTS) {
      return fail("Trop de tentatives, redemandez un code", 429, "TOO_MANY_ATTEMPTS");
    }

    const valid = await verifyOtp(code, record.codeHash);
    if (!valid) {
      await prisma.emailVerification.update({
        where: { id: record.id },
        data: { attempts: { increment: 1 } },
      });
      return fail("Code incorrect", 400, "OTP_INVALID");
    }

    await prisma.emailVerification.update({
      where: { id: record.id },
      data: { consumed: true },
    });

    // Crée l'utilisateur s'il n'existe pas, en générant son numéro public.
    let user = await prisma.user.findUnique({ where: { email } });
    let codeNeuf: string | null = null;
    if (!user) {
      const publicNumber = await generateUniquePublicNumber();
      /*
       * 🔴 LE CODE DE RÉCUPÉRATION AUSSI, AVEC UNE ADRESSE (27/11/2026, demande
       * du user). Il n'était tiré que pour une inscription sans adresse ; tout
       * compte en a désormais un, montré une fois à la fin de l'inscription.
       * Il double l'adresse : perdue ou fermée, le compte se reprend encore.
       */
      // Rangé haché (28/11/2026) : il ouvre aussi la sauvegarde.
      codeNeuf = tirerIdRecuperation();
      user = await prisma.user.create({
        data: {
          email,
          emailVerified: true,
          publicNumber,
          idRecuperationEmpreinte: await empreinteIdRecuperation(codeNeuf),
        },
      });
    } else if (!user.emailVerified || !user.passwordHash) {
      // Inscription reprise avant la fin : le code n'a jamais été montré
      // jusqu'au bout — on en tire un neuf, que l'écran de fin montrera.
      codeNeuf = user.passwordHash ? null : tirerIdRecuperation();
      user = await prisma.user.update({
        where: { id: user.id },
        data: {
          emailVerified: true,
          ...(codeNeuf
            ? { idRecuperation: null, idRecuperationEmpreinte: await empreinteIdRecuperation(codeNeuf) }
            : {}),
        },
      });
    }

    const setupToken = signSetupToken(user.id);
    const needsSetup = !user.passwordHash;
    /*
     * 🔴 LE CODE PART AUSSI PAR COURRIEL (décision du user, 28/11/2026 : « ce
     * sera un moyen de garder leur code »). EN FOND : l'inscription n'attend
     * pas le fournisseur, et un envoi perdu ne la fait pas échouer — l'écran
     * de fin montre le code de toute façon.
     */
    if (needsSetup && codeNeuf && user.email) {
      void sendRecoveryCodeEmail(user.email, codeNeuf, {
        alanyaId: user.publicNumber,
        langue: req.headers.get("accept-language"),
      });
    }
    return ok({
      message: "Email vérifié",
      setupToken,
      publicNumber: user.publicNumber,
      needsSetup,
      /*
       * ⚠️ SEULEMENT TANT QUE L'INSCRIPTION N'EST PAS FINIE : c'est l'écran de
       * fin qui le montre. Un compte déjà fait ne le rend jamais par cette
       * route — il le relit dans ses réglages, mot de passe à l'appui.
       */
      ...(needsSetup && codeNeuf ? { idRecuperation: codeNeuf } : {}),
    });
  } catch (err) {
    return handleError(err);
  }
}
