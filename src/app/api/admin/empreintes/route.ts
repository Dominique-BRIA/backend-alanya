import { rateLimit } from "@/lib/rate-limit";
import { routeAdmin } from "@/lib/gestion/session";
import { ErreurAdmin, okAdmin } from "@/lib/gestion/reponses";
import { pagination } from "@/lib/gestion/outils";
import { creerDemande, listerDemandes } from "@/lib/gestion/empreintes";

/** GET /api/admin/empreintes — les demandes de vérification, sans aucun résultat. */
export const GET = routeAdmin("empreintes.read", async (req, session) =>
  okAdmin(await listerDemandes(session, pagination(req.nextUrl.searchParams))),
);

/** Un en-tête posé par `encodeURIComponent` : les accents n'y passent pas autrement. */
function entete(req: Request, nom: string): string | null {
  const v = req.headers.get(nom);
  if (v === null) return null;
  try {
    return decodeURIComponent(v);
  } catch {
    return null;
  }
}

/**
 * POST /api/admin/empreintes — demander une vérification.
 *
 * Deux formes : du JSON `{ motif, empreinte }`, ou le FICHIER en corps brut
 * (`application/octet-stream`) avec `X-Motif`, `X-Empreinte` et `X-Nom-Fichier`.
 * Pas de `multipart` : il ferait monter tout le fichier en mémoire avant qu'on
 * en lise le premier octet.
 */
export const POST = routeAdmin("empreintes.demander", async (req, session) => {
  // Une empreinte ne se devine pas, mais rien n'oblige à laisser essayer.
  const rl = await rateLimit(`gestion-empreinte:${session.userId}`, 20, 3_600_000);
  if (!rl.allowed) throw new ErreurAdmin(429, "Trop de demandes, réessayez dans une heure", "RATE_LIMITED");

  if (req.headers.get("content-type")?.startsWith("application/octet-stream")) {
    if (!req.body) throw new ErreurAdmin(400, "Le fichier est vide", "FILE_EMPTY");
    return okAdmin(
      await creerDemande(
        {
          motif: entete(req, "x-motif"),
          empreinte: entete(req, "x-empreinte"),
          fichier: { flux: req.body, nom: entete(req, "x-nom-fichier")?.trim() || "fichier", annonce: Number(req.headers.get("content-length") ?? 0) },
        },
        session,
        req,
      ),
      201,
    );
  }
  const corps = ((await req.json().catch(() => null)) ?? {}) as { motif?: unknown; empreinte?: unknown };
  return okAdmin(await creerDemande({ motif: corps.motif, empreinte: corps.empreinte }, session, req), 201);
});
