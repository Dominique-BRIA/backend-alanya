import { prisma } from "@/lib/prisma";
import { previensDesPersonnes } from "@/lib/salle-temps-reel";
import { notifieRecuperation } from "@/lib/push";

/**
 * LES CONTACTS DE RÉCUPÉRATION — les règles (27/11/2026, chantier 2).
 *
 * Voir `E2eeContactRecuperation` dans le schéma. Les limites viennent de la
 * console (`gestion_reglage`, clé `sauvegarde.contacts`), avec ces défauts —
 * décidés par le user le 27/11/2026.
 */
export const CLE_REGLAGES_CONTACTS = "sauvegarde.contacts";

export interface ReglagesContacts {
  /** La période sur laquelle tout se compte, en jours. */
  periodeJours: number;
  /** Demandes d'aide par compte et par période. */
  demandesParPeriode: number;
  /** Refus par période : au-delà, on attend la fin de la période. */
  refusParPeriode: number;
  /** Sollicitations d'un même contact par période (pour ne pas le harceler). */
  sollicitationsParContact: number;
  /** Durée de vie d'une demande, en heures. */
  dureeDemandeHeures: number;
}

export const REGLAGES_CONTACTS_DEFAUT: ReglagesContacts = {
  periodeJours: 7,
  demandesParPeriode: 3,
  refusParPeriode: 3,
  sollicitationsParContact: 3,
  dureeDemandeHeures: 72,
};

/** Trois contacts, deux suffisent. */
export const NOMBRE_CONTACTS = 3;
export const SEUIL = 2;

function entier(v: unknown, min: number, max: number, defaut: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : defaut;
}

export function normaliserReglagesContacts(brut: unknown): ReglagesContacts {
  const r = (brut ?? {}) as Record<string, unknown>;
  const d = REGLAGES_CONTACTS_DEFAUT;
  return {
    periodeJours: entier(r.periodeJours, 1, 90, d.periodeJours),
    demandesParPeriode: entier(r.demandesParPeriode, 1, 50, d.demandesParPeriode),
    refusParPeriode: entier(r.refusParPeriode, 1, 50, d.refusParPeriode),
    sollicitationsParContact: entier(r.sollicitationsParContact, 1, 50, d.sollicitationsParContact),
    dureeDemandeHeures: entier(r.dureeDemandeHeures, 1, 24 * 30, d.dureeDemandeHeures),
  };
}

export async function lireReglagesContacts(): Promise<ReglagesContacts> {
  try {
    const r = await prisma.gestionReglage.findUnique({ where: { cle: CLE_REGLAGES_CONTACTS } });
    return normaliserReglagesContacts(r?.valeur);
  } catch {
    return REGLAGES_CONTACTS_DEFAUT;
  }
}

/**
 * Peut-on ouvrir une nouvelle demande ? `null` si oui ; sinon le motif et, pour
 * une attente, la date à partir de laquelle ce sera possible.
 *
 * 🔴 JAMAIS DE BLOCAGE DÉFINITIF (décision du user) : après trop de refus, on
 * attend la fin de la période, puis tout redevient possible.
 */
export function motifRefusDemande(args: {
  reglages: ReglagesContacts;
  ouvertes: number;
  demandesDansLaPeriode: Date[];
  refusDansLaPeriode: Date[];
  maintenant?: Date;
}): { code: "DEJA_OUVERTE" | "TROP_DE_DEMANDES" | "TROP_DE_REFUS"; jusquA?: Date } | null {
  const { reglages, ouvertes, demandesDansLaPeriode, refusDansLaPeriode } = args;
  const periodeMs = reglages.periodeJours * 24 * 3600 * 1000;
  if (ouvertes > 0) return { code: "DEJA_OUVERTE" };
  const fin = (dates: Date[]) =>
    new Date(Math.min(...dates.map((d) => d.getTime())) + periodeMs);
  if (refusDansLaPeriode.length >= reglages.refusParPeriode) {
    return { code: "TROP_DE_REFUS", jusquA: fin(refusDansLaPeriode) };
  }
  if (demandesDansLaPeriode.length >= reglages.demandesParPeriode) {
    return { code: "TROP_DE_DEMANDES", jusquA: fin(demandesDansLaPeriode) };
  }
  return null;
}

/** Le nom qu'on montre d'un compte : son nom, sinon son pseudo. */
export function nomAffiche(u: { nom: string | null; pseudo: string | null } | null): string | null {
  return u?.nom?.trim() || u?.pseudo?.trim() || null;
}

/**
 * Prévient des comptes : temps réel (tous leurs appareils connectés) et, pour
 * une invitation ou une demande, une notification. Ne lève jamais.
 */
export async function prevenir(
  personnes: string[],
  quoi: string,
  push?: { quoi: "invitation" | "demande"; nom: string | null },
): Promise<void> {
  if (personnes.length === 0) return;
  try {
    await previensDesPersonnes({ personnes, type: "e2ee_recuperation", donnees: { quoi } });
  } catch {
    // Le temps réel est un confort : la veille relit d'elle-même.
  }
  if (push) {
    for (const id of personnes) {
      try {
        await notifieRecuperation({ recipientId: id, quoi: push.quoi, nom: push.nom });
      } catch {
        // idem
      }
    }
  }
}

/** Une part scellée (format des emballages) : 94 octets, 128 caractères base64. */
export function emballageValide(v: unknown): v is string {
  if (typeof v !== "string" || v.length < 100 || v.length > 200) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(v);
}
