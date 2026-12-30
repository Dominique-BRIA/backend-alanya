import { randomInt } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { sceller, scellementPret } from "@/lib/developer/scelle.mjs";
import { avecAppareil, contexteNoyau, CoffreServeur, nouveauNoyau, nouvellesPrekeys } from "./coffre";

/**
 * LA VIE DE L'APPAREIL SERVEUR (30/12/2026).
 *
 * Il existe tant qu'une enseigne liée est VALIDÉE, et disparaît avec elle. Son
 * identité est publiée comme celle de n'importe quel appareil : les
 * correspondants relisent la liste à chaque envoi et chiffrent donc aussi pour
 * lui, sans rien changer aux applications. La retirer suffit à ce qu'ils
 * cessent aussitôt.
 */

const SIGNEE_MAX_MS = 7 * 86_400_000;
const SEUIL_REAPPRO = 15;

/** Les comptes qui DOIVENT avoir un appareil serveur : enseigne liée, validée, compte en règle. */
const LIEES = `
  SELECT d."user_id" FROM "developer_accounts" d JOIN "users" u ON u."alanyaID" = d."user_id"
   WHERE d."user_id" = d."proprietaire_id" AND d."statut" = 'active' AND u."exclus" = 0 AND u."isDelete" = false`;

async function creerAppareil(userId: string): Promise<void> {
  const noyau = await nouveauNoyau();
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('appareil-serveur'), hashtext(${userId}))`;
      const existant = await tx.appareilServeur.findUnique({ where: { userId }, select: { deviceId: true } });
      if (existant) {
        const publiee = await tx.e2eeIdentite.findUnique({
          where: { userId_deviceId: { userId, deviceId: existant.deviceId } },
          select: { id: true },
        });
        if (publiee) return;
        // Son identité a été retirée ailleurs : on repart d'un appareil neuf.
        await tx.appareilServeur.delete({ where: { userId } });
      }
      const deviceId = randomInt(1, 2_000_000_000);
      const coffre = new CoffreServeur(tx, userId, noyau);
      const { signee, lot } = await nouvellesPrekeys(coffre, true);
      await tx.appareilServeur.create({
        data: { userId, deviceId, noyau: new Uint8Array(sceller(JSON.stringify(noyau), contexteNoyau(userId))) },
      });
      await tx.e2eeIdentite.create({
        data: {
          userId,
          deviceId,
          registrationId: noyau.registrationId,
          cleIdentite: noyau.identite.pub,
          derniereReleve: new Date(),
          prekeysSignees: { create: signee },
          prekeysUniques: { create: lot },
        },
      });
    },
    { maxWait: 15_000, timeout: 30_000 },
  );
}

/** Retire l'appareil : plus personne ne chiffre pour lui, et ses clés disparaissent. */
export async function retirerAppareil(userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const [a] = await tx.$queryRaw<{ deviceId: number }[]>`
      SELECT "device_id" AS "deviceId" FROM "appareil_serveur" WHERE "user_id" = ${userId}::uuid FOR UPDATE`;
    if (!a) return;
    await tx.e2eeIdentite.deleteMany({ where: { userId, deviceId: a.deviceId } });
    await tx.e2eeEnveloppe.deleteMany({ where: { destinataireId: userId, destinataireDevice: a.deviceId } });
    await tx.mediaServeur.deleteMany({ where: { userId, televerse: false } });
    await tx.appareilServeur.delete({ where: { userId } });
  });
}

/**
 * Met l'appareil d'un compte en accord avec son enseigne. Appelé après une
 * décision, à l'envoi, et par la boucle de fond : la plateforme partenaires
 * valide dans la même base sans nous prévenir.
 */
export async function accorderAppareil(userId: string): Promise<boolean> {
  if (!scellementPret()) return false;
  const [due] = await prisma.$queryRawUnsafe<unknown[]>(`${LIEES} AND d."user_id" = $1::uuid`, userId);
  if (!due) {
    await retirerAppareil(userId);
    return false;
  }
  await creerAppareil(userId);
  return true;
}

/** Le tour de fond : crée, retire, et garde les appareils vivants et approvisionnés. */
export async function entretenirAppareils(): Promise<void> {
  if (!scellementPret()) return;
  const aAccorder = await prisma.$queryRawUnsafe<{ id: string }[]>(`
    SELECT x.id::text AS id FROM (
      (${LIEES} EXCEPT SELECT a."user_id" FROM "appareil_serveur" a
          JOIN "e2ee_identites" i ON i."alanyaID" = a."user_id" AND i."device_id" = a."device_id")
      UNION
      (SELECT a."user_id" FROM "appareil_serveur" a EXCEPT ${LIEES})
    ) AS x(id)`);
  for (const { id } of aAccorder) {
    await accorderAppareil(id).catch((e) => console.error("[numéro lié] accord", id, e));
  }

  // Un appareil silencieux 30 jours n'est plus servi : celui-ci est toujours là.
  await prisma.$executeRaw`
    UPDATE "e2ee_identites" i SET "derniere_releve" = now() FROM "appareil_serveur" a
     WHERE i."alanyaID" = a."user_id" AND i."device_id" = a."device_id"
       AND (i."derniere_releve" IS NULL OR i."derniere_releve" < now() - interval '1 day')`;

  const aReapprovisionner = await prisma.$queryRaw<{ id: string }[]>`
    SELECT a."user_id"::text AS id FROM "appareil_serveur" a
      JOIN "e2ee_identites" i ON i."alanyaID" = a."user_id" AND i."device_id" = a."device_id"
     WHERE (SELECT count(*) FROM "e2ee_prekeys_uniques" p WHERE p."identite_id" = i."id" AND p."consomme_le" IS NULL) < ${SEUIL_REAPPRO}
        OR NOT EXISTS (SELECT 1 FROM "e2ee_prekeys_signees" s
                        WHERE s."identite_id" = i."id" AND s."create_at" > now() - make_interval(secs => ${SIGNEE_MAX_MS / 1000}))`;
  for (const { id } of aReapprovisionner) {
    await avecAppareil(id, async (coffre, tx, deviceId) => {
      const identite = await tx.e2eeIdentite.findUnique({
        where: { userId_deviceId: { userId: id, deviceId } },
        select: { id: true, _count: { select: { prekeysUniques: { where: { consommeLe: null } } } } },
      });
      if (!identite) return;
      const { signee, lot } = await nouvellesPrekeys(coffre, identite._count.prekeysUniques < SEUIL_REAPPRO);
      await tx.e2eePrekeySignee.create({ data: { ...signee, identiteId: identite.id } });
      await tx.e2eePrekeyUnique.createMany({ data: lot.map((p) => ({ ...p, identiteId: identite.id })) });
    }).catch((e) => console.error("[numéro lié] pré-clés", id, e));
  }
}
