import { type NextRequest } from 'next/server';
import { routeV1 } from '@/lib/developer/authentifier';
import { CHEMIN, PLAFOND_PAR_MINUTE, envoyer } from '@/lib/developer/v1/messages';

/** Le traitement vit dans `src/lib/developer/v1/messages.ts` : la console l'essaie aussi. */
export async function POST(req: NextRequest) {
  return routeV1(req, { chemin: CHEMIN, plafondParMinute: PLAFOND_PAR_MINUTE }, (cle) => envoyer(req, cle));
}
