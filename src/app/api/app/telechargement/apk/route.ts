import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { fail } from "@/lib/http";
import { cheminApk } from "@/lib/fenetres-app";
import { reglagesApplication } from "@/lib/version-client";

/**
 * GET /api/app/telechargement/apk — le fichier, SANS CONNEXION (09/12/2026).
 *
 * Servi en flux, sans le charger en mémoire. Le nom proposé au navigateur
 * porte le numéro de construction : deux téléchargements ne se confondent pas.
 */
export async function GET() {
  const { apk } = await reglagesApplication({ frais: true });
  if (!apk) return fail("Aucune version à télécharger", 404, "NOT_FOUND");
  let chemin: string;
  let taille: number;
  try {
    chemin = cheminApk(apk.fichier);
    taille = (await stat(chemin)).size;
  } catch {
    return fail("Aucune version à télécharger", 404, "NOT_FOUND");
  }
  const flux = Readable.toWeb(createReadStream(chemin)) as ReadableStream<Uint8Array>;
  return new Response(flux, {
    headers: {
      "Content-Type": "application/vnd.android.package-archive",
      "Content-Length": String(taille),
      "Content-Disposition": `attachment; filename="Alanya-Work-${apk.build}.apk"`,
      "Cache-Control": "no-store",
    },
  });
}
