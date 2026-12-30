import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ok, fail } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { rateLimit } from "@/lib/rate-limit";
import { nomAffichage } from "@/lib/display-name.mjs";
import { empreinteDansApplication } from "@/lib/empreinte-application";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/documents-sensibles/empreintes/:code — ce que dit une EMPREINTE
 * NUMÉRIQUE (24/10/2026, demande du user).
 *
 * Toute copie d'un document sensible qui sort d'Alanya porte une empreinte (le
 * `code_trace` noté par POST …/consultations), écrite aux bords et dans ses
 * métadonnées. Saisie dans les Paramètres, elle rend : le geste, la date,
 * l'appareil, le compte qui a fait sortir la copie, et l'expéditeur du
 * document d'origine.
 *
 * 🔁 FERMÉE PAR DÉFAUT DEPUIS LE 30/12/2026 (réunion) : lire le nom de quelqu'un
 * à partir d'une empreinte se fait à la console, à deux, et laisse une trace.
 * L'interrupteur `empreinteApplication` la rouvre (`empreinte-application.ts`).
 * Du 24/10 au 30/12, tout compte connecté pouvait la consulter. L'adresse IP
 * n'est jamais renvoyée ici.
 *
 * Le code se saisit en blocs (« 3F9A 0C1E … ») : espaces et casse sont
 * ignorés.
 */
export const GET = withAuth(async (_req: NextRequest, userId: string, ctx) => {
  if (!(await empreinteDansApplication())) {
    return fail("La vérification d'une empreinte se fait auprès de l'administration", 403, "EMPREINTE_FERMEE");
  }
  const rl = await rateLimit(`empreinte:${userId}`, 30, 60_000);
  if (!rl.allowed) return fail("Trop de recherches", 429, "RATE_LIMITED");

  const { code: brut } = await ctx.params;
  const code = decodeURIComponent(brut ?? "").replace(/\s+/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(code)) {
    return fail("Une empreinte compte 32 caractères (0-9, A-F)", 422, "EMPREINTE_INVALIDE");
  }

  const trace = await prisma.documentConsultation.findUnique({
    where: { codeTrace: code },
    select: {
      action: true,
      appareil: true,
      creeLe: true,
      mediaId: true,
      user: { select: { publicNumber: true, pseudo: true, nom: true } },
    },
  });
  if (!trace) return fail("Aucune copie ne porte cette empreinte", 404, "EMPREINTE_INCONNUE");

  // Le document d'origine : son déposant est l'expéditeur.
  const media = UUID.test(trace.mediaId)
    ? await prisma.mediaFile.findUnique({
        where: { id: trace.mediaId },
        select: { owner: { select: { publicNumber: true, pseudo: true, nom: true } } },
      })
    : null;

  /*
   * ⚠️ `nomAffichage` ET RIEN D'AUTRE. Cette ligne lisait `u.pseudo ?? u.nom`,
   * soit les deux colonnes DANS L'ORDRE INVERSE du reste du serveur : le nom
   * affiché est `nom` d'abord, `pseudo` en repli. Tant que la modification du
   * profil n'écrivait que `pseudo` (corrigé le 27/11/2026), un compte pouvait
   * porter deux noms, et cette empreinte-ci rendait l'autre — celui que
   * personne ne voit ailleurs. Sur une pièce qui sert à dire QUI a fait sortir
   * un document sensible, c'est la seule erreur qui compte vraiment.
   *
   * Au passage, `??` ne retenait que `null` : un `pseudo` vide rendait un nom
   * vide. `nomAffichage` élague, et retombe sur l'Alanya ID.
   */
  const personne = (u: { publicNumber: string; pseudo: string | null; nom: string | null }) => ({
    alanyaId: u.publicNumber,
    nom: nomAffichage(u),
  });

  return ok({
    empreinte: code,
    geste: trace.action,
    date: trace.creeLe.toISOString(),
    appareil: trace.appareil,
    utilisateur: personne(trace.user),
    expediteur: media ? personne(media.owner) : null,
  });
});
