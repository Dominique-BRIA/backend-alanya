import { NextRequest } from "next/server";
import { fail, ok } from "@/lib/http";
import { cleServiceValide } from "@/lib/cle-service";
import { publicUrl } from "@/modules/media/b2-public";
import { saveBuffer } from "@/modules/media/storage";

/**
 * POST /api/service/publicites/media (19/12/2026) — déposer l'image ou la
 * vidéo d'une publicité. Champ `file` d'un formulaire multipart.
 *
 * Répond `{ chemin, url, type, taille }`. C'est `chemin` — relatif — qui se
 * range dans `publicites.media_url` ; `url` ne sert qu'à montrer un aperçu
 * dans la console.
 *
 * 🔴 POURQUOI LE DÉPÔT PASSE PAR NOUS. La convention du seau ouvert (préfixe,
 * nom du jour, extension) ne vit qu'ici. Donnée à une seconde console, elle
 * existerait en deux endroits, et le jour où l'une change, les médias de
 * l'autre deviennent introuvables — sans erreur, juste des cadres vides. Et
 * l'autre console n'a alors besoin d'aucun identifiant d'écriture sur le seau.
 */

/**
 * ⚠️ PLAFONDS PENSÉS POUR CEUX QUI REGARDENT, pas pour le disque.
 *
 * L'encart fait 320 px de large. Une vidéo de 50 Mo n'y sera pas plus belle —
 * elle sera simplement impossible à charger sur une connexion de Douala, et
 * l'annonceur aura payé un affichage que personne n'a vu. Le média part
 * AVANT que la publicité ne compte : un fichier trop lourd ne coûte pas qu'à
 * nous.
 */
const MAX_IMAGE = 5 * 1024 * 1024;
const MAX_VIDEO = 20 * 1024 * 1024;

/**
 * Ce qu'on accepte, reconnu AUX OCTETS et non au nom ni au type annoncé.
 *
 * 🔴 `file.type` VIENT DU CLIENT : il s'écrit à la main. Un fichier nommé
 * `.jpg` et déclaré `image/jpeg` peut être n'importe quoi. On lit donc la
 * signature au début du fichier, qui, elle, ne se négocie pas.
 *
 * ⚠️ PAS DE SVG, VOLONTAIREMENT. Un SVG est un document : il peut porter du
 * script et des références extérieures. Il n'apporte rien ici qu'un PNG ne
 * fasse, et il ouvrirait une porte pour une commodité nulle.
 */
const SIGNATURES: Array<{ mime: string; ext: string; video: boolean; test: (o: Uint8Array) => boolean }> = [
  { mime: "image/jpeg", ext: ".jpg", video: false, test: (o) => o[0] === 0xff && o[1] === 0xd8 && o[2] === 0xff },
  {
    mime: "image/png",
    ext: ".png",
    video: false,
    test: (o) => o[0] === 0x89 && o[1] === 0x50 && o[2] === 0x4e && o[3] === 0x47,
  },
  { mime: "image/gif", ext: ".gif", video: false, test: (o) => texte(o, 0, 3) === "GIF" },
  {
    mime: "image/webp",
    ext: ".webp",
    video: false,
    test: (o) => texte(o, 0, 4) === "RIFF" && texte(o, 8, 4) === "WEBP",
  },
  { mime: "video/mp4", ext: ".mp4", video: true, test: (o) => texte(o, 4, 4) === "ftyp" },
  {
    mime: "video/webm",
    ext: ".webm",
    video: true,
    test: (o) => o[0] === 0x1a && o[1] === 0x45 && o[2] === 0xdf && o[3] === 0xa3,
  },
];

function texte(o: Uint8Array, debut: number, longueur: number): string {
  return Buffer.from(o.subarray(debut, debut + longueur)).toString("latin1");
}

export async function POST(req: NextRequest) {
  if (!cleServiceValide(req)) return fail("Clé de service invalide", 401, "UNAUTHORIZED");

  const formulaire = await req.formData().catch(() => null);
  const fichier = formulaire?.get("file");
  if (!(fichier instanceof File)) return fail("Aucun fichier reçu", 400, "FILE_REQUIRED");

  /*
   * ⚠️ LA TAILLE SE VÉRIFIE AVANT DE LIRE LES OCTETS. `arrayBuffer()` charge
   * tout en mémoire : refuser après coup laisserait un fichier de 500 Mo
   * traverser le processus avant qu'on dise non.
   */
  if (fichier.size > MAX_VIDEO) {
    return fail(`Fichier trop lourd (${Math.round(MAX_VIDEO / 1024 / 1024)} Mo au plus)`, 413, "FILE_TOO_LARGE");
  }

  const octets = new Uint8Array(await fichier.arrayBuffer());
  if (octets.length < 12) return fail("Fichier illisible", 400, "UNSUPPORTED_TYPE");

  const reconnu = SIGNATURES.find((s) => s.test(octets));
  if (!reconnu) {
    return fail("Seules les images JPEG, PNG, GIF, WebP et les vidéos MP4 ou WebM sont acceptées", 400, "UNSUPPORTED_TYPE");
  }

  const plafond = reconnu.video ? MAX_VIDEO : MAX_IMAGE;
  if (octets.length > plafond) {
    return fail(
      `${reconnu.video ? "Vidéo" : "Image"} trop lourde (${Math.round(plafond / 1024 / 1024)} Mo au plus)`,
      413,
      "FILE_TOO_LARGE",
    );
  }

  /*
   * Le nom donné par l'appelant ne sert QU'À l'extension, et on lui préfère
   * celle de la signature : `saveBuffer` fabrique de toute façon un nom neuf
   * (`AAAA-MM-JJ/<uuid><ext>`), donc rien du nom d'origine n'atteint le seau.
   */
  const { relativeUrl } = await saveBuffer(
    Buffer.from(octets),
    `publicite${reconnu.ext}`,
    reconnu.mime,
    "public",
  );

  const adresse = publicUrl(relativeUrl);
  if (!adresse) {
    // Le seau ouvert n'est pas configuré : le fichier est posé mais rien ne
    // pourra l'afficher. On le dit, plutôt que de rendre un chemin inutile.
    return fail("Le stockage ouvert n'est pas configuré sur ce serveur", 503, "STORAGE_UNAVAILABLE");
  }

  return ok({
    chemin: relativeUrl,
    url: adresse,
    type: reconnu.video ? "video" : "image",
    taille: octets.length,
  });
}
