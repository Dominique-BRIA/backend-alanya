import { type NextRequest } from "next/server";
import { refusEnvoiEnseigne } from "@/lib/developer/etat-enseigne";
import { ok, fail } from "@/lib/http";
import type { CleAuthentifiee } from "@/lib/developer/authentifier";
import { CODE, PRODUIT, STATUT_TROP_DE_REQUETES } from "@/lib/developer/api-contract";
import { emettreCode } from "@/lib/verification/service";

export const CHEMIN = "/api/v1/verifications";

/**
 * POST /api/v1/verifications — émet un code de vérification et le livre.
 *
 * Corps : `{ finalite, destination, canal?, langue? }`
 *   `finalite`    AUTH_2FA | CREATION_AGENT | VALIDATION_CONTACT
 *   `destination` adresse courriel ou numéro, selon le canal
 *   `canal`       EMAIL | ALANYA — par défaut EMAIL pour AUTH_2FA
 *   `langue`      fr | en | es | de | pt | ru | zh | sv | no — langue du
 *                 courriel. Absente : `Accept-Language`, sinon le français.
 *
 * 🔴 LA RÉPONSE NE CONTIENT JAMAIS LE CODE. C'est nous qui livrons ; un canal
 * « délégué » rendant le code à l'appelant a été envisagé puis écarté, parce
 * qu'il suffisait que son relais journalise les réponses pour publier tous les
 * codes.
 *
 * ⚠️ LE SEUL GARDE-FOU EST LE PLAFOND, et il n'a rien d'optionnel. Il n'y a plus
 * de facturation (21/08/2026) : rien ne rend une rafale de codes coûteuse pour
 * l'appelant, donc rien ne l'en dissuade par accident. Ce qui protège la
 * personne qui reçoit les codes, ce sont les plafonds de `politique.mjs` — par
 * destination et par heure, par IP et par heure — tous deux contrôlés AVANT le
 * tirage du code, plus le plafond par clé de `routeV1`.
 */
/** Les finalités et canaux, en anglais à l'extérieur, comme le reste. */
const FINALITE: Record<string, string> = {
  auth_2fa: "AUTH_2FA",
  agent_creation: "CREATION_AGENT",
  contact_validation: "VALIDATION_CONTACT",
};
const CANAL: Record<string, string> = { email: "EMAIL", alanya: "ALANYA" };


export const PLAFOND_PAR_MINUTE = 20;

/** Le traitement de la route, partagé avec le testeur de la console (`/api/developer/essai`). */
export async function emettre(req: NextRequest, cle: CleAuthentifiee): Promise<Response> {
  const body = await req.json().catch(() => ({}));
  const purpose = body.purpose?.toString().trim().toLowerCase();
  const finalite = purpose ? FINALITE[purpose] : undefined;
  const destination = body.to?.toString().trim();
  const channel = body.channel?.toString().trim().toLowerCase() || null;
  const canal = channel ? (CANAL[channel] ?? "?") : null;
  /*
   * La langue du courriel : le champ `langue` quand la plateforme le donne —
   * elle connaît la langue de SON utilisateur —, sinon l'en-tête
   * `Accept-Language` de la requête, sinon le français.
   */
  const langue = body.language?.toString().trim() || req.headers.get("accept-language");

  if (!finalite || !destination) {
    return fail(
      'Fields "purpose" (auth_2fa, agent_creation or contact_validation) and "to" are required.',
      400,
      CODE.REQUETE_INVALIDE,
    );
  }

  // L'état de l'enseigne (19/12/2026) : en attente, un code ne part que vers
  // son propriétaire (numéro, mobile ou adresse) ; refusée ou suspendue, nulle part.
  const refusEtat = await refusEnvoiEnseigne(cle.developerId, { destination });
  if (refusEtat) return refusEtat;

  /*
   * L'IP est seulement ENREGISTRÉE, pour les journaux. Elle ne sert plus de
   * plafond (07/11/2026) : en serveur à serveur, c'est celle du serveur de
   * l'enseigne, la même pour tous ses utilisateurs, et `x-forwarded-for` est
   * écrit par l'appelant lui-même. Les plafonds sont par enseigne et par
   * destination (`emettreCode`).
   */
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    null;

  const r = await emettreCode({
    developerId: cle.developerId,
    finalite,
    destination,
    canal,
    ip,
    langue,
  });

  if (!r.ok) {
    if (r.motif === "TROP_DE_DEMANDES") {
      return fail(
        "Too many codes requested for this recipient. Try again later.",
        STATUT_TROP_DE_REQUETES,
        CODE.TROP_DE_REQUETES,
      );
    }
    if (r.motif === "NON_REMIS") {
      // ⚠️ 502 et non 200. C'est LE défaut corrigé : l'ancienne route
      // répondait « envoyé avec succès » quand rien ne partait, et l'appelant
      // n'avait aucun moyen de le savoir.
      return fail(
        "The code could not be delivered to this recipient.",
        502,
        CODE.VERIFICATION_NON_REMISE,
      );
    }
    return fail(
      "Invalid purpose, channel or account.",
      400,
      CODE.REQUETE_INVALIDE,
    );
  }

  return ok({
    messaging_product: PRODUIT,
    id: r.id,
    purpose,
    channel: r.canal.toLowerCase(),
    to: destination,
    expiration_timestamp: String(Math.floor(r.expireA.getTime() / 1000)),
    delivery_status: "delivered",
  });
}
