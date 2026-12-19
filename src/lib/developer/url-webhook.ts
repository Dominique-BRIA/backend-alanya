/**
 * Le contrôle des adresses de webhook vit dans `url-webhook.mjs` (19/12/2026),
 * partagé avec le serveur temps réel. Ce fichier garde les imports existants.
 */
export { verifierUrlWebhook } from "./url-webhook.mjs";
export type VerdictUrl = { ok: true; url: URL } | { ok: false; message: string };
