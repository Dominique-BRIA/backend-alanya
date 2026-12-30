import crypto from "crypto";
import { type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { fail } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { CODE, STATUT_TROP_DE_REQUETES } from "@/lib/developer/api-contract";
import { hashApiKey } from "@/lib/developer/key-service";

/**
 * LES CLÉS DE LA PLATEFORME (30/12/2026, A1).
 *
 * Une clé d'enseigne (`ak_live_…`) appartient à une personne et parle au nom de
 * SON enseigne. Celles-ci sont créées dans la console d'administration, servent
 * à toute la plateforme, et parlent au nom de l'organisation nommée dans chaque
 * appel. Les deux familles ne se confondent pas : le début de la clé diffère,
 * et aucune ne passe la porte de l'autre.
 */
const DEBUT = "ak_plat_";
const LONGUEUR_PREFIXE = 14;
const PLAFOND_PAR_IP_PAR_MINUTE = 600;
const PLAFOND_PAR_CLE_PAR_MINUTE = 300;

/** Une clé neuve. La clé brute n'est montrée qu'une fois. */
export function nouvelleClePlateforme() {
  const brute = `${DEBUT}${crypto.randomBytes(24).toString("hex")}`;
  return { brute, empreinte: hashApiKey(brute), prefixe: brute.slice(0, LONGUEUR_PREFIXE) };
}

function tropDeRequetes(secondes: number): Response {
  const r = fail("Too many requests. Wait before retrying.", STATUT_TROP_DE_REQUETES, CODE.TROP_DE_REQUETES);
  r.headers.set("Retry-After", String(Math.max(1, secondes)));
  return r;
}

/** Vérifie la clé et les plafonds, puis traite. */
export async function routePlateforme(
  req: NextRequest,
  traitement: (cle: { id: string }) => Promise<Response>,
): Promise<Response> {
  const parIp = await rateLimit(`plat:ip:${clientIp(req)}`, PLAFOND_PAR_IP_PAR_MINUTE, 60_000);
  if (!parIp.allowed) return tropDeRequetes(parIp.retryAfterSec);

  const brute =
    (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim() ||
    (req.headers.get("X-Api-Key") || "").trim();
  if (!brute) {
    return fail("Missing API key. Send it in the X-Api-Key header or as Authorization: Bearer.", 401, CODE.CLE_MANQUANTE);
  }
  const cle = brute.startsWith(DEBUT)
    ? await prisma.clePlateforme.findUnique({ where: { empreinte: hashApiKey(brute) }, select: { id: true, actif: true } })
    : null;
  if (!cle?.actif) return fail("Invalid, revoked or unknown platform key.", 401, CODE.CLE_INVALIDE);

  const parCle = await rateLimit(`plat:cle:${cle.id}`, PLAFOND_PAR_CLE_PAR_MINUTE, 60_000);
  if (!parCle.allowed) return tropDeRequetes(parCle.retryAfterSec);
  prisma.clePlateforme.update({ where: { id: cle.id }, data: { utiliseeLe: new Date() } }).catch(() => {});

  try {
    return await traitement(cle);
  } catch (e) {
    console.error("[v1 plateforme]", e);
    return fail("Internal server error.", 500, CODE.ERREUR_INTERNE);
  }
}
