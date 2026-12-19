import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ErreurAdmin } from "@/lib/gestion/reponses";
import { lireCriteres } from "@/lib/gestion/diffusions";
import { publicUrl } from "@/modules/media/b2-public";

/**
 * LES PUBLICITÉS, CÔTÉ CONSOLE (18/12/2026, demande du user).
 *
 * 🔴 CETTE BASE EST PARTAGÉE AVEC alanyaCenter, qui la décrit dans son propre
 * schéma Prisma. Si la console de Choufouane écrit elle aussi dans
 * `publicites`, elle doit valider PAREIL — surtout `media_url`, qui est un
 * chemin relatif et non une adresse. Les règles sont ici, en un seul endroit,
 * pour qu'on puisse les lui donner telles quelles.
 */

const dateOuNul = z.union([z.string().datetime({ offset: true }), z.null()]);

/**
 * ⚠️ UN CHEMIN, PAS UNE ADRESSE. On refuse tout ce qui ressemble à une URL
 * absolue ou à un chemin qui remonte. La politique de contenu du web n'autorise
 * que nos hôtes : une adresse extérieure ne s'afficherait pas, et sans erreur
 * visible — juste un cadre vide que personne ne saurait expliquer.
 */
const cheminMedia = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .refine((c) => !/^[a-z][a-z0-9+.-]*:/i.test(c) && !c.startsWith("//"), {
    message: "Le média doit être un chemin relatif, pas une adresse complète",
  })
  .refine((c) => !c.split("/").includes(".."), { message: "Chemin de média invalide" });

const publiciteSchema = z
  .object({
    nom: z.string().trim().min(1).max(120),
    type: z.enum(["image", "video"]),
    mediaUrl: cheminMedia,
    afficheUrl: z.union([cheminMedia, z.literal(""), z.null()]).optional(),
    legende: z.union([z.string().trim().max(300), z.literal(""), z.null()]).optional(),
    lien: z.union([z.string().trim().url().max(1000).startsWith("https://"), z.literal(""), z.null()]).optional(),
    // 0 = l'encart reste tant que la conversation est ouverte. Le plafond est
    // d'une heure : au-delà, ce n'est plus une durée, c'est « indéfiniment ».
    dureeSecondes: z.number().int().min(0).max(3600).default(60),
    frequence: z.enum(["par_session", "chaque_ouverture"]).default("par_session"),
    criteres: z.unknown().optional(),
    plateformes: z.array(z.enum(["android", "ios", "web"])).max(3).default([]),
    debut: dateOuNul.optional(),
    fin: dateOuNul.optional(),
    priorite: z.number().int().min(0).max(1000).default(0),
    active: z.boolean().default(true),
    annonceur: z.union([z.string().trim().max(160), z.literal(""), z.null()]).optional(),
  })
  .superRefine((p, ctx) => {
    if (p.debut && p.fin && new Date(p.fin) <= new Date(p.debut)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "La fin doit suivre le début", path: ["fin"] });
    }
  });

function lirePublicite(brut: unknown) {
  const r = publiciteSchema.safeParse(brut);
  if (!r.success) {
    throw new ErreurAdmin(400, r.error.issues[0]?.message ?? "Publicité invalide", "VALIDATION");
  }
  const p = r.data;
  const criteres = p.criteres == null ? null : lireCriteres(p.criteres);
  return {
    nom: p.nom,
    type: p.type,
    mediaUrl: p.mediaUrl,
    afficheUrl: p.afficheUrl || null,
    legende: p.legende || null,
    lien: p.lien || null,
    dureeSecondes: p.dureeSecondes,
    frequence: p.frequence,
    criteres: criteres && criteres.conditions.length ? (criteres as object) : undefined,
    plateformes: [...new Set(p.plateformes)],
    debut: p.debut ? new Date(p.debut) : null,
    fin: p.fin ? new Date(p.fin) : null,
    priorite: p.priorite,
    active: p.active,
    annonceur: p.annonceur || null,
  };
}

type LignePublicite = Awaited<ReturnType<typeof prisma.publicite.findFirstOrThrow>>;

export function presenterPublicite(p: LignePublicite, personnes = 0, affichages = 0, clics = 0) {
  return {
    id: Number(p.id),
    nom: p.nom,
    type: p.type,
    // Le chemin rangé ET l'adresse qu'il donne : la console doit pouvoir
    // montrer un aperçu sans refabriquer la règle de son côté.
    mediaUrl: p.mediaUrl,
    mediaApercu: publicUrl(p.mediaUrl),
    afficheUrl: p.afficheUrl,
    afficheApercu: p.afficheUrl ? publicUrl(p.afficheUrl) : null,
    legende: p.legende,
    lien: p.lien,
    dureeSecondes: p.dureeSecondes,
    frequence: p.frequence,
    criteres: p.criteres,
    plateformes: p.plateformes,
    debut: p.debut?.toISOString() ?? null,
    fin: p.fin?.toISOString() ?? null,
    priorite: p.priorite,
    active: p.active,
    annonceur: p.annonceur,
    creePar: p.creePar,
    creeLe: p.creeLe.toISOString(),
    majLe: p.majLe.toISOString(),
    // Ce que l'annonceur vient voir.
    personnes,
    affichages,
    clics,
  };
}

/** Les trois chiffres d'une publicité, en une requête pour toute la liste. */
async function chiffres(ids: bigint[]) {
  if (ids.length === 0) return new Map<bigint, { personnes: number; affichages: number; clics: number }>();
  const lignes = await prisma.publiciteVue.groupBy({
    by: ["publiciteId"],
    where: { publiciteId: { in: ids } },
    _count: { userId: true },
    _sum: { nombre: true, clics: true },
  });
  return new Map(
    lignes.map((l) => [
      l.publiciteId,
      { personnes: l._count.userId, affichages: l._sum.nombre ?? 0, clics: l._sum.clics ?? 0 },
    ]),
  );
}

export async function listerPublicites() {
  const lignes = await prisma.publicite.findMany({
    orderBy: [{ active: "desc" }, { priorite: "desc" }, { creeLe: "desc" }],
    take: 200,
  });
  const parId = await chiffres(lignes.map((l) => l.id));
  return lignes.map((p) => {
    const c = parId.get(p.id);
    return presenterPublicite(p, c?.personnes ?? 0, c?.affichages ?? 0, c?.clics ?? 0);
  });
}

/**
 * ⚠️ L'AUTEUR ARRIVE EN TEXTE, et non comme une session.
 *
 * Deux consoles écrivent ici : la nôtre, qui a une `SessionAdmin`, et
 * `alanyaCenter`, qui relaie avec une clé de service et n'en a pas. Prendre
 * une session obligerait à en fabriquer une fausse pour la seconde — et une
 * fausse session finit toujours par servir à autoriser quelque chose.
 */
export async function creerPublicite(brut: unknown, parQui: string) {
  const donnees = lirePublicite(brut);
  const p = await prisma.publicite.create({
    data: { ...donnees, criteres: donnees.criteres ?? undefined, creePar: parQui.slice(0, 64) },
  });
  return presenterPublicite(p);
}

export async function modifierPublicite(id: bigint, brut: unknown) {
  const donnees = lirePublicite(brut);
  const p = await prisma.publicite
    .update({
      where: { id },
      // `null` efface les critères : sans ce cas, une publicité ciblée ne
      // pourrait plus jamais redevenir universelle.
      data: { ...donnees, criteres: donnees.criteres ?? Prisma.DbNull, majLe: new Date() },
    })
    .catch(() => {
      throw new ErreurAdmin(404, "Publicité inconnue", "NOT_FOUND");
    });
  const c = (await chiffres([id])).get(id);
  return presenterPublicite(p, c?.personnes ?? 0, c?.affichages ?? 0, c?.clics ?? 0);
}

export async function supprimerPublicite(id: bigint) {
  await prisma.publicite.delete({ where: { id } }).catch(() => {
    throw new ErreurAdmin(404, "Publicité inconnue", "NOT_FOUND");
  });
}
