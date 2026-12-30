import { prisma } from "@/lib/prisma";
import { livrerMessagesOfficiels } from "@/lib/salle-temps-reel";
import { trouverCompteOfficiel } from "@/lib/gestion/compte-officiel";
import { findOrCreateDirectConversation } from "@/modules/messaging/access";
import { creerMessage } from "@/modules/messaging/envoi";

/**
 * PRÉVENIR LE PROPRIÉTAIRE QUE SON LOGICIEL NE REÇOIT PLUS RIEN (30/12/2026).
 *
 * Deux fois au plus par panne : après une heure d'échecs, et la veille du jour
 * où le plus ancien message sera perdu. Les deux marques retombent dès que tout
 * est reçu (`confirmerLivraisons`).
 */
interface EnPanne {
  developerId: string;
  proprietaireId: string;
  nom: string | null;
  langue: string | null;
  attente: number;
  expiration: boolean;
}

function texte(p: EnPanne): string {
  const en = (p.langue ?? "").toLowerCase().startsWith("en");
  const nom = p.nom ?? "";
  if (p.expiration) {
    return en
      ? `The software connected to "${nom}" has still not received ${p.attente} message(s). The oldest one will be lost to it within 24 hours. You can still read them in Alanya.`
      : `Le logiciel relié à « ${nom} » n'a toujours pas reçu ${p.attente} message(s). Le plus ancien sera perdu pour lui dans moins de 24 heures. Vous pouvez toujours les lire dans Alanya.`;
  }
  return en
    ? `The software connected to "${nom}" has not been answering for more than an hour. ${p.attente} message(s) are waiting. We keep trying. Check the software or its address in the developer space.`
    : `Le logiciel relié à « ${nom} » ne répond plus depuis plus d'une heure. ${p.attente} message(s) l'attendent. Nous continuons d'essayer. Vérifiez ce logiciel, ou son adresse dans l'espace développeur.`;
}

export async function alerterProprietaires(): Promise<number> {
  const pannes = await prisma.$queryRaw<EnPanne[]>`
    SELECT d."developer_id"::text AS "developerId", d."proprietaire_id"::text AS "proprietaireId",
           d."company_name" AS nom, u."langue" AS langue, count(*)::int AS attente,
           (min(l."expire_le") < now() + interval '1 day' AND min(l."cree_le") < now() - interval '1 hour') AS expiration
      FROM "webhook_livraison" l
      JOIN "developer_accounts" d ON d."developer_id" = l."developer_id"
      JOIN "developer_webhooks" w ON w."developer_id" = d."developer_id" AND w."is_active"
      JOIN "users" u ON u."alanyaID" = d."proprietaire_id"
     WHERE l."recu_le" IS NULL AND l."essais" > 0 AND l."expire_le" > now()
     GROUP BY d."developer_id", d."proprietaire_id", d."company_name", u."langue", w."alerte_panne_le", w."alerte_expiration_le"
    HAVING (w."alerte_panne_le" IS NULL AND min(l."cree_le") < now() - interval '1 hour')
        OR (w."alerte_expiration_le" IS NULL AND min(l."expire_le") < now() + interval '1 day'
            AND min(l."cree_le") < now() - interval '1 hour')`;
  if (pannes.length === 0) return 0;
  const officiel = await trouverCompteOfficiel();
  let envoyees = 0;
  for (const p of pannes) {
    // La marque d'abord : deux instances n'envoient pas deux alertes.
    const { count } = await prisma.developerWebhook.updateMany({
      where: {
        developerId: p.developerId,
        ...(p.expiration ? { alerteExpirationLe: null } : { alertePanneLe: null }),
      },
      data: { alertePanneLe: new Date(), ...(p.expiration ? { alerteExpirationLe: new Date() } : {}) },
    });
    if (count === 0 || !officiel || officiel.id === p.proprietaireId) continue;
    const conv = await findOrCreateDirectConversation(officiel.id, p.proprietaireId);
    const r = await creerMessage({ convId: conv.id, expediteurId: officiel.id, type: "TEXT", content: texte(p) });
    if (r.ok) {
      await livrerMessagesOfficiels([r.message.id]);
      envoyees++;
    }
  }
  return envoyees;
}
