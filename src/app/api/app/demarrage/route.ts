import { withAuth } from "@/lib/auth-context";
import { ok } from "@/lib/http";
import { fenetresPour } from "@/lib/fenetres-app";
import { etatMiseAJour, reglagesApplication, versionDeLaRequete } from "@/lib/version-client";

/**
 * GET /api/app/demarrage — ce que l'application doit montrer en démarrant
 * (09/12/2026) : l'état de mise à jour de CETTE version (à jour, conseillée,
 * obligatoire) et les fenêtres de la console qui la visent.
 *
 * La version vient de l'en-tête `X-Alanya-Version` (`version-client.ts`).
 * Sans lui (application ancienne, qui n'appelle d'ailleurs pas cette route),
 * rien à montrer.
 */
export const GET = withAuth(async (req, userId) => {
  const v = versionDeLaRequete(req);
  const { reglages, apk } = await reglagesApplication();
  return ok({
    miseAJour: etatMiseAJour(v, reglages, apk),
    fenetres: await fenetresPour(userId, v),
  });
});
