import { createHash } from "node:crypto";

/**
 * L'EMPREINTE CACHÉE D'UN FICHIER (30/12/2026).
 *
 * Une copie sortie d'un document sensible porte son code dans ses métadonnées,
 * sous le nom « Empreinte numerique » (`signature-document.ts` du site,
 * `signature_document.dart` du mobile). Chaque format l'écrit à sa façon :
 *
 *   PDF          /Empreinte#20numerique <FEFF0033…>  ou  (3f9a…)
 *   JPEG, WebP   Empreinte numerique=3f9a…           (commentaire EXIF)
 *   PNG          Empreinte numerique\0\0\0\0\0 3f9a… (bloc iTXt)
 *   MP4, M4A     Empreinte numerique … data … 3f9a…  (élément libre)
 *   MP3          Empreinte numerique\0 3f9a…         (trame TXXX)
 *   WAV          Empreinte numerique=3f9a…           (bloc ICMT)
 *
 * Le nom du champ est toujours en clair : on le cherche, puis on lit le code
 * juste derrière.
 *
 * ⚠️ LE FICHIER N'EST NI GARDÉ NI CHARGÉ EN ENTIER. Il est lu au fil de l'eau,
 * haché, et oublié : une vidéo de 300 Mo ne coûte que quelques kilo-octets.
 *
 * ⚠️ UN PDF PROTÉGÉ PAR MOT DE PASSE CHIFFRE SES VALEURS, pas ses noms : on voit
 * que le champ existe sans pouvoir le lire. `chiffre` le dit, plutôt que de
 * laisser croire à un fichier sans empreinte.
 */

const MARQUES = ["Empreinte numerique", "Empreinte#20numerique"];
/// Ce qu'il faut garder d'une tranche pour une marque à cheval, et sa valeur.
const RECOUVREMENT = 512;
/// Au plus loin de la marque où la valeur peut commencer.
const PORTEE = 200;

export interface LectureFichier {
  nature: string;
  taille: number;
  sha256: string;
  empreinte: string | null;
  /** Le champ est là, mais sa valeur est chiffrée. */
  chiffre: boolean;
}

export function natureDuFichier(debut: Buffer): string {
  const a = debut.toString("latin1");
  if (a.startsWith("%PDF")) return "PDF";
  if (debut[0] === 0xff && debut[1] === 0xd8) return "Image JPEG";
  if (a.startsWith("\x89PNG")) return "Image PNG";
  if (a.startsWith("RIFF") && a.slice(8, 12) === "WEBP") return "Image WebP";
  if (a.startsWith("RIFF") && a.slice(8, 12) === "WAVE") return "Audio WAV";
  if (a.slice(4, 8) === "ftyp") {
    const marque = a.slice(8, 12);
    if (marque.startsWith("M4A")) return "Audio M4A";
    if (/^(heic|heix|mif1|avif)/.test(marque)) return "Image HEIC";
    return "Vidéo MP4";
  }
  if (a.startsWith("\x1aE\xdf\xa3")) return "Vidéo WebM";
  if (a.startsWith("ID3") || (debut[0] === 0xff && (debut[1]! & 0xe0) === 0xe0)) return "Audio MP3";
  if (a.startsWith("OggS")) return "Audio OGG";
  if (a.startsWith("PK")) return "Document";
  return "Autre fichier";
}

/** Le code qui suit une marque, ou `null`. `apres` : les octets juste derrière elle. */
function codeApres(apres: string): string | null {
  // PDF : une valeur entre « < > » est en hexadécimal, souvent en UTF-16.
  const hex = /^\s*<([0-9A-Fa-f\s]+)>/.exec(apres);
  const texte = hex ? Buffer.from(hex[1]!.replace(/\s/g, ""), "hex").toString("latin1") : apres;
  // L'UTF-16 intercale des octets nuls ; un code brut n'en contient pas.
  const m = /(?<![0-9A-Fa-f])[0-9A-Fa-f]{32}(?![0-9A-Fa-f])/.exec(texte.replace(/\0/g, ""));
  return m ? m[0].toLowerCase() : null;
}

export async function lireEmpreinteDuFichier(
  flux: ReadableStream<Uint8Array>,
  tailleMax: number,
): Promise<LectureFichier | "TROP_LOURD" | "VIDE"> {
  const hache = createHash("sha256");
  const lecteur = flux.getReader();
  let taille = 0;
  let entete = Buffer.alloc(0);
  let reste = Buffer.alloc(0);
  let empreinte: string | null = null;
  let marqueVue = false;
  let pdfChiffre = false;

  const chercher = (bloc: Buffer, fin: boolean) => {
    const texte = bloc.toString("latin1");
    if (/\/Encrypt[\s/<]/.test(texte)) pdfChiffre = true;
    for (const marque of MARQUES) {
      let i = texte.indexOf(marque);
      while (i >= 0 && !empreinte) {
        marqueVue = true;
        const debut = i + marque.length;
        // Valeur peut-être coupée : la tranche suivante la reverra entière.
        if (fin || debut + PORTEE <= texte.length) empreinte = codeApres(texte.slice(debut, debut + PORTEE));
        i = texte.indexOf(marque, debut);
      }
    }
  };

  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    const octets = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    taille += octets.length;
    if (taille > tailleMax) {
      await lecteur.cancel().catch(() => {});
      return "TROP_LOURD";
    }
    hache.update(octets);
    if (entete.length < 16) entete = Buffer.concat([entete, octets.subarray(0, 16 - entete.length)]);
    const bloc = Buffer.concat([reste, octets]);
    if (!empreinte) chercher(bloc, false);
    reste = bloc.subarray(Math.max(0, bloc.length - RECOUVREMENT));
  }
  if (taille === 0) return "VIDE";
  if (!empreinte) chercher(reste, true);

  const nature = natureDuFichier(entete);
  return {
    nature,
    taille,
    sha256: hache.digest("hex"),
    empreinte,
    chiffre: !empreinte && marqueVue && nature === "PDF" && pdfChiffre,
  };
}
