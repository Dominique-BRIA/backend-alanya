import { NextRequest } from "next/server";
import { fail, handleError, ok } from "@/lib/http";
import { withAuth } from "@/lib/auth-context";
import { rateLimit } from "@/lib/rate-limit";
import { routeConsole } from "@/lib/developer/authentifier";
import { enseigneDuProprietaire } from "@/lib/developer/enseignes";
import * as messages from "@/lib/developer/v1/messages";
import * as media from "@/lib/developer/v1/media";
import * as verifications from "@/lib/developer/v1/verifications";
import * as verificationCheck from "@/lib/developer/v1/verification-check";

/**
 * POST /api/developer/essai — LE TESTEUR DE LA CONSOLE (19/12/2026, demande
 * du user : « comme Meta »). La console envoie une requête de l'API au nom
 * d'une de SES enseignes, sans clé, et voit la réponse exacte.
 *
 *  - JSON : `{ enseigneId, route, corps }`, `route` parmi `messages`,
 *    `verifications`, `verifications/check` ;
 *  - multipart (envoi de fichier) : champs `enseigneId`, `route` = `media`,
 *    puis les champs de `/api/v1/media` (`file`, `duration_ms`…).
 *
 * La réponse est TOUJOURS 200 et enveloppe celle de l'API :
 * `{ statut, corps, dureeMs }`. Une erreur de l'API (422, 404…) se lit donc
 * dans `statut`, et ne se confond pas avec une panne de la console.
 *
 * 🔴 C'EST LE MÊME CODE QUE L'API : les traitements vivent dans
 * `src/lib/developer/v1/`, appelés ici et par les routes `/api/v1/*`. Ce qui
 * marche dans le testeur marche par l'API.
 */
const TRAITEMENTS = {
  messages: { chemin: messages.CHEMIN, plafond: messages.PLAFOND_PAR_MINUTE, traiter: messages.envoyer },
  media: { chemin: media.CHEMIN, plafond: media.PLAFOND_PAR_MINUTE, traiter: media.televerser },
  verifications: { chemin: verifications.CHEMIN, plafond: verifications.PLAFOND_PAR_MINUTE, traiter: verifications.emettre },
  "verifications/check": {
    chemin: verificationCheck.CHEMIN,
    plafond: verificationCheck.PLAFOND_PAR_MINUTE,
    traiter: verificationCheck.verifier,
  },
} as const;

type NomRoute = keyof typeof TRAITEMENTS;

export const POST = withAuth(async (req: NextRequest, userId: string) => {
  try {
    const rl = await rateLimit(`dev-essai:${userId}`, 60, 60_000);
    if (!rl.allowed) return fail("Trop d'essais, attendez une minute.", 429, "RATE_LIMITED");

    let enseigneId: string | null;
    let nom: string | null;
    let requete: NextRequest;
    const url = new URL("/api/v1/essai", req.url);
    const multipart = (req.headers.get("content-type") ?? "").startsWith("multipart/form-data");

    if (multipart) {
      const form = await req.formData();
      enseigneId = String(form.get("enseigneId") ?? "") || null;
      nom = String(form.get("route") ?? "") || null;
      form.delete("enseigneId");
      form.delete("route");
      requete = new NextRequest(url, { method: "POST", body: form });
    } else {
      const brut = (await req.json().catch(() => null)) as
        | { enseigneId?: string; route?: string; corps?: unknown }
        | null;
      enseigneId = brut?.enseigneId ?? null;
      nom = brut?.route ?? null;
      // Le corps tel que la personne l'a écrit : un texte qui n'est pas du JSON
      // est transmis tel quel, pour que l'API dise elle-même ce qui ne va pas.
      const corps = typeof brut?.corps === "string" ? brut.corps : JSON.stringify(brut?.corps ?? {});
      requete = new NextRequest(url, {
        method: "POST",
        headers: { "content-type": "application/json", "accept-language": req.headers.get("accept-language") ?? "" },
        body: corps,
      });
    }

    if (!nom || !(nom in TRAITEMENTS)) {
      return fail("Route inconnue.", 400, "ROUTE_INCONNUE");
    }
    const t = TRAITEMENTS[nom as NomRoute];
    const enseigne = await enseigneDuProprietaire(userId, enseigneId);

    const debut = Date.now();
    const reponse = await routeConsole(enseigne, { chemin: t.chemin, plafondParMinute: t.plafond }, (cle) =>
      t.traiter(requete, cle),
    );
    const texte = await reponse.text();
    let corps: unknown = texte;
    try {
      corps = texte ? JSON.parse(texte) : null;
    } catch {
      // Laisse le texte brut.
    }
    return ok({ statut: reponse.status, corps, dureeMs: Date.now() - debut });
  } catch (err) {
    return handleError(err);
  }
});
