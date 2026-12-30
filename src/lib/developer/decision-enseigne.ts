import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/http";
import { creerMessage } from "@/modules/messaging/envoi";
import { findOrCreateDirectConversation } from "@/modules/messaging/access";
import { livrerMessagesOfficiels } from "@/lib/salle-temps-reel";
import { trouverCompteOfficiel } from "@/lib/gestion/compte-officiel";
import { accorderAppareil } from "@/lib/numero-lie/appareil";
import { DECISIONS, type Decision } from "./etat-enseigne";

/**
 * LES DÉCISIONS SUR UNE ENSEIGNE ET LEUR ANNONCE (19/12/2026).
 *
 * Deux endroits décident : la console Alanya (ce fichier) et le superroot de
 * la plateforme partenaires, qui écrit directement dans la même table
 * (guide docs/2026-12-19-enseignes-validation-partenaires.md). Pour que le
 * propriétaire soit prévenu dans les deux cas, l'annonce ne dépend PAS de
 * celui qui décide : toute décision laisse `notifie_le` à NUL, et
 * `annoncerDecisionsEnseignes()` — appelée toutes les 30 secondes par
 * `instrumentation.ts`, et juste après une décision de la console — envoie le
 * message du compte officiel puis pose `notifie_le`.
 *
 * Six instances de l'API font tourner la boucle : chaque annonce est
 * RÉSERVÉE par une mise à jour conditionnelle (`notifie_le IS NULL`) avant
 * l'envoi. Une seule instance gagne ; les autres passent.
 */

export type ResultatDecision = { id: string; statut: string };

/** Applique une décision. 409 si l'enseigne n'est pas dans un état qui la permet. */
export async function deciderEnseigne(
  id: string,
  decision: Decision,
  motifBrut: unknown,
  auteur: { par: string; depuis: "console" | "partenaires" },
): Promise<ResultatDecision> {
  const regle = DECISIONS[decision];
  const motif = typeof motifBrut === "string" && motifBrut.trim() ? motifBrut.trim().slice(0, 500) : null;
  if (regle.motifRequis && !motif) {
    throw new HttpError(400, "Le motif est requis : il sera montré au propriétaire.", "MOTIF_REQUIS");
  }

  const existe = await prisma.developerAccount.findUnique({ where: { id }, select: { statut: true } });
  if (!existe) throw new HttpError(404, "Enseigne introuvable.", "ENSEIGNE_INTROUVABLE");

  // La condition sur l'état est DANS la mise à jour : deux décisions croisées
  // (console et partenaires en même temps) ne peuvent pas s'écraser.
  const n = await prisma.developerAccount.updateMany({
    where: { id, statut: { in: [...regle.de] } },
    data: {
      statut: regle.vers,
      motif: regle.motifRequis ? motif : null,
      decideLe: new Date(),
      decidePar: auteur.par.slice(0, 120),
      decideDepuis: auteur.depuis,
      notifieLe: null,
    },
  });
  if (n.count === 0) {
    throw new HttpError(409, `Cette décision n'est pas possible : l'enseigne est « ${existe.statut} ».`, "ETAT_INCOMPATIBLE");
  }
  // Un numéro lié : son appareil serveur naît et disparaît avec la validation.
  // La boucle de fond le refait si ceci échoue.
  const e = await prisma.developerAccount.findUnique({ where: { id }, select: { userId: true, proprietaireId: true } });
  if (e && e.userId === e.proprietaireId) {
    await accorderAppareil(e.userId).catch((err) => console.error("[numéro lié] accord", id, err));
  }
  return { id, statut: regle.vers };
}

/** Le texte du compte officiel, dans la langue du propriétaire (français par défaut). */
function texteAnnonce(statut: string, nom: string, numero: string, motif: string | null, langue: string | null): string | null {
  const en = (langue ?? "").toLowerCase().startsWith("en");
  // `content` fait 500 caractères au plus : le motif est écourté dans l'annonce.
  const m = motif ? (motif.length > 250 ? `${motif.slice(0, 249)}…` : motif) : en ? "not specified" : "non précisé";
  switch (statut) {
    case "active":
      return en
        ? `Your business "${nom}" (number ${numero}) is approved. It can now send messages to every Alanya user, from your application or your platform.`
        : `Votre enseigne « ${nom} » (numéro ${numero}) est validée. Elle peut maintenant écrire à tous les utilisateurs d'Alanya, depuis votre application ou votre plateforme.`;
    case "refusee":
      return en
        ? `Your business "${nom}" was not approved. Reason: ${m}. You can correct it and request approval again from the developer space.`
        : `Votre enseigne « ${nom} » n'a pas été validée. Motif : ${m}. Vous pouvez la corriger puis redemander la validation depuis l'espace développeur.`;
    case "suspendue":
      return en
        ? `Your business "${nom}" (number ${numero}) is suspended. Reason: ${m}. It can no longer send messages. Contact the Alanya team for more information.`
        : `Votre enseigne « ${nom} » (numéro ${numero}) est suspendue. Motif : ${m}. Elle ne peut plus envoyer de messages. Contactez l'équipe Alanya pour en savoir plus.`;
    default:
      return null;
  }
}

/**
 * Envoie les annonces en attente. Rend le nombre d'annonces envoyées.
 *
 * Une décision revenue à « en attente » (redemande du propriétaire) n'a rien à
 * annoncer. Sans compte officiel, l'annonce est marquée faite (l'état reste
 * lisible dans l'espace développeur) ; une erreur d'envoi la remet en file.
 */
export async function annoncerDecisionsEnseignes(max = 20): Promise<number> {
  const aAnnoncer = await prisma.developerAccount.findMany({
    where: { notifieLe: null, decideLe: { not: null } },
    orderBy: { decideLe: "asc" },
    take: max,
    select: {
      id: true,
      nom: true,
      statut: true,
      motif: true,
      proprietaireId: true,
      proprietaire: { select: { langue: true } },
      user: { select: { publicNumber: true } },
    },
  });
  if (aAnnoncer.length === 0) return 0;

  const officiel = await trouverCompteOfficiel();
  let envoyees = 0;
  for (const e of aAnnoncer) {
    const reserve = await prisma.developerAccount.updateMany({
      where: { id: e.id, notifieLe: null },
      data: { notifieLe: new Date() },
    });
    if (reserve.count === 0) continue; // une autre instance s'en charge

    const texte = texteAnnonce(e.statut, e.nom ?? "", e.user.publicNumber, e.motif, e.proprietaire.langue);
    if (!texte || !officiel || officiel.id === e.proprietaireId) continue;

    try {
      const conv = await findOrCreateDirectConversation(officiel.id, e.proprietaireId);
      const r = await creerMessage({ convId: conv.id, expediteurId: officiel.id, type: "TEXT", content: texte });
      if (r.ok) {
        await livrerMessagesOfficiels([r.message.id]);
        envoyees++;
      }
    } catch (err) {
      console.error(`[enseignes] annonce ${e.id} :`, err);
      await prisma.developerAccount
        .updateMany({ where: { id: e.id }, data: { notifieLe: null } })
        .catch(() => {});
    }
  }
  return envoyees;
}
