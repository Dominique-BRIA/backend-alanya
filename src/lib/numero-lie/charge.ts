import { type Descripteur } from "./fichiers";

/**
 * LE CONTENU D'UN MESSAGE CHIFFRÉ — jumeau de `ecrireCharge` / `lireCharge` des
 * applications (web `e2ee-media.ts`). L'identifiant du message est DANS le
 * chiffré : une enveloppe rattachée à un autre message est refusée.
 */
const PREFIXE = "\u0000A2";

export type Genre = "CONTACT" | "LOCATION" | "STICKER";

export interface Charge {
  texte: string;
  media?: Descripteur & { sensible?: boolean };
  genre?: Genre;
  reponseA?: string;
  modifie?: boolean;
}

export function ecrireCharge(id: string, texte: string, media?: Descripteur, genre?: Genre): string {
  return PREFIXE + JSON.stringify({ v: 2, id, texte, ...(media ? { media } : {}), ...(genre ? { genre } : {}) });
}

export function lireCharge(clair: string, messageId: string): Charge {
  if (!clair.startsWith(PREFIXE)) return { texte: clair };
  const c = JSON.parse(clair.slice(PREFIXE.length)) as Record<string, unknown>;
  if (c.v !== 2 || c.id !== messageId) throw new Error("charge rattachée à un autre message que le sien");
  const m = c.media as Record<string, unknown> | undefined;
  if (m !== undefined) {
    const texte = (k: string) => typeof m[k] === "string" && m[k] !== "";
    if (!m || !["id", "cle", "empreinte", "mime"].every(texte) || typeof m.taille !== "number") {
      throw new Error("fichier mal décrit");
    }
  }
  return {
    texte: typeof c.texte === "string" ? c.texte : "",
    ...(m ? { media: m as unknown as Charge["media"] } : {}),
    ...(c.genre === "CONTACT" || c.genre === "LOCATION" || c.genre === "STICKER" ? { genre: c.genre } : {}),
    ...(typeof c.reponseA === "string" && c.reponseA ? { reponseA: c.reponseA } : {}),
    ...(c.modifie === true ? { modifie: true } : {}),
  };
}
