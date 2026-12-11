/**
 * LA FORME D'UNE SERRURE DE SAUVEGARDE, VÉRIFIÉE UNE SEULE FOIS (27/11/2026).
 *
 * Deux routes en reçoivent : `PUT /api/e2ee/coffre` et le changement de mot de
 * passe, qui pose la nouvelle serrure dans la même transaction (couche A).
 * Deux copies de ces règles finiraient par diverger.
 */
export const MAX_SERRURE = { sel: 64, iv: 32, cleEnveloppee: 128, algo: 20, parametres: 200 } as const;

export type ChampsSerrure = {
  sel: string;
  iv: string;
  cleEnveloppee: string;
  algo: string;
  parametres: string;
};

/** Les cinq champs d'une serrure, ou le nom du premier qui manque. */
export function champsSerrure(r: Record<string, unknown>): ChampsSerrure | { manquant: string } {
  const sortie: Partial<ChampsSerrure> = {};
  for (const champ of ["sel", "iv", "cleEnveloppee", "algo", "parametres"] as const) {
    const v = r[champ];
    if (typeof v !== "string" || v === "" || v.length > MAX_SERRURE[champ]) {
      return { manquant: champ };
    }
    sortie[champ] = v;
  }
  return sortie as ChampsSerrure;
}
