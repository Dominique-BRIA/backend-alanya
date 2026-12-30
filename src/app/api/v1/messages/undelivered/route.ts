import { type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handleError, ok } from "@/lib/http";
import { routeV1 } from "@/lib/developer/authentifier";
import { erreurValidation } from "@/lib/developer/api-contract";
import { confirmerLivraisons, livraisonsNonRecues } from "@/lib/developer/livraisons.mjs";

const OPTIONS = { chemin: "/api/v1/messages/undelivered", plafondParMinute: 60 };
const PAR_PAGE = 50;

/**
 * GET /api/v1/messages/undelivered — les messages que le webhook n'a PAS reçus
 * (30/12/2026), du plus ancien au plus récent, 50 au plus.
 *
 * 🔴 CE N'EST PAS UN HISTORIQUE : un message déjà reçu n'y figure jamais, et
 * rien n'y reste au-delà de la durée réglée dans la console (7 jours par
 * défaut). `payload` est exactement ce que le webhook aurait reçu.
 */
export async function GET(req: NextRequest) {
  return routeV1(req, OPTIONS, async (cle) => {
    const lignes = await livraisonsNonRecues(prisma, cle.developerId, PAR_PAGE);
    return ok({
      data: lignes.map((l) => ({
        delivery_id: l.id,
        expiration_timestamp: String(Math.floor(l.expireLe.getTime() / 1000)),
        payload: l.corps,
      })),
    });
  });
}

const corpsSchema = z.object({ delivery_ids: z.array(z.string().uuid()).min(1).max(200) }).strict();

/** POST { delivery_ids } — le logiciel confirme : ces messages ne seront plus envoyés. */
export async function POST(req: NextRequest) {
  return routeV1(req, OPTIONS, async (cle) => {
    try {
      const { delivery_ids } = corpsSchema.parse(await req.json().catch(() => ({})));
      return ok({ confirmed: await confirmerLivraisons(prisma, cle.developerId, delivery_ids) });
    } catch (e) {
      return erreurValidation(e) ?? handleError(e);
    }
  });
}
