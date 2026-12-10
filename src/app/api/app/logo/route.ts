import { NextResponse } from "next/server";
import { logoDuMoment } from "@/lib/logos-site";

/**
 * GET /api/app/logo — le logo de fête du SITE en ce moment, SANS CONNEXION
 * (10/12/2026). La page de connexion l'affiche aussi.
 *
 * `{ logo: { url, nom } | null, jusqua }` : `jusqua`, le prochain changement
 * prévu (fin d'une fête, début d'une autre), pour que le site ne redemande pas
 * avant. Quelques octets ; gardé une minute au plus, jamais au-delà du
 * prochain changement.
 */
export async function GET() {
  const { logo, prochainChangement } = await logoDuMoment();
  /*
   * ⚠️ UNE MINUTE AU PLUS, JAMAIS AU-DELÀ DU PROCHAIN CHANGEMENT (recette du
   * 10/12/2026). Gardée cinq minutes d'office, une réponse lue juste avant la fin d'une
   * fête resservait l'ancien logo après l'heure : l'onglet ouvert, qui repose
   * la question à l'heure dite, recevait sa propre copie.
   */
  const avantChangement = prochainChangement
    ? Math.floor((prochainChangement.getTime() - Date.now()) / 1000)
    : 60;
  const garde = Math.max(0, Math.min(60, avantChangement));
  return NextResponse.json(
    {
      logo: logo ? { url: `/api/app/logo/${logo.fichier}`, nom: logo.nom } : null,
      jusqua: prochainChangement?.toISOString() ?? null,
    },
    { headers: { "Cache-Control": `public, max-age=${garde}` } },
  );
}
