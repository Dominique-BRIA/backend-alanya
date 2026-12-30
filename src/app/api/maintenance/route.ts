import { ok } from "@/lib/http";
import { env } from "@/lib/env";
import { enMaintenance } from "@/lib/maintenance";
import { empreinteDansApplication } from "@/lib/empreinte-application";

/**
 * GET /api/maintenance — `{ maintenance }`, SANS JETON.
 *
 * L'écran « en maintenance » du mobile et du web l'interroge pour savoir
 * quand reprendre : toutes les autres routes de l'application répondent 503
 * pendant la maintenance, celle-ci jamais.
 */
export async function GET() {
  // Toujours la base : c'est d'ici que l'écran d'attente apprend la levée.
  return ok({
    maintenance: await enMaintenance({ frais: true }),
    /*
     * 🔴 LA LIMITE DES MÉDIAS, ANNONCÉE AUX CLIENTS (25/11/2026, décision du
     * user). Elle vivait écrite en dur à QUATRE endroits — ici, chez nginx,
     * dans le web et dans le mobile — et avait déjà divergé : 500 Mo d'un côté,
     * 300 de l'autre. Une même valeur recopiée quatre fois finit toujours par
     * se contredire.
     *
     * Les clients la lisent désormais, et gardent la leur en secours : un
     * client ancien, ou hors ligne, continue de fonctionner comme avant.
     * Changer la limite redevient ce qu'on attendait — une variable du `.env`.
     *
     * ⚠️ `client_max_body_size` DU RELAIS NE SE DEVINE PAS D'ICI : si nginx
     * refuse à 320 Mo, annoncer 500 ferait échouer l'envoi après plusieurs
     * minutes de téléversement. Les deux se changent ensemble.
     *
     * ⚠️ AUCUNE DONNÉE SENSIBLE : c'est un nombre que n'importe quel client
     * découvre de toute façon en se faisant refuser un fichier trop lourd.
     */
    mediaMaxMo: env.media.maxSizeMb,
    // Les Paramètres ne montrent « Vérifier une empreinte » que si c'est ouvert.
    verificationEmpreinte: await empreinteDansApplication(),
  });
}
