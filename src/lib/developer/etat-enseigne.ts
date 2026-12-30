import { prisma } from "@/lib/prisma";
import { fail } from "@/lib/http";
import { CODE } from "./api-contract";

/**
 * L'ÉTAT D'UNE ENSEIGNE (19/12/2026, décision du user).
 *
 * Une enseigne créée depuis l'espace développeur reste EN ATTENTE. Elle est
 * validée par la console Alanya ou par le superroot de la plateforme
 * partenaires (qui écrit dans la même base, voir le guide
 * docs/2026-12-19-enseignes-validation-partenaires.md).
 *
 *   en_attente  essais seulement : elle n'écrit qu'au numéro (ou à l'adresse)
 *               de son propriétaire, comme le numéro de test de Meta ;
 *   active      elle écrit à tout le monde ;
 *   refusee     aucun envoi ; le propriétaire peut corriger et redemander ;
 *   suspendue   aucun envoi, jusqu'à la réactivation par l'équipe.
 *
 * Seuls les ENVOIS sont bloqués (messages, codes de vérification). Clés,
 * webhook et téléversement de fichiers restent permis : on prépare son
 * intégration pendant l'attente.
 */
export const STATUTS_ENSEIGNE = ["en_attente", "active", "refusee", "suspendue"] as const;
export type StatutEnseigne = (typeof STATUTS_ENSEIGNE)[number];

export function estStatutEnseigne(v: unknown): v is StatutEnseigne {
  return typeof v === "string" && (STATUTS_ENSEIGNE as readonly string[]).includes(v);
}

/** Ce que la console ou le partenaire peut décider, et l'état qui en résulte. */
export const DECISIONS = {
  valider: { de: ["en_attente", "refusee"], vers: "active", motifRequis: false },
  refuser: { de: ["en_attente"], vers: "refusee", motifRequis: true },
  suspendre: { de: ["active"], vers: "suspendue", motifRequis: true },
  reactiver: { de: ["suspendue"], vers: "active", motifRequis: false },
} as const satisfies Record<string, { de: readonly StatutEnseigne[]; vers: StatutEnseigne; motifRequis: boolean }>;
export type Decision = keyof typeof DECISIONS;

export function estDecision(v: unknown): v is Decision {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(DECISIONS, v);
}

/** Ce qu'il faut savoir d'une enseigne pour décider si un envoi passe. */
async function lireEtat(developerId: string) {
  return prisma.developerAccount.findUnique({
    where: { id: developerId },
    select: {
      statut: true,
      motif: true,
      userId: true,
      proprietaireId: true,
      proprietaire: { select: { publicNumber: true, mobile: true, email: true } },
    },
  });
}

/**
 * Le refus d'un envoi, ou `null` s'il passe.
 *
 * `cible` : le compte destinataire (`userId`) quand on le connaît, sinon la
 * destination brute (numéro ou adresse) — c'est le cas des codes de
 * vérification, qui peuvent partir par courriel.
 *
 * Messages en anglais, comme le reste de l'API (format de Meta).
 */
export async function refusEnvoiEnseigne(
  developerId: string,
  cible: { userId: string } | { destination: string },
): Promise<Response | null> {
  const e = await lireEtat(developerId);
  if (!e) return fail("Unknown business.", 401, CODE.CLE_INVALIDE);

  switch (e.statut) {
    case "active":
      return null;
    case "en_attente": {
      const versSoi =
        "userId" in cible
          ? cible.userId === e.proprietaireId
          : [e.proprietaire.publicNumber, e.proprietaire.mobile, e.proprietaire.email]
              .filter((x): x is string => !!x)
              .some((x) => x.toLowerCase() === cible.destination.trim().toLowerCase());
      if (versSoi) return null;
      if (e.userId === e.proprietaireId) {
        return fail(
          "This number is awaiting approval. It cannot send through the API until it is approved.",
          403,
          CODE.ENSEIGNE_EN_ATTENTE,
        );
      }
      return fail(
        "This business is awaiting approval. Until it is approved, it can only send to its owner's own number.",
        403,
        CODE.ENSEIGNE_EN_ATTENTE,
      );
    }
    case "refusee":
      return fail(
        `This business was not approved${e.motif ? `: ${e.motif}` : "."} It cannot send messages.`,
        403,
        CODE.ENSEIGNE_REFUSEE,
      );
    case "suspendue":
    default:
      return fail(
        `This business is suspended${e.motif ? `: ${e.motif}` : "."} It cannot send messages.`,
        403,
        CODE.ENSEIGNE_SUSPENDUE,
      );
  }
}
