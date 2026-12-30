import { createHmac } from "node:crypto";
import { desceller, sceller, scellementPret } from "./scelle.mjs";
import { verifierUrlWebhook } from "./url-webhook.mjs";

/**
 * LA FILE DES MESSAGES ENVOYÉS AUX WEBHOOKS (30/12/2026).
 *
 * Avant, un message reçu par une enseigne partait UNE fois : un serveur en
 * panne à cet instant ne le recevait jamais. Désormais il est d'abord écrit
 * ici, puis envoyé ; sans réponse 2xx, il est réessayé (10 s, 1 min, 5 min,
 * 30 min, 2 h, puis toutes les 6 h) TOUJOURS AVEC LE MÊME IDENTIFIANT, donné
 * dans `X-Alanya-Delivery` : le récepteur reconnaît un doublon.
 *
 * Passé la durée réglée dans la console (7 jours par défaut), il est effacé.
 * D'ici là, le logiciel peut aussi le demander
 * (`GET /api/v1/messages/undelivered`) — SEULEMENT ce qu'il n'a pas reçu :
 * ce n'est pas un historique.
 *
 * Le corps est scellé (`scelle.mjs`) et effacé dès qu'il est reçu.
 *
 * En `.mjs` : le serveur temps réel s'en sert aussi.
 */
export const ENTETE_SIGNATURE = "X-Alanya-Signature";
export const ENTETE_LIVRAISON = "X-Alanya-Delivery";
const DELAI_ENVOI_MS = 5_000;
/** Pendant un envoi, la ligne est réservée : une autre instance ne la prend pas. */
const RESERVATION_S = 60;
const ATTENTES_S = [10, 60, 300, 1800, 7200];
const ATTENTE_LONGUE_S = 6 * 3600;
export const JOURS_NON_RECUS_PAR_DEFAUT = 7;
export const JOURS_NON_RECUS_MAX = 30;

/** Combien attendre après le `n`-ième essai manqué. */
export const attenteApres = (n) => ATTENTES_S[n - 1] ?? ATTENTE_LONGUE_S;

let jours = null;
async function joursGardes(prisma) {
  if (jours && Date.now() - jours.lu < 60_000) return jours.n;
  const r = await prisma.gestionReglage.findUnique({ where: { cle: "developpeur" } }).catch(() => null);
  const v = r?.valeur?.joursNonRecus;
  const n = Number.isInteger(v) && v >= 1 && v <= JOURS_NON_RECUS_MAX ? v : JOURS_NON_RECUS_PAR_DEFAUT;
  jours = { lu: Date.now(), n };
  return n;
}
/** Le réglage vient de changer. */
export function oublierJoursGardes() {
  jours = null;
}

const contexte = (developerId, messageId) => `livraison:${developerId}:${messageId}`;
/** Sans clé maîtresse, un premier octet nul annonce un corps non scellé. */
function ranger(corps, ctx) {
  return scellementPret() ? sceller(corps, ctx) : Buffer.concat([Buffer.from([0]), Buffer.from(corps, "utf8")]);
}
function lire(octets, ctx) {
  const o = Buffer.from(octets);
  return o[0] === 0 ? o.subarray(1).toString("utf8") : desceller(o, ctx);
}

/**
 * Écrit un envoi dans la file. Rend son identifiant, ou `null` si ce message y
 * est déjà. `tx` peut être une transaction : l'envoi n'existe que si elle aboutit.
 *
 * @param {any} tx
 * @param {{ developerId: string, messageId: string, corps: string, expireLe?: Date | null }} l
 * @returns {Promise<string | null>}
 */
export async function deposerLivraison(tx, { developerId, messageId, corps, expireLe = null }) {
  const fin = new Date(Date.now() + (await joursGardes(tx)) * 86_400_000);
  const limite = expireLe && expireLe < fin ? expireLe : fin;
  const octets = ranger(corps, contexte(developerId, messageId));
  const lignes = await tx.$queryRaw`
    INSERT INTO "webhook_livraison" ("developer_id", "message_id", "corps", "expire_le")
    VALUES (${developerId}::uuid, ${messageId}::uuid, ${octets}, ${limite})
    ON CONFLICT ("developer_id", "message_id") DO NOTHING
    RETURNING "id"::text AS id`;
  return lignes[0]?.id ?? null;
}

export const signer = (corps, secret) => `sha256=${createHmac("sha256", secret).update(corps, "utf8").digest("hex")}`;

/** Un envoi vers l'adresse du logiciel. Rend `null` si reçu, sinon la raison. */
async function poster(webhook, corps, livraisonId) {
  const entetes = { "Content-Type": "application/json", [ENTETE_LIVRAISON]: livraisonId };
  if (webhook.secretKey) entetes[ENTETE_SIGNATURE] = signer(corps, webhook.secretKey);
  // Contrôlée à chaque envoi, et sans suivre les redirections : un nom peut
  // viser notre propre réseau demain.
  const verdict = await verifierUrlWebhook(webhook.url);
  if (!verdict.ok) return "adresse refusée";
  try {
    const r = await fetch(verdict.url, {
      method: "POST",
      headers: entetes,
      body: corps,
      redirect: "manual",
      signal: AbortSignal.timeout(DELAI_ENVOI_MS),
    });
    await r.body?.cancel().catch(() => {});
    return r.ok ? null : `réponse ${r.status}`;
  } catch (e) {
    return e?.name === "TimeoutError" ? "pas de réponse" : "injoignable";
  }
}

/**
 * Tente un envoi. Sans effet s'il n'est pas dû, déjà reçu, ou pris ailleurs.
 *
 * @param {any} prisma
 * @param {string} id
 * @returns {Promise<boolean>} reçu ?
 */
export async function tenterLivraison(prisma, id) {
  const [l] = await prisma.$queryRaw`
    UPDATE "webhook_livraison"
       SET "prochain_essai" = now() + make_interval(secs => ${RESERVATION_S}), "essais" = "essais" + 1
     WHERE "id" = ${id}::uuid AND "recu_le" IS NULL AND "corps" IS NOT NULL
       AND "prochain_essai" <= now() AND "expire_le" > now()
    RETURNING "developer_id"::text AS "developerId", "message_id"::text AS "messageId", "corps", "essais"`;
  if (!l) return false;

  // Supprimé pour tout le monde entre-temps : il ne sort plus d'Alanya.
  const message = await prisma.message.findUnique({ where: { id: l.messageId }, select: { deletedAt: true } });
  if (!message || message.deletedAt) {
    await prisma.$executeRaw`DELETE FROM "webhook_livraison" WHERE "id" = ${id}::uuid`;
    return false;
  }
  const webhook = await prisma.developerWebhook.findFirst({ where: { developerId: l.developerId, isActive: true } });
  let echec = "aucun webhook actif";
  if (webhook?.url) {
    try {
      echec = await poster(webhook, lire(l.corps, contexte(l.developerId, l.messageId)), id);
    } catch (e) {
      console.error("[webhook] livraison", id, e?.message ?? e);
      echec = "illisible";
    }
  }
  if (echec === null) {
    await confirmerLivraisons(prisma, l.developerId, [id]);
    return true;
  }
  await prisma.$executeRaw`
    UPDATE "webhook_livraison"
       SET "prochain_essai" = now() + make_interval(secs => ${attenteApres(l.essais)}), "dernier_echec" = ${echec}
     WHERE "id" = ${id}::uuid AND "recu_le" IS NULL`;
  return false;
}

/** Marque reçus, et efface leur contenu. Rend combien l'ont été. */
export async function confirmerLivraisons(prisma, developerId, ids) {
  if (ids.length === 0) return 0;
  const n = await prisma.$executeRaw`
    UPDATE "webhook_livraison" SET "recu_le" = now(), "corps" = NULL, "dernier_echec" = NULL
     WHERE "developer_id" = ${developerId}::uuid AND "recu_le" IS NULL AND "id" = ANY(${ids}::uuid[])`;
  if (n > 0) {
    // Le logiciel répond de nouveau : la prochaine panne sera signalée.
    await prisma.$executeRaw`
      UPDATE "developer_webhooks" w SET "alerte_panne_le" = NULL, "alerte_expiration_le" = NULL
       WHERE w."developer_id" = ${developerId}::uuid
         AND (w."alerte_panne_le" IS NOT NULL OR w."alerte_expiration_le" IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM "webhook_livraison" l
                          WHERE l."developer_id" = w."developer_id" AND l."recu_le" IS NULL AND l."expire_le" > now())`;
  }
  return n;
}

/**
 * Les envois non reçus d'une enseigne, du plus ancien au plus récent.
 *
 * @param {any} prisma
 * @param {string} developerId
 * @param {number} max
 * @returns {Promise<{ id: string, expireLe: Date, corps: unknown }[]>}
 */
export async function livraisonsNonRecues(prisma, developerId, max) {
  const lignes = await prisma.$queryRaw`
    SELECT l."id"::text AS id, l."message_id"::text AS "messageId", l."corps", l."expire_le" AS "expireLe"
      FROM "webhook_livraison" l JOIN "message" m ON m."msgID" = l."message_id" AND m."deletedAt" IS NULL
     WHERE l."developer_id" = ${developerId}::uuid AND l."recu_le" IS NULL AND l."corps" IS NOT NULL AND l."expire_le" > now()
     ORDER BY l."cree_le" ASC LIMIT ${max}`;
  return lignes.map((l) => ({
    id: l.id,
    expireLe: l.expireLe,
    corps: JSON.parse(lire(l.corps, contexte(developerId, l.messageId))),
  }));
}

/** Réessaie ce qui est dû, et efface ce qui a expiré. */
export async function traiterLivraisonsDues(prisma, max = 100) {
  await prisma.$executeRaw`DELETE FROM "webhook_livraison" WHERE "expire_le" <= now()`;
  const dues = await prisma.$queryRaw`
    SELECT "id"::text AS id FROM "webhook_livraison"
     WHERE "recu_le" IS NULL AND "corps" IS NOT NULL AND "prochain_essai" <= now()
     ORDER BY "prochain_essai" ASC LIMIT ${max}`;
  let recus = 0;
  // Dix à la fois : un récepteur muet retient chaque envoi cinq secondes.
  for (let i = 0; i < dues.length; i += 10) {
    const r = await Promise.allSettled(dues.slice(i, i + 10).map((d) => tenterLivraison(prisma, d.id)));
    recus += r.filter((x) => x.status === "fulfilled" && x.value).length;
  }
  return recus;
}
