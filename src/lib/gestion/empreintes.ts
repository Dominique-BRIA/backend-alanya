import { type NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { env } from "@/lib/env";
import { nomAffichage } from "@/lib/display-name.mjs";
import { clientDepuisUserAgent, systemeDepuisUserAgent } from "@/lib/user-access";
import { ErreurAdmin } from "./reponses";
import { lireEmpreinteDuFichier, type LectureFichier } from "./empreinte-fichier";
import { type SessionAdmin } from "./session";

/**
 * LA VÉRIFICATION D'UNE EMPREINTE, À DEUX (30/12/2026, réunion).
 *
 * Une empreinte désigne une personne. « Ce sont les éléments qui vont envoyer
 * quelqu'un en prison » : personne ne doit pouvoir la lire, ni accuser, seul.
 *
 *   1. Le DEMANDEUR écrit son motif, saisit l'empreinte visible sur le document
 *      et, s'il l'a, dépose le fichier : le serveur y lit l'empreinte cachée.
 *   2. Un AUTRE compte, qui a la fonction « autoriser », accepte ou refuse.
 *   3. Alors seulement le résultat existe, et TOUS LES DEUX le voient.
 *
 * 🔴 AVANT L'AUTORISATION, AUCUN NOM NE SORT, pas même vers le demandeur : le
 * serveur dit seulement que l'empreinte est connue. Le résultat est figé à ce
 * moment-là, pour que le rapport ne change pas si le compte disparaît ensuite.
 *
 * Chaque geste va dans `gestion_empreinte_acces` : qui, d'où, quand, quoi.
 */

const ATTENTE_MS = 3 * 86_400_000;
const CONSULTABLE_MS = 30 * 86_400_000;
export const MOTIF_MIN = 10;
/// Le corps d'une requête est tronqué à 260 Mo (`proxyClientMaxBodySize`).
const FICHIER_MAX_MO = 250;

/** Ce que le rapport et l'écran rappellent à chaque fois. */
export const RESERVE =
  "Cette empreinte indique le compte et l'appareil depuis lesquels la copie est sortie. " +
  "Elle ne prouve pas à elle seule qui tenait l'appareil, ni qui a diffusé le document. " +
  "Aucune personne ne doit être accusée sur cette seule vérification.";

export type Geste = "demande" | "autorisation" | "refus" | "consultation" | "rapport";

function machine(req: NextRequest) {
  const ua = req.headers.get("user-agent");
  return {
    ip: (req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? req.headers.get("x-real-ip"))?.slice(0, 64) ?? null,
    navigateur: clientDepuisUserAgent(ua).slice(0, 45),
    systeme: systemeDepuisUserAgent(ua).slice(0, 45),
  };
}

async function noterAcces(
  tx: Prisma.TransactionClient,
  demandeId: bigint,
  session: SessionAdmin,
  geste: Geste,
  req: NextRequest,
) {
  const u = await tx.user.findUnique({ where: { id: session.userId }, select: { email: true } });
  await tx.gestionEmpreinteAcces.create({
    data: { demandeId, userId: session.userId, nom: session.nom.slice(0, 100), email: u?.email ?? null, geste, ...machine(req) },
  });
}

function lireMotif(brut: unknown): string {
  const motif = typeof brut === "string" ? brut.trim().slice(0, 500) : "";
  if (motif.length < MOTIF_MIN) {
    throw new ErreurAdmin(400, `Expliquez le motif en ${MOTIF_MIN} caractères au moins`, "REASON_REQUIRED");
  }
  return motif;
}

function lireCode(brut: unknown): string | null {
  if (typeof brut !== "string" || !brut.trim()) return null;
  const code = brut.replace(/[^0-9a-fA-F]/g, "").toLowerCase();
  if (code.length !== 32) {
    throw new ErreurAdmin(422, "Une empreinte compte 32 caractères (0-9, A-F)", "EMPREINTE_INVALIDE");
  }
  return code;
}

const connue = async (code: string | null) =>
  code !== null && (await prisma.documentConsultation.count({ where: { codeTrace: code } })) > 0;

/** L'étape 1. `fichier` : le corps brut, quand un fichier est déposé. */
export async function creerDemande(
  entree: { motif: unknown; empreinte: unknown; fichier?: { flux: ReadableStream<Uint8Array>; nom: string; annonce: number } },
  session: SessionAdmin,
  req: NextRequest,
) {
  const motif = lireMotif(entree.motif);
  const visible = lireCode(entree.empreinte);
  let lu: LectureFichier | null = null;
  if (entree.fichier) {
    const maxMo = Math.min(env.media.maxSizeMb, FICHIER_MAX_MO);
    const tropLourd = () => new ErreurAdmin(413, `Le fichier dépasse ${maxMo} Mo`, "FILE_TOO_LARGE");
    if (entree.fichier.annonce > maxMo * 1024 * 1024) throw tropLourd();
    const r = await lireEmpreinteDuFichier(entree.fichier.flux, maxMo * 1024 * 1024);
    if (r === "TROP_LOURD") throw tropLourd();
    if (r === "VIDE") throw new ErreurAdmin(400, "Le fichier est vide", "FILE_EMPTY");
    // Un fichier arrivé incomplet passerait pour un fichier sans empreinte.
    if (r.taille !== entree.fichier.annonce) {
      throw new ErreurAdmin(400, "Le fichier est arrivé incomplet, recommencez", "FILE_INCOMPLETE");
    }
    lu = r;
  }
  if (!visible && !lu) throw new ErreurAdmin(400, "Saisissez une empreinte ou déposez un fichier", "FIELD_REQUIRED");
  if (!visible && !lu!.empreinte) {
    throw new ErreurAdmin(
      422,
      lu!.chiffre
        ? "Ce PDF est protégé par un mot de passe : son empreinte cachée est illisible. Saisissez celle qui est écrite sur la page."
        : "Aucune empreinte cachée dans ce fichier. Saisissez celle qui est écrite sur le document.",
      lu!.chiffre ? "FICHIER_PROTEGE" : "AUCUNE_EMPREINTE",
    );
  }
  // Sans copie connue, il n'y aurait rien à autoriser.
  if (!(await connue(visible)) && !(await connue(lu?.empreinte ?? null))) {
    throw new ErreurAdmin(404, "Aucune copie ne porte cette empreinte", "EMPREINTE_INCONNUE");
  }
  const m = machine(req);
  const demande = await prisma.$transaction(async (tx) => {
    const d = await tx.gestionEmpreinteDemande.create({
      data: {
        demandeurId: session.userId,
        demandeurNom: session.nom.slice(0, 100),
        motif,
        empreinteVisible: visible,
        empreinteCachee: lu?.empreinte ?? null,
        fichierNom: entree.fichier?.nom.slice(0, 255) ?? null,
        fichierNature: lu?.nature ?? null,
        fichierTaille: lu ? BigInt(lu.taille) : null,
        fichierSha256: lu?.sha256 ?? null,
        fichierChiffre: lu?.chiffre ?? false,
        demandeIp: m.ip,
        demandeNavigateur: m.navigateur,
        demandeSysteme: m.systeme,
        expireLe: new Date(Date.now() + ATTENTE_MS),
      },
    });
    await noterAcces(tx, d.id, session, "demande", req);
    return d;
  });
  session.audit = { cibleType: "empreintes", cibleId: String(demande.id), motif };
  return presenter(demande, session);
}

type Demande = Prisma.GestionEmpreinteDemandeGetPayload<object>;

/** Ce que disent, ensemble, l'empreinte visible et la cachée. */
export function comparer(d: Pick<Demande, "empreinteVisible" | "empreinteCachee" | "fichierSha256" | "fichierChiffre">) {
  if (d.empreinteVisible && d.empreinteCachee) {
    return d.empreinteVisible === d.empreinteCachee ? "concordantes" : "differentes";
  }
  if (d.empreinteCachee) return "cachee_seule";
  if (!d.fichierSha256) return "visible_seule";
  return d.fichierChiffre ? "cachee_illisible" : "cachee_absente";
}

function statutActuel(d: Demande) {
  return d.statut !== "refusee" && d.expireLe.getTime() < Date.now() ? "expiree" : d.statut;
}

function presenter(d: Demande, session: SessionAdmin) {
  const statut = statutActuel(d);
  const partie = d.demandeurId === session.userId || d.decideurId === session.userId;
  return {
    id: Number(d.id),
    statut,
    motif: d.motif,
    demandeur: d.demandeurNom,
    deMoi: d.demandeurId === session.userId,
    creeLe: d.creeLe,
    expireLe: d.expireLe,
    empreinteVisible: d.empreinteVisible,
    empreinteCachee: d.empreinteCachee,
    comparaison: comparer(d),
    fichier: d.fichierSha256
      ? { nom: d.fichierNom, nature: d.fichierNature, taille: Number(d.fichierTaille), sha256: d.fichierSha256 }
      : null,
    decideur: d.decideurNom,
    decideLe: d.decideLe,
    motifRefus: d.motifRefus,
    peutDecider: statut === "en_attente" && d.demandeurId !== session.userId && session.fonctions.includes("empreintes.autoriser"),
    peutConsulter: statut === "autorisee" && partie,
  };
}

export async function listerDemandes(session: SessionAdmin, { skip, limit, page }: { skip: number; limit: number; page: number }) {
  const [lignes, total] = await Promise.all([
    prisma.gestionEmpreinteDemande.findMany({ orderBy: { id: "desc" }, skip, take: limit }),
    prisma.gestionEmpreinteDemande.count(),
  ]);
  return { items: lignes.map((d) => presenter(d, session)), total, page, limit };
}

async function demandeRequise(id: bigint): Promise<Demande> {
  const d = await prisma.gestionEmpreinteDemande.findUnique({ where: { id } });
  if (!d) throw new ErreurAdmin(404, "Demande introuvable", "NOT_FOUND");
  return d;
}

/** Ce que la base sait d'une empreinte. Appelé à l'autorisation, jamais avant. */
async function trouver(code: string | null) {
  if (!code) return null;
  const t = await prisma.documentConsultation.findUnique({
    where: { codeTrace: code },
    select: {
      action: true,
      appareil: true,
      ip: true,
      creeLe: true,
      mediaId: true,
      user: { select: { publicNumber: true, pseudo: true, nom: true, email: true, company: { select: { libelle: true } } } },
    },
  });
  if (!t) return { empreinte: code, connue: false as const };
  const media = /^[0-9a-f-]{36}$/i.test(t.mediaId)
    ? await prisma.mediaFile.findUnique({
        where: { id: t.mediaId },
        select: { owner: { select: { publicNumber: true, pseudo: true, nom: true } } },
      })
    : null;
  return {
    empreinte: code,
    connue: true as const,
    geste: t.action,
    date: t.creeLe.toISOString(),
    appareil: t.appareil,
    ip: t.ip,
    document: t.mediaId,
    compte: {
      nom: nomAffichage(t.user),
      numero: t.user.publicNumber,
      email: t.user.email,
      organisation: t.user.company?.libelle ?? null,
    },
    expediteur: media ? { nom: nomAffichage(media.owner), numero: media.owner.publicNumber } : null,
  };
}

/** L'étape 2 : la décision du second responsable. */
export async function deciderDemande(id: bigint, corps: { autoriser?: unknown; motif?: unknown }, session: SessionAdmin, req: NextRequest) {
  if (typeof corps.autoriser !== "boolean") throw new ErreurAdmin(400, "Décision attendue", "VALIDATION");
  const d = await demandeRequise(id);
  if (d.demandeurId === session.userId) {
    throw new ErreurAdmin(403, "Une autre personne doit autoriser votre demande", "DEUX_PERSONNES");
  }
  const motifRefus = corps.autoriser ? null : typeof corps.motif === "string" ? corps.motif.trim().slice(0, 500) : "";
  if (motifRefus !== null && motifRefus.length < 3) throw new ErreurAdmin(400, "Donnez le motif du refus", "REASON_REQUIRED");
  const resultat = corps.autoriser
    ? {
        visible: await trouver(d.empreinteVisible),
        // La même empreinte n'a pas à être écrite deux fois.
        cachee: d.empreinteCachee === d.empreinteVisible ? null : await trouver(d.empreinteCachee),
      }
    : null;

  await prisma.$transaction(async (tx) => {
    // Le filtre sur l'état tranche deux décisions simultanées.
    const r = await tx.gestionEmpreinteDemande.updateMany({
      where: { id, statut: "en_attente", expireLe: { gt: new Date() } },
      data: {
        statut: corps.autoriser ? "autorisee" : "refusee",
        decideurId: session.userId,
        decideurNom: session.nom.slice(0, 100),
        decideLe: new Date(),
        motifRefus,
        ...(resultat
          ? { resultat: resultat as unknown as Prisma.InputJsonValue, expireLe: new Date(Date.now() + CONSULTABLE_MS) }
          : {}),
      },
    });
    if (r.count === 0) throw new ErreurAdmin(409, "Cette demande n'attend plus de décision", "ALREADY_DECIDED");
    await noterAcces(tx, id, session, corps.autoriser ? "autorisation" : "refus", req);
  });
  session.audit = { cibleType: "empreintes", cibleId: String(id), motif: corps.autoriser ? "autorisée" : `refusée : ${motifRefus}` };
  return presenter(await demandeRequise(id), session);
}

/**
 * L'étape 3 : le résultat, pour le demandeur et celui qui a autorisé — et pour
 * personne d'autre, super-admin compris. Chaque lecture est journalisée.
 */
export async function lireResultat(id: bigint, geste: "consultation" | "rapport", session: SessionAdmin, req: NextRequest) {
  const d = await demandeRequise(id);
  if (!presenter(d, session).peutConsulter) {
    throw new ErreurAdmin(403, "Ce résultat est réservé au demandeur et à la personne qui a autorisé", "RESULTAT_RESERVE");
  }
  const acces = await prisma.$transaction(async (tx) => {
    // La trace d'abord : si elle ne s'écrit pas, rien n'est montré.
    await noterAcces(tx, id, session, geste, req);
    return tx.gestionEmpreinteAcces.findMany({ where: { demandeId: id }, orderBy: { id: "asc" } });
  });
  return {
    ...presenter(d, session),
    resultat: d.resultat,
    reserve: RESERVE,
    demandeMachine: { ip: d.demandeIp, navigateur: d.demandeNavigateur, systeme: d.demandeSysteme },
    editePar: session.nom,
    editeLe: new Date(),
    acces: acces.map(presenterAcces),
  };
}

type Acces = Prisma.GestionEmpreinteAccesGetPayload<object>;
const presenterAcces = (a: Acces) => ({
  id: Number(a.id),
  demandeId: Number(a.demandeId),
  nom: a.nom,
  email: a.email,
  geste: a.geste,
  ip: a.ip,
  navigateur: a.navigateur,
  systeme: a.systeme,
  date: a.creeLe,
});

/** Le journal des accès. Aucun nom de personne vérifiée n'y figure. */
export async function journalDesAcces({ skip, limit, page }: { skip: number; limit: number; page: number }) {
  const [lignes, total] = await Promise.all([
    prisma.gestionEmpreinteAcces.findMany({
      orderBy: { id: "desc" },
      skip,
      take: limit,
      include: { demande: { select: { empreinteVisible: true, empreinteCachee: true } } },
    }),
    prisma.gestionEmpreinteAcces.count(),
  ]);
  return {
    items: lignes.map((a) => ({ ...presenterAcces(a), empreinte: a.demande.empreinteVisible ?? a.demande.empreinteCachee })),
    total,
    page,
    limit,
  };
}
