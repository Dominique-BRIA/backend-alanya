import { ok } from "@/lib/http";
import { reglagesApplication } from "@/lib/version-client";

/**
 * GET /api/app/telechargement — SANS CONNEXION (09/12/2026).
 *
 * Ce que montre la page publique `alanyavox.com/telecharger` : l'APK déposé
 * depuis la console (version, taille, date, empreinte) et la fiche Play
 * Store quand elle est réglée. Rien de secret.
 */
export async function GET() {
  const { reglages, apk } = await reglagesApplication({ frais: true });
  return ok({
    apk: apk
      ? {
          build: apk.build,
          version: apk.version,
          taille: apk.taille,
          sha256: apk.sha256,
          deposeLe: apk.deposeLe,
          lien: "/api/app/telechargement/apk",
          // La version des anciens téléphones (32 bits), quand elle est déposée.
          ancien: apk.ancien
            ? { taille: apk.ancien.taille, sha256: apk.ancien.sha256, lien: "/api/app/telechargement/apk?type=ancien" }
            : null,
        }
      : null,
    lienPlayStore: reglages.lienPlayStore,
  });
}
