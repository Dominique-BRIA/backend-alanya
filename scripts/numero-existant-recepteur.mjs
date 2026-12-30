/**
 * POUR LES BANCS SEULEMENT — à précharger, jamais en service :
 *   NODE_OPTIONS="--import ./scripts/numero-existant-recepteur.mjs"
 *
 * Un webhook doit être une adresse https publique : un banc local ne peut pas
 * en recevoir. Ici, le seul nom `banc-webhook.test` (domaine réservé aux
 * essais, il n'existe pas sur Internet) est ramené sur 127.0.0.1:3099. Le
 * contrôle des adresses reste entier pour tous les autres noms.
 */
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";

const NOM = "banc-webhook.test";
const lookup = dns.lookup;
dns.lookup = async (nom, options) =>
  nom === NOM ? (options?.all ? [{ address: "1.1.1.1", family: 4 }] : { address: "1.1.1.1", family: 4 }) : lookup(nom, options);
syncBuiltinESMExports();

const envoyer = globalThis.fetch;
globalThis.fetch = (url, options) => {
  const u = new URL(typeof url === "string" || url instanceof URL ? url : url.url);
  return u.hostname === NOM ? envoyer(`http://127.0.0.1:3099${u.pathname}`, options) : envoyer(url, options);
};
