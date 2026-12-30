import { type NextRequest } from "next/server";
import { z } from "zod";
import { fail, handleError, ok } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { confirmerEffacement, ordresDeLAppareil } from "@/lib/effacement";

const corpsAttendu = z.object({
  deviceId: z.string().min(8).max(255),
  /// Les comptes que l'appareil vient d'effacer.
  effaces: z.array(z.string().uuid()).max(20).optional(),
});

/**
 * POST /api/appareils/effacements — `{ deviceId, effaces? }` → `{ comptes }`.
 *
 * ⚠️ SANS JETON, ET C'EST VOULU : l'appareil visé n'en a plus. Son identifiant,
 * tiré au hasard chez lui, est ce qui le désigne ; la réponse ne porte que des
 * identifiants de comptes que CET appareil a déjà ouverts.
 */
export async function POST(req: NextRequest) {
  try {
    const rl = await rateLimit(`effacements:${clientIp(req)}`, 60, 60_000);
    if (!rl.allowed) return fail("Trop de demandes", 429, "RATE_LIMITED");
    const { deviceId, effaces } = corpsAttendu.parse(await req.json());
    if (effaces?.length) await confirmerEffacement(deviceId, effaces);
    return ok({ comptes: await ordresDeLAppareil(deviceId) });
  } catch (e) {
    return handleError(e);
  }
}
