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
 *
 * 🔁 REPRISE APRÈS COUPURE (10/12/2026, décision du user). L'APK pèse plus de
 * 200 Mo : sur une connexion lente, une coupure à 80 % obligeait à tout
 * recommencer. Le serveur accepte maintenant une demande de MORCEAU
 * (`Range: bytes=début-fin`) et répond 206 avec ce morceau seul : le
 * navigateur (ou le gestionnaire de téléchargements du téléphone) reprend là
 * où il s'était arrêté. `ETag` = l'empreinte du fichier : si l'APK a changé
 * entre-temps, `If-Range` ne correspond plus, et le fichier entier repart.
 */
export async function GET(req: Request) {
  const { apk } = await reglagesApplication({ frais: true });
  if (!apk) return fail("Aucune version à télécharger", 404, "NOT_FOUND");
  // `?type=ancien` : la version 32 bits des anciens téléphones (10/12/2026).
  const ancien = new URL(req.url).searchParams.get("type") === "ancien";
  const fichier = ancien ? apk.ancien : apk;
  if (!fichier) return fail("Aucune version pour les anciens téléphones", 404, "NOT_FOUND");
  let chemin: string;
  let taille: number;
  try {
    chemin = cheminApk(fichier.fichier);
    taille = (await stat(chemin)).size;
  } catch {
    return fail("Aucune version à télécharger", 404, "NOT_FOUND");
  }

  const etag = `"${fichier.sha256}"`;
  const communs = {
    "Content-Type": "application/vnd.android.package-archive",
    "Content-Disposition": `attachment; filename="Alanya-Work-${apk.build}${ancien ? "-anciens-telephones" : ""}.apk"`,
    "Accept-Ranges": "bytes",
    ETag: etag,
    "Cache-Control": "no-store",
  };

  const morceau = lireMorceau(req.headers.get("range"), taille);
  const ifRange = req.headers.get("if-range");
  const memeFichier = !ifRange || ifRange === etag;

  if (morceau === "INVALIDE") {
    return new Response(null, { status: 416, headers: { ...communs, "Content-Range": `bytes */${taille}` } });
  }
  if (morceau && memeFichier) {
    const { debut, fin } = morceau;
    const flux = Readable.toWeb(createReadStream(chemin, { start: debut, end: fin })) as ReadableStream<Uint8Array>;
    return new Response(flux, {
      status: 206,
      headers: { ...communs, "Content-Length": String(fin - debut + 1), "Content-Range": `bytes ${debut}-${fin}/${taille}` },
    });
  }

  const flux = Readable.toWeb(createReadStream(chemin)) as ReadableStream<Uint8Array>;
  return new Response(flux, { headers: { ...communs, "Content-Length": String(taille) } });
}

/**
 * Un seul morceau `bytes=a-b`, `bytes=a-` ou `bytes=-n` (les n derniers).
 * `null` : pas de demande de morceau (ou plusieurs : on sert tout).
 */
function lireMorceau(entete: string | null, taille: number): { debut: number; fin: number } | null | "INVALIDE" {
  if (!entete) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(entete.trim());
  if (!m) return null;
  const [, a, b] = m;
  if (a === "" && b === "") return "INVALIDE";
  let debut: number;
  let fin: number;
  if (a === "") {
    const n = Number(b);
    if (n === 0) return "INVALIDE";
    debut = Math.max(0, taille - n);
    fin = taille - 1;
  } else {
    debut = Number(a);
    fin = b === "" ? taille - 1 : Math.min(Number(b), taille - 1);
  }
  if (!Number.isSafeInteger(debut) || !Number.isSafeInteger(fin) || debut > fin || debut >= taille) return "INVALIDE";
  return { debut, fin };
}
