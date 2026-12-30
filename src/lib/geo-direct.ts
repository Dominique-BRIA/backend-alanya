import { prisma } from "@/lib/prisma";
import { previensDesPersonnes } from "@/lib/salle-temps-reel";

/**
 * LE SUIVI EN DIRECT, CÔTÉ TÉLÉPHONE SUIVI (réunion du 30/12/2026, A11).
 *
 * 🔴 JAMAIS EN SECRET. Trois garanties, toutes ici ou dans
 * `gestion/deplacements.ts` :
 *  - la personne a accepté l'écran qui annonce le suivi EN DIRECT (version 2 du
 *    consentement), et peut le couper à tout moment : le suivi s'arrête alors ;
 *  - son téléphone l'affiche tant que quelqu'un regarde. L'accélération des
 *    relevés et l'affichage viennent du MÊME ordre : l'un ne va pas sans
 *    l'autre ;
 *  - qui a suivi, qui, quand et pourquoi reste écrit.
 */
export const VERSION_CONSENTEMENT_DIRECT = 2;
/** La carte donne signe toutes les cinq secondes ; au-delà, plus personne ne regarde. */
export const SILENCE_MAX_S = 60;
/** Ce que fait le téléphone pendant un suivi : un relevé tous les 10 m, ou toutes les 20 s. */
export const DIRECT = { intervalleSec: 20, distanceM: 10 } as const;

export interface EtatDirect {
  actif: boolean;
  intervalleSec: number;
  distanceM: number;
  /** Sans nouvelle d'ici là, le téléphone revient seul au rythme normal. */
  dureeSec: number;
}

/** Quelqu'un regarde-t-il ce compte en ce moment ? */
export async function etatDirect(userId: string): Promise<EtatDirect> {
  const n = await prisma.suiviDirect.count({
    where: { cibleId: userId, fin: null, dernierSigne: { gt: new Date(Date.now() - SILENCE_MAX_S * 1000) } },
  });
  return { actif: n > 0, ...DIRECT, dureeSec: SILENCE_MAX_S * 2 };
}

/** Le dit au téléphone tout de suite, s'il est connecté. Sinon il l'apprend à son prochain relevé. */
export async function annoncerDirect(userId: string): Promise<void> {
  await previensDesPersonnes({ personnes: [userId], type: "geo_direct", donnees: { ...(await etatDirect(userId)) } });
}

/** La personne coupe son suivi : ceux qui la regardaient ne la voient plus. */
export async function fermerSuivisDe(userId: string): Promise<void> {
  const { count } = await prisma.suiviDirect.updateMany({ where: { cibleId: userId, fin: null }, data: { fin: new Date() } });
  if (count > 0) await annoncerDirect(userId);
}
