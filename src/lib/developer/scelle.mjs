import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * SCELLER CE QUI NE DOIT PAS SE LIRE DANS LA BASE (30/12/2026).
 *
 * Quand une enseigne est liée à un numéro existant, le serveur détient les clés
 * d'un appareil et, le temps d'une livraison, le texte de messages chiffrés.
 * Une copie de la base ne doit pas suffire à les lire : la clé maîtresse vit
 * dans l'environnement du serveur (`CLE_APPAREIL_SERVEUR`, 64 caractères
 * hexadécimaux), jamais dans la base ni dans ses sauvegardes.
 *
 * AES-256-GCM. Le CONTEXTE (à qui, à quoi appartient ce scellé) est
 * authentifié : un scellé recopié d'une ligne à une autre ne s'ouvre pas.
 *
 * 🔴 PERDRE CETTE CLÉ, C'EST PERDRE CES SCELLÉS. Rien d'irréparable : les
 * appareils serveur sont recréés, les livraisons en attente sont perdues.
 */
const VERSION = 1;

/** @returns {Buffer | null} */
function maitresse() {
  const brut = (process.env.CLE_APPAREIL_SERVEUR ?? "").trim();
  return /^[0-9a-f]{64}$/i.test(brut) ? Buffer.from(brut, "hex") : null;
}

/** Peut-on lier un numéro existant sur ce serveur ? */
export const scellementPret = () => maitresse() !== null;

/**
 * @param {string} clair
 * @param {string} contexte
 * @returns {Buffer}
 */
export function sceller(clair, contexte) {
  const cle = maitresse();
  if (!cle) throw new Error("CLE_APPAREIL_SERVEUR absente ou mal formée");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", cle, iv);
  c.setAAD(Buffer.from(contexte, "utf8"));
  const corps = Buffer.concat([c.update(clair, "utf8"), c.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, c.getAuthTag(), corps]);
}

/**
 * @param {Uint8Array} scelle
 * @param {string} contexte
 * @returns {string}
 */
export function desceller(scelle, contexte) {
  const cle = maitresse();
  if (!cle) throw new Error("CLE_APPAREIL_SERVEUR absente ou mal formée");
  const o = Buffer.from(scelle);
  if (o[0] !== VERSION) throw new Error("scellé d'une version inconnue");
  const d = createDecipheriv("aes-256-gcm", cle, o.subarray(1, 13));
  d.setAAD(Buffer.from(contexte, "utf8"));
  d.setAuthTag(o.subarray(13, 29));
  return Buffer.concat([d.update(o.subarray(29)), d.final()]).toString("utf8");
}
