import { NextResponse, type NextRequest } from "next/server";

// CORS pour permettre à l'app Flutter Web (autre origine) d'appeler l'API.
// On utilise des tokens Bearer (pas de cookies), donc l'origine '*' est acceptable.
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
  /*
   * ⚠️ `X-Api-Key` FAIT PARTIE DE LA LISTE, et son absence était bloquante.
   *
   * Un navigateur n'envoie que les en-têtes annoncés ici : une console
   * développeur qui propose « essayer cette requête » — ce que fait tout
   * tableau de bord d'API — échouait au préflight sans le moindre message
   * exploitable, la requête n'atteignant jamais la route.
   *
   * L'API v1 accepte les deux formes (`X-Api-Key` et `Authorization: Bearer
   * ak_…`) : les deux doivent donc être utilisables depuis un navigateur, sinon
   * la moitié de la documentation décrit quelque chose d'impossible.
   *
   * `X-Envoi-Jeton` : le jeton d'un envoi en morceaux (`/api/media/envois`),
   * que le client web présentera pour chaque morceau.
   *
   * `X-Alanya-Capacites` (07/11/2026) : ce que sait faire l'appareil
   * (« sfu »), envoyé en décrochant ou en entrant en réunion.
   *
   * `X-Alanya-Version` (09/12/2026) : plateforme et numéro de construction de
   * l'application (`src/lib/version-client.ts`).
   *
   * `Range` (29/12/2026) : reprendre un téléchargement là où il s'est arrêté.
   */
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Api-Key, X-Envoi-Jeton, X-Alanya-Capacites, X-Alanya-Version, Range",
  // Un téléchargement repris (`?flux=1`) : la page doit pouvoir lire où il en est.
  "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges",
  "Access-Control-Max-Age": "86400",
};

export function middleware(req: NextRequest) {
  // Préflight
  if (req.method === "OPTIONS") {
    return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
  }

  const res = NextResponse.next();
  for (const [k, v] of Object.entries(CORS_HEADERS)) res.headers.set(k, v);
  return res;
}

export const config = {
  matcher: "/api/:path*",
};
