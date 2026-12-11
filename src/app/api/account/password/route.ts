import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { hashPassword, verifyPassword } from "@/lib/password";
import { revokeOtherSessions } from "@/modules/auth/tokens";
import { champsSerrure } from "@/lib/e2ee-serrure";

// POST /api/account/password — change le mot de passe de l'utilisateur connecté.
// Body { currentPassword, newPassword }. Vérifie l'ancien mot de passe.
export const POST = withAuth(async (req: NextRequest, userId: string) => {
  const { currentPassword, newPassword, deconnecterAutres, appareilCourant, jetonCourant, serrure } =
    await req.json();

  if (typeof currentPassword !== "string" || currentPassword.length === 0) {
    return fail("Mot de passe actuel requis", 400, "MISSING_CURRENT");
  }
  if (typeof newPassword !== "string" || newPassword.length < 8) {
    return fail(
      "Le nouveau mot de passe doit contenir au moins 8 caractères",
      400,
      "WEAK_PASSWORD",
    );
  }
  if (currentPassword === newPassword) {
    return fail(
      "Le nouveau mot de passe doit être différent de l'actuel",
      400,
      "SAME_PASSWORD",
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { passwordHash: true },
  });
  if (!user || !user.passwordHash) {
    return fail("Aucun mot de passe défini sur ce compte", 400, "NO_PASSWORD");
  }

  const okPass = await verifyPassword(currentPassword, user.passwordHash);
  if (!okPass) return fail("Mot de passe actuel incorrect", 400, "BAD_CREDENTIALS");

  /*
   * 🔴 COUCHE A (27/11/2026) : L'APPAREIL QUI A LA CLÉ DE LA SAUVEGARDE ENVOIE
   * LA NOUVELLE SERRURE AVEC LE NOUVEAU MOT DE PASSE. Les deux s'écrivent dans
   * la même transaction : impossible d'avoir l'un sans l'autre. Avant, la
   * serrure suivait dans une seconde requête, et une coupure entre les deux
   * laissait la sauvegarde sous l'ancien mot de passe.
   *
   * ⚠️ FACULTATIVE : un appareil dont la sauvegarde est fermée ne peut pas la
   * fabriquer. La serrure garde alors l'ancien, et la date ci-dessous la rend
   * reconnaissable comme périmée (couche B).
   */
  let champs: ReturnType<typeof champsSerrure> | null = null;
  if (serrure !== undefined && serrure !== null) {
    if (typeof serrure !== "object") return fail("Serrure mal formée", 400, "BAD_BODY");
    champs = champsSerrure(serrure as Record<string, unknown>);
    if ("manquant" in champs) {
      return fail(`« ${champs.manquant} » manquante ou trop longue`, 400, "BAD_BODY");
    }
    const existe = await prisma.e2eeSerrure.count({ where: { userId } });
    if (existe === 0) champs = null; // Pas de sauvegarde : rien à poser.
  }

  const newHash = await hashPassword(newPassword);
  const maintenant = new Date();
  const majCompte = prisma.user.update({
    where: { id: userId },
    // La date rend une serrure « mot de passe » antérieure reconnaissable.
    data: { passwordHash: newHash, motDePasseChangeLe: maintenant },
  });
  if (champs && !("manquant" in champs)) {
    await prisma.$transaction([
      majCompte,
      prisma.e2eeSerrure.upsert({
        where: { userId_type_appareil: { userId, type: "motdepasse", appareil: "" } },
        create: { userId, type: "motdepasse", appareil: "", ...champs },
        update: { ...champs },
      }),
    ]);
  } else {
    await majCompte;
  }

  /*
   * « DÉCONNECTER MES AUTRES APPAREILS » (27/11/2026). Changer son mot de passe
   * parce qu'on le croit volé laissait ouvertes les sessions déjà connectées :
   * le changement ne révoquait rien (la réinitialisation par courriel, elle,
   * révoque tout). Facultatif, et l'appareil qui fait la demande reste
   * connecté — il doit dire qui il est, sinon on ne coupe rien.
   */
  const revocation =
    deconnecterAutres === true && typeof appareilCourant === "string" && appareilCourant.length > 0
      ? await revokeOtherSessions(
          userId,
          appareilCourant,
          typeof jetonCourant === "string" && jetonCourant.length > 0 ? jetonCourant : null,
        )
      : { count: 0, appareils: [] };

  return ok({
    message: "Mot de passe modifié",
    // Le client sait ainsi que la serrure a suivi, et n'a rien à refaire.
    serrurePosee: champs !== null && !("manquant" in champs),
    sessionsRevoquees: revocation.count,
    // À annoncer au temps réel par le client : la socket d'un appareil révoqué
    // resterait ouverte, sinon, jusqu'à ce qu'il se reconnecte.
    appareilsRevoques: revocation.appareils,
  });
});
