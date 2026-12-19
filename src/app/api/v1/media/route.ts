import { type NextRequest } from 'next/server';
import { routeV1 } from '@/lib/developer/authentifier';
import { CHEMIN, PLAFOND_PAR_MINUTE, televerser } from '@/lib/developer/v1/media';

/** Le traitement vit dans `src/lib/developer/v1/media.ts` : la console l'essaie aussi. */
export async function POST(req: NextRequest) {
  return routeV1(req, { chemin: CHEMIN, plafondParMinute: PLAFOND_PAR_MINUTE }, (cle) => televerser(req, cle));
}
