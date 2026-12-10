import { readFile } from "node:fs/promises";
import { fail } from "@/lib/http";
import { cheminLogo } from "@/lib/logos-site";

/**
 * GET /api/app/logo/<empreinte>.webp — l'image, SANS CONNEXION (10/12/2026).
 *
 * 🔴 CACHE D'UN AN, IMMUABLE : le nom EST l'empreinte du contenu. Un nouveau
 * logo a un nouveau nom ; celui-ci ne changera jamais. Le navigateur ne le
 * télécharge donc qu'une fois. Quelques dizaines de Ko : lu en mémoire.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ fichier: string }> }) {
  const { fichier } = await ctx.params;
  let octets: Buffer;
  try {
    octets = await readFile(cheminLogo(fichier));
  } catch {
    return fail("Logo introuvable", 404, "NOT_FOUND");
  }
  return new Response(new Uint8Array(octets), {
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(octets.length),
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
