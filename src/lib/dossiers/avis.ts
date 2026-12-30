import { Prisma } from "@prisma/client";
import { z } from "zod";
import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { fail, handleError, ok } from "@/lib/http";
import { CODE, PRODUIT, erreurValidation } from "@/lib/developer/api-contract";
import { TYPES_SENS_UNIQUE, TYPE_COMPTE_ORGANISATION } from "@/lib/compte-officiel.mjs";
import { TYPE_COMPTE_ENSEIGNE } from "@/lib/developer/enseignes";
import { generateUniquePublicNumber } from "@/lib/publicNumber";
import { livrerMessagesOfficiels } from "@/lib/salle-temps-reel";
import { findOrCreateDirectConversation } from "@/modules/messaging/access";
import { creerMessage } from "@/modules/messaging/envoi";
import { texteAvis, type Evenement } from "./textes";

/**
 * POST /api/v1/case-updates — LE SUIVI DE DOSSIER (30/12/2026, A1).
 *
 * L'usager est tenu au courant de son dossier par un canal à SENS UNIQUE : il
 * reçoit, il ne répond pas. Trois avis seulement — pris en charge, transféré,
 * pièce manquante.
 *
 * L'EN-TÊTE EST OBLIGATOIRE : organisation, unité, service. L'appelant donne
 * soit les trois identifiants (`header`), soit le numéro Alanya de l'agent qui
 * traite (`agent`) ; on remonte alors de l'agent au service, à l'unité puis à
 * l'organisation. Le nom de l'agent n'est ni écrit, ni conservé.
 *
 * Les libellés viennent de NOTRE base, jamais de l'appelant : une clé ne peut
 * pas faire parler une organisation sous un autre nom.
 */
const id = z.number().int().positive();
const avisSchema = z
  .object({
    messaging_product: z.literal(PRODUIT).optional(),
    to: z.string().trim().min(1).max(20),
    event: z.enum(["taken_over", "transferred", "document_missing"]),
    header: z.object({ organisation_id: id, unit_id: id, service_id: id }).strict().optional(),
    agent: z.string().trim().min(1).max(20).optional(),
    transfer_to: z.object({ service_id: id }).strict().optional(),
    missing_document: z.string().trim().min(1).max(200).optional(),
    case_reference: z.string().trim().min(1).max(60).optional(),
    client_reference: z.string().trim().min(1).max(100).optional(),
  })
  .strict()
  .refine((d) => (d.header === undefined) !== (d.agent === undefined), {
    message: 'Give either "header" (organisation_id, unit_id, service_id) or "agent", not both',
    path: ["header"],
  })
  .refine((d) => (d.event === "transferred") === (d.transfer_to !== undefined), {
    message: '"transfer_to" is required for a "transferred" event, and only for it',
    path: ["transfer_to"],
  })
  .refine((d) => (d.event === "document_missing") === (d.missing_document !== undefined), {
    message: '"missing_document" is required for a "document_missing" event, and only for it',
    path: ["missing_document"],
  });

const EVENEMENT: Record<z.infer<typeof avisSchema>["event"], Evenement> = {
  taken_over: "pris_en_charge",
  transferred: "transfere",
  document_missing: "piece_manquante",
};

/** Un refus à rendre tel quel. */
class Refus extends Error {
  constructor(message: string, readonly statut: number, readonly code: string) {
    super(message);
  }
}

interface EnTete {
  idCompany: number;
  organisation: string;
  unite: string;
  idService: number;
  service: string;
}

/** L'en-tête donné par identifiants : les trois doivent aller ensemble. */
async function enTeteParIds(h: { organisation_id: number; unit_id: number; service_id: number }): Promise<EnTete> {
  const [org, unite, service] = await Promise.all([
    prisma.company.findFirst({ where: { idCompany: h.organisation_id, isDelete: false }, select: { libelle: true } }),
    prisma.agence.findFirst({
      where: { idAgence: h.unit_id, idCompany: h.organisation_id, isDelete: false },
      select: { libelle: true },
    }),
    prisma.service.findFirst({
      where: { idService: h.service_id, idCompany: h.organisation_id, isDelete: false },
      select: { libelle: true },
    }),
  ]);
  if (!org) throw new Refus("Unknown organisation.", 422, CODE.REQUETE_INVALIDE);
  if (!unite) throw new Refus("Unknown unit, or not a unit of this organisation.", 422, CODE.REQUETE_INVALIDE);
  if (!service) throw new Refus("Unknown service, or not a service of this organisation.", 422, CODE.REQUETE_INVALIDE);
  return {
    idCompany: h.organisation_id,
    organisation: org.libelle,
    unite: unite.libelle,
    idService: h.service_id,
    service: service.libelle,
  };
}

/** L'en-tête remonté depuis l'agent : sa fonction donne le service et l'unité. */
async function enTeteParAgent(numero: string): Promise<EnTete> {
  const fonctions = await prisma.fonction.findMany({
    where: { user: { publicNumber: numero, isDelete: false }, idService: { not: null }, idAgence: { not: null } },
    select: {
      idService: true,
      idAgence: true,
      service: { select: { libelle: true, isDelete: true, idCompany: true, company: { select: { libelle: true, isDelete: true } } } },
      agence: { select: { libelle: true, isDelete: true, idCompany: true } },
    },
  });
  const places = new Map<string, EnTete>();
  for (const f of fonctions) {
    const s = f.service;
    const a = f.agence;
    if (!s || !a || s.isDelete || a.isDelete || s.idCompany == null || s.idCompany !== a.idCompany) continue;
    if (!s.company || s.company.isDelete) continue;
    places.set(`${f.idAgence}:${f.idService}`, {
      idCompany: s.idCompany,
      organisation: s.company.libelle,
      unite: a.libelle,
      idService: f.idService!,
      service: s.libelle,
    });
  }
  if (places.size === 0) {
    throw new Refus("This agent has no unit and service. Give a \"header\" instead.", 422, "AGENT_WITHOUT_SERVICE");
  }
  if (places.size > 1) {
    throw new Refus("This agent works in several services. Give a \"header\" instead.", 409, "AGENT_IN_SEVERAL_SERVICES");
  }
  return [...places.values()][0];
}

/**
 * Le compte au nom duquel l'organisation écrit, créé au premier avis. Ni
 * courriel, ni mobile, ni mot de passe : aucune voie de connexion n'y mène.
 *
 * ⚠️ `users.idCompany` RESTE VIDE : sinon ce compte apparaîtrait parmi les
 * agents de l'organisation, et compterait dans leur nombre.
 */
export async function emetteurDe(idCompany: number, organisation: string): Promise<string> {
  const connu = await prisma.organisationEmetteur.findUnique({
    where: { idCompany },
    select: { userId: true, user: { select: { nom: true } } },
  });
  const nom = organisation.slice(0, 100);
  if (connu) {
    if (connu.user.nom !== nom) {
      await prisma.user.update({ where: { id: connu.userId }, data: { nom, pseudo: nom } });
    }
    return connu.userId;
  }
  const publicNumber = await generateUniquePublicNumber();
  return prisma.$transaction(async (tx) => {
    // Deux premiers avis simultanés ne doivent pas créer deux comptes.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('organisation-emetteur'), ${idCompany}::int)`;
    const entretemps = await tx.organisationEmetteur.findUnique({ where: { idCompany }, select: { userId: true } });
    if (entretemps) return entretemps.userId;
    const compte = await tx.user.create({
      data: { typeCompte: TYPE_COMPTE_ORGANISATION, publicNumber, nom, pseudo: nom, email: null, emailVerified: false },
      select: { id: true },
    });
    await tx.organisationEmetteur.create({ data: { idCompany, userId: compte.id } });
    return compte.id;
  });
}

/** Une réservation sans message, plus vieille que cela, vient d'un envoi interrompu. */
const RESERVATION_MORTE_MS = 60_000;

/** Traite un avis : contrôle, réserve, écrit le message, le livre. */
export async function envoyerAvis(req: NextRequest, cle: { id: string }): Promise<Response> {
  let d: z.infer<typeof avisSchema>;
  try {
    d = avisSchema.parse(await req.json().catch(() => ({})));
  } catch (e) {
    return erreurValidation(e) ?? handleError(e);
  }

  let reservation: string | null = null;
  try {
    const enTete = d.header ? await enTeteParIds(d.header) : await enTeteParAgent(d.agent!);
    let versService: string | null = null;
    if (d.transfer_to) {
      if (d.transfer_to.service_id === enTete.idService) {
        throw new Refus("The file is already in this service.", 422, CODE.REQUETE_INVALIDE);
      }
      const s = await prisma.service.findFirst({
        where: { idService: d.transfer_to.service_id, idCompany: enTete.idCompany, isDelete: false },
        select: { libelle: true },
      });
      if (!s) throw new Refus("Unknown destination service, or not a service of this organisation.", 422, CODE.REQUETE_INVALIDE);
      versService = s.libelle;
    }

    const personne = await prisma.user.findFirst({
      where: {
        OR: [{ publicNumber: d.to }, { mobile: d.to }],
        isDelete: false,
        typeCompte: { notIn: [...TYPES_SENS_UNIQUE, TYPE_COMPTE_ENSEIGNE] },
      },
      select: { id: true, publicNumber: true, langue: true },
    });
    if (!personne) throw new Refus(`No Alanya account for number ${d.to}.`, 404, CODE.DESTINATAIRE_INTROUVABLE);

    const rendre = (messageId: string, doublon: boolean) =>
      ok({
        messaging_product: PRODUIT,
        contacts: [{ input: d.to, alanya_id: personne.publicNumber }],
        messages: [{ id: messageId }],
        header: { organisation: enTete.organisation, unit: enTete.unite, service: enTete.service },
        ...(doublon ? { duplicate: true } : {}),
      });

    /*
     * LA RÉSERVATION, AVANT L'ENVOI. Ces avis partent d'un changement d'état
     * chez l'appelant : sur une réponse perdue, il réessaie. La même
     * `client_reference` ne doit alors produire qu'un seul message.
     */
    if (d.client_reference) {
      const deja = await prisma.dossierAvis.findFirst({
        where: { cleId: cle.id, idClient: d.client_reference },
        select: { id: true, messageId: true, creeLe: true },
      });
      if (deja?.messageId) return rendre(deja.messageId, true);
      if (deja && Date.now() - deja.creeLe.getTime() > RESERVATION_MORTE_MS) {
        await prisma.dossierAvis.deleteMany({ where: { id: deja.id, messageId: null } });
      }
    }
    try {
      const ligne = await prisma.dossierAvis.create({
        data: {
          cleId: cle.id,
          idClient: d.client_reference ?? null,
          evenement: EVENEMENT[d.event],
          reference: d.case_reference ?? null,
          idCompany: enTete.idCompany,
          organisation: enTete.organisation,
          unite: enTete.unite,
          service: enTete.service,
          versService,
          piece: d.missing_document ?? null,
          userId: personne.id,
        },
        select: { id: true },
      });
      reservation = ligne.id;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        throw new Refus("This client_reference is already being sent.", 409, CODE.ENVOI_REFUSE);
      }
      throw e;
    }

    const emetteur = await emetteurDe(enTete.idCompany, enTete.organisation);
    const conv = await findOrCreateDirectConversation(emetteur, personne.id);
    const r = await creerMessage({
      convId: conv.id,
      expediteurId: emetteur,
      type: "TEXT",
      content: texteAvis(
        {
          evenement: EVENEMENT[d.event],
          organisation: enTete.organisation,
          unite: enTete.unite,
          service: enTete.service,
          versService,
          piece: d.missing_document,
          reference: d.case_reference,
        },
        personne.langue,
      ),
    });
    if (!r.ok) {
      throw r.motif === "BLOQUE"
        ? new Refus("Recipient unreachable.", 403, CODE.DESTINATAIRE_BLOQUE)
        : new Refus(`Message refused (${r.motif}).`, 409, CODE.ENVOI_REFUSE);
    }
    await prisma.dossierAvis.update({ where: { id: reservation }, data: { messageId: r.message.id } });
    reservation = null;
    await livrerMessagesOfficiels([r.message.id]);
    return rendre(r.message.id, false);
  } catch (e) {
    // Rien n'est parti : la même référence doit pouvoir être renvoyée.
    if (reservation) await prisma.dossierAvis.deleteMany({ where: { id: reservation, messageId: null } }).catch(() => {});
    if (e instanceof Refus) return fail(e.message, e.statut, e.code);
    throw e;
  }
}
