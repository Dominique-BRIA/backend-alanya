import { refuserSiMaintenance } from "@/lib/maintenance";
import { refuserSiVersionAbsente } from "@/lib/version-client";
import { type NextRequest } from "next/server";
import { verifyAccessToken, type TokenPayload } from "./jwt";
import { prisma } from "./prisma";
import { sessionOuverte } from "./session-ouverte.mjs";
import { fail, handleError } from "./http";

export class UnauthorizedError extends Error {
  constructor(message = "Non authentifié") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

function extractBearer(req: NextRequest): string | null {
  const header = req.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length).trim();
}

// Récupère l'utilisateur courant depuis l'access token. Lance UnauthorizedError sinon.
export function requireUser(req: NextRequest): TokenPayload {
  const token = extractBearer(req);
  if (!token) throw new UnauthorizedError("Token manquant");
  try {
    const payload = verifyAccessToken(token);
    if (payload.scope !== "access") throw new UnauthorizedError("Scope de token invalide");
    return payload;
  } catch {
    throw new UnauthorizedError("Token invalide ou expiré");
  }
}

/**
 * Comme `requireUser`, et la session qui a émis le jeton doit être encore
 * ouverte (10/12/2026, `session-ouverte.mjs`) : une session coupée est
 * refusée tout de suite, sans attendre l'expiration du jeton.
 */
export async function requireUserOuvert(req: NextRequest): Promise<TokenPayload> {
  const payload = requireUser(req);
  if (!(await sessionOuverte(prisma, payload.sid))) throw new UnauthorizedError("Session fermée");
  return payload;
}

/**
 * Le compte qui demande, par l'en-tête OU par `?token=` — pour ce qu'un
 * navigateur charge sans en-tête choisi (`<img>`, `<audio>`, un
 * téléchargement) — et SEULEMENT si sa session est encore ouverte.
 *
 * 🔴 11/12/2026 : ces trois accès (média, son du répondeur, export)
 * vérifiaient le jeton seul ; une session fermée depuis un autre appareil y
 * gardait accès jusqu'à l'expiration du jeton, soit 15 minutes. Même règle que
 * [requireUserOuvert] désormais.
 */
export async function requireUserOuvertOuJeton(req: NextRequest): Promise<string> {
  let payload: TokenPayload;
  try {
    payload = requireUser(req);
  } catch {
    const jeton = req.nextUrl.searchParams.get("token");
    if (!jeton) throw new UnauthorizedError("Token manquant ou invalide");
    try {
      payload = verifyAccessToken(jeton);
    } catch {
      throw new UnauthorizedError("Token manquant ou invalide");
    }
    if (payload.scope !== "access") throw new UnauthorizedError("Token manquant ou invalide");
  }
  if (!(await sessionOuverte(prisma, payload.sid))) throw new UnauthorizedError("Session fermée");
  return payload.sub;
}

// Enrobe un handler protégé : injecte l'userId et gère proprement les erreurs d'auth.
export function withAuth(
  handler: (req: NextRequest, userId: string, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>,
) {
  return async (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => {
    try {
      // Pendant une maintenance, l'application est refusée (voir `maintenance.ts`).
      await refuserSiMaintenance();
      // Application trop ancienne, si la console le demande (`version-client.ts`).
      await refuserSiVersionAbsente(req);
      // Session coupée (reprise du compte, appareil retiré…) : refusée tout
      // de suite, sans attendre l'expiration du jeton (10/12/2026).
      const { sub } = await requireUserOuvert(req);
      return await handler(req, sub, ctx);
    } catch (err) {
      if (err instanceof UnauthorizedError) return fail(err.message, 401, "UNAUTHORIZED");
      return handleError(err);
    }
  };
}
