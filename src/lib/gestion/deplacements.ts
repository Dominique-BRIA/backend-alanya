import { type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { nomAffichage } from "@/lib/display-name.mjs";
import { SILENCE_MAX_S, VERSION_CONSENTEMENT_DIRECT, annoncerDirect } from "@/lib/geo-direct";
import { suiviPositionApplicable } from "@/lib/geo-distance";
import { idUuid } from "./outils";
import { ErreurAdmin } from "./reponses";
import { type SessionAdmin } from "./session";

/**
 * LA CARTE EN DIRECT DE LA CONSOLE (réunion du 30/12/2026, A11).
 *
 * On saisit un Alanya ID et un motif, on voit la personne se déplacer, on
 * imprime son trajet. Réservé à la fonction `deplacements.suivre`, donnée compte
 * par compte ; avec « accès limité », c'est le compte dédié demandé en réunion.
 */
const SUIVIS_MAX = 10;
const JOURS_MAX = 31;
const POINTS_MAX = 20_000;
const PAR_PAGE = 30;

const CIBLE = { select: { nom: true, pseudo: true, publicNumber: true, company: { select: { libelle: true } } } } as const;
const presenterCible = (c: Prisma.UserGetPayload<typeof CIBLE>) => ({
  nom: nomAffichage(c) ?? c.publicNumber,
  numero: c.publicNumber,
  organisation: c.company?.libelle ?? null,
});

/** Peut-on suivre ce compte ? Lève avec la raison, sinon rend son identifiant. */
function exigerSuivable(c: {
  idCompany: number | null;
  geoConsentement: { accepte: boolean; version: number } | null;
}) {
  if (!suiviPositionApplicable(c.idCompany)) {
    throw new ErreurAdmin(409, "Cette personne n'est rattachée à aucune organisation : elle ne peut pas être suivie", "SANS_ORGANISATION");
  }
  if (!c.geoConsentement) {
    throw new ErreurAdmin(409, "Cette personne n'a pas encore répondu à la demande de suivi", "SANS_REPONSE");
  }
  if (!c.geoConsentement.accepte) {
    throw new ErreurAdmin(409, "Cette personne a refusé le suivi de sa position", "SUIVI_REFUSE");
  }
  if (c.geoConsentement.version < VERSION_CONSENTEMENT_DIRECT) {
    throw new ErreurAdmin(
      409,
      "Cette personne n'a pas encore accepté le suivi en direct. L'application le lui demandera après sa mise à jour",
      "DIRECT_NON_ACCEPTE",
    );
  }
}
const SUIVABLE = { idCompany: true, geoConsentement: { select: { accepte: true, version: true } } } as const;

export async function ouvrirSuivi(brut: { numero?: unknown; motif?: unknown }, session: SessionAdmin) {
  const numero = typeof brut.numero === "string" ? brut.numero.replace(/\s/g, "") : "";
  const motif = typeof brut.motif === "string" ? brut.motif.trim() : "";
  if (!/^\d{4,15}$/.test(numero)) throw new ErreurAdmin(400, "Saisissez un Alanya ID", "FIELD_INVALID");
  if (motif.length < 5 || motif.length > 300) {
    throw new ErreurAdmin(400, "Dites pourquoi, en 5 à 300 caractères", "MOTIF_REQUIS");
  }
  session.audit = { cibleType: "deplacement", cibleId: numero, motif };

  const cible = await prisma.user.findUnique({
    where: { publicNumber: numero },
    select: { id: true, isDelete: true, exclus: true, ...CIBLE.select, ...SUIVABLE },
  });
  if (!cible || cible.isDelete || cible.exclus) throw new ErreurAdmin(404, "Aucun compte pour cet Alanya ID", "USER_NOT_FOUND");
  if (cible.id === session.userId) throw new ErreurAdmin(400, "Vous ne pouvez pas vous suivre vous-même", "CANNOT_TARGET_SELF");
  exigerSuivable(cible);

  const vivants = { suiveurId: session.userId, fin: null, dernierSigne: { gt: new Date(Date.now() - SILENCE_MAX_S * 1000) } };
  if ((await prisma.suiviDirect.count({ where: vivants })) >= SUIVIS_MAX) {
    throw new ErreurAdmin(409, `Vous suivez déjà ${SUIVIS_MAX} personnes : arrêtez un suivi d'abord`, "TROP_DE_SUIVIS");
  }
  const s = await prisma.suiviDirect.create({
    data: { suiveurId: session.userId, cibleId: cible.id, motif },
    select: { id: true, debut: true },
  });
  await annoncerDirect(cible.id);
  return { id: s.id, debut: s.debut, motif, personne: presenterCible(cible) };
}

/** Le suivi, s'il est à celui qui le demande et si la personne l'accepte toujours. */
async function lireSuivi(id: string, session: SessionAdmin) {
  const s = await prisma.suiviDirect.findFirst({
    where: { id: idUuid(id), suiveurId: session.userId },
    select: { id: true, cibleId: true, motif: true, debut: true, fin: true, dernierSigne: true, cible: { select: { ...CIBLE.select, ...SUIVABLE } } },
  });
  if (!s) throw new ErreurAdmin(404, "Suivi introuvable", "NOT_FOUND");
  if (s.fin) throw new ErreurAdmin(410, "Ce suivi est terminé", "SUIVI_TERMINE");
  exigerSuivable(s.cible);
  return s;
}

const point = (g: { lat: Prisma.Decimal; lon: Prisma.Decimal; collectTime: Date }) => ({
  lat: Number(g.lat),
  lon: Number(g.lon),
  le: g.collectTime,
});
const POINT = { idGeo: true, lat: true, lon: true, collectTime: true } as const;

/**
 * Les relevés arrivés depuis `curseur`. L'appel vaut signe de vie : sans lui
 * pendant une minute, le téléphone suivi revient au rythme normal.
 *
 * Le curseur est l'identifiant de la ligne et non une heure : un téléphone
 * revenu en ligne envoie d'un coup des relevés plus ANCIENS que le dernier vu.
 */
export async function positionsSuivi(id: string, curseur: string | null, session: SessionAdmin) {
  const s = await lireSuivi(id, session);
  const endormi = Date.now() - s.dernierSigne.getTime() > SILENCE_MAX_S * 1000;
  await prisma.suiviDirect.update({ where: { id: s.id }, data: { dernierSigne: new Date() } });
  // La carte revient après une coupure : le téléphone avait repris son rythme.
  if (endormi) await annoncerDirect(s.cibleId);

  const depuis = curseur && /^\d{1,18}$/.test(curseur) ? BigInt(curseur) : null;
  // Sans curseur, la carte s'ouvre ou se recharge : le tracé depuis le début de
  // CE suivi. Avant lui, la dernière position connue et elle seule.
  let lignes = await prisma.geo.findMany({
    where: { userId: s.cibleId, ...(depuis === null ? { collectTime: { gte: s.debut } } : { idGeo: { gt: depuis } }) },
    orderBy: { idGeo: depuis === null ? "desc" : "asc" },
    take: depuis === null ? 5000 : 500,
    select: POINT,
  });
  if (depuis === null && lignes.length === 0) {
    lignes = await prisma.geo.findMany({ where: { userId: s.cibleId }, orderBy: { collectTime: "desc" }, take: 1, select: POINT });
  }
  const dernier = lignes.reduce<bigint>((m, l) => (l.idGeo > m ? l.idGeo : m), depuis ?? BigInt(0));
  return {
    id: s.id,
    debut: s.debut,
    motif: s.motif,
    personne: presenterCible(s.cible),
    curseur: String(dernier),
    positions: lignes.sort((a, b) => a.collectTime.getTime() - b.collectTime.getTime()).map(point),
  };
}

/** Le trajet d'une période passée, pour l'imprimer. */
export async function trajetSuivi(id: string, p: URLSearchParams, session: SessionAdmin) {
  const s = await lireSuivi(id, session);
  const du = new Date(p.get("du") ?? "");
  const au = new Date(p.get("au") ?? "");
  if (Number.isNaN(du.getTime()) || Number.isNaN(au.getTime()) || du >= au) {
    throw new ErreurAdmin(400, "Période invalide", "FIELD_INVALID");
  }
  if (au.getTime() - du.getTime() > JOURS_MAX * 86_400_000) {
    throw new ErreurAdmin(400, `${JOURS_MAX} jours au plus`, "PERIODE_TROP_LONGUE");
  }
  const lignes = await prisma.geo.findMany({
    where: { userId: s.cibleId, collectTime: { gte: du, lte: au } },
    orderBy: { collectTime: "asc" },
    take: POINTS_MAX + 1,
    select: POINT,
  });
  return {
    personne: presenterCible(s.cible),
    du,
    au,
    /** Vrai : la période en contient plus, le tracé s'arrête avant la fin. */
    incomplet: lignes.length > POINTS_MAX,
    positions: lignes.slice(0, POINTS_MAX).map(point),
  };
}

export async function fermerSuivi(id: string, session: SessionAdmin) {
  const s = await prisma.suiviDirect.findFirst({
    where: { id: idUuid(id), suiveurId: session.userId },
    select: { id: true, cibleId: true, fin: true, cible: { select: { publicNumber: true } } },
  });
  if (!s) throw new ErreurAdmin(404, "Suivi introuvable", "NOT_FOUND");
  session.audit = { cibleType: "deplacement", cibleId: s.cible.publicNumber, motif: "fin du suivi" };
  if (s.fin) return;
  await prisma.suiviDirect.update({ where: { id: s.id }, data: { fin: new Date() } });
  await annoncerDirect(s.cibleId);
}

/**
 * Le journal : qui a suivi qui, et pourquoi. Jamais une position. Celui qui a la
 * fonction ne lit que ses suivis ; le super-admin les lit tous.
 */
export async function listerSuivis(page: number, session: SessionAdmin, tous: boolean) {
  const where = tous ? {} : { suiveurId: session.userId };
  const [total, lignes] = await Promise.all([
    prisma.suiviDirect.count({ where }),
    prisma.suiviDirect.findMany({
      where,
      orderBy: { debut: "desc" },
      skip: (Math.max(1, page) - 1) * PAR_PAGE,
      take: PAR_PAGE,
      include: { cible: CIBLE, suiveur: { select: { nom: true, pseudo: true, publicNumber: true } } },
    }),
  ]);
  const limite = Date.now() - SILENCE_MAX_S * 1000;
  return {
    total,
    pages: Math.max(1, Math.ceil(total / PAR_PAGE)),
    items: lignes.map((l) => {
      const enCours = l.fin === null && l.dernierSigne.getTime() > limite;
      return {
        id: l.id,
        personne: presenterCible(l.cible),
        suiveur: nomAffichage(l.suiveur) ?? l.suiveur.publicNumber,
        /** Faux : ouvert par un autre, on ne peut pas en rouvrir la carte. */
        aMoi: l.suiveurId === session.userId,
        motif: l.motif,
        debut: l.debut,
        enCours,
        // La carte fermée sans prévenir : la fin est son dernier signe de vie.
        fin: l.fin ?? (enCours ? null : l.dernierSigne),
      };
    }),
  };
}
