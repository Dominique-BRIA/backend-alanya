import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ErreurAdmin } from "@/lib/gestion/reponses";
import { auteur } from "@/lib/gestion/outils";
import { type SessionAdmin } from "@/lib/gestion/session";
import {
  TAILLE_MAX_LOGO,
  effacerLogoSiOrphelin,
  estUnWebp,
  logoEnVigueur,
  oublierLogoEnVigueur,
  rangerLogo,
} from "@/lib/logos-site";

/**
 * LA PAGE « LOGOS » DE LA CONSOLE (10/12/2026) : déposer, activer,
 * programmer, supprimer les logos de fête du site.
 */

function serialiser(l: {
  id: bigint; nom: string; fichier: string; taille: number; actif: boolean;
  debut: Date | null; fin: Date | null; creeLe: Date;
}) {
  return {
    id: l.id.toString(),
    nom: l.nom,
    url: `/api/app/logo/${l.fichier}`,
    taille: l.taille,
    actif: l.actif,
    debut: l.debut?.toISOString() ?? null,
    fin: l.fin?.toISOString() ?? null,
    creeLe: l.creeLe.toISOString(),
  };
}

export async function listerLogos() {
  const lignes = await prisma.logoSite.findMany({ orderBy: { creeLe: "desc" } });
  /*
   * ⚠️ CALCULÉ ICI, PAS PAR `logoDuMoment` (recette du 10/12/2026) : celui-ci
   * garde sa réponse une minute, et chacune des six instances a sa copie. La
   * console, elle, doit montrer l'état exact juste après un clic.
   */
  const enVigueur = logoEnVigueur(lignes, new Date());
  return {
    logos: lignes.map(serialiser),
    enVigueur: enVigueur.logo ? `/api/app/logo/${enVigueur.logo.fichier}` : null,
  };
}

/** Dépôt : `fichier` (WebP déjà réduit par la console), `nom`. */
export async function deposerLogo(form: FormData, session: SessionAdmin) {
  const fichier = form.get("fichier");
  if (!(fichier instanceof File)) throw new ErreurAdmin(400, "Image manquante", "VALIDATION");
  if (fichier.size === 0 || fichier.size > TAILLE_MAX_LOGO) {
    throw new ErreurAdmin(400, "Image vide ou trop lourde (300 Ko au plus après réduction)", "VALIDATION");
  }
  const nom = String(form.get("nom") ?? "").trim().slice(0, 80);
  if (!nom) throw new ErreurAdmin(400, "Donnez un nom au logo", "VALIDATION");
  const octets = new Uint8Array(await fichier.arrayBuffer());
  if (!estUnWebp(octets)) throw new ErreurAdmin(400, "L'image doit arriver au format WebP", "VALIDATION");
  const range = await rangerLogo(octets);
  const l = await prisma.logoSite.create({
    data: { nom, fichier: range.fichier, taille: range.taille, creePar: auteur(session) },
  });
  session.audit = { motif: `logo déposé : ${nom}` };
  return serialiser(l);
}

const dateOuNul = z.union([z.string().datetime({ offset: true }), z.null()]);
const modificationSchema = z
  .object({
    nom: z.string().trim().min(1).max(80),
    actif: z.boolean(),
    debut: dateOuNul,
    fin: dateOuNul,
  })
  .partial();

/**
 * `actif: true` affiche ce logo tout de suite et éteint les autres ;
 * `debut`/`fin` le programment (une date de fin sans début est refusée).
 */
export async function modifierLogo(id: bigint, brut: unknown, session: SessionAdmin) {
  const r = modificationSchema.safeParse(brut);
  if (!r.success) throw new ErreurAdmin(400, "Modification invalide", "VALIDATION");
  const avant = await prisma.logoSite.findUnique({ where: { id } });
  if (!avant) throw new ErreurAdmin(404, "Logo introuvable", "NOT_FOUND");
  const d = r.data;
  const debut = d.debut === undefined ? avant.debut : d.debut ? new Date(d.debut) : null;
  const fin = d.fin === undefined ? avant.fin : d.fin ? new Date(d.fin) : null;
  if (fin && !debut) throw new ErreurAdmin(400, "Une date de fin demande une date de début", "VALIDATION");
  if (fin && debut && fin <= debut) throw new ErreurAdmin(400, "La fin doit venir après le début", "VALIDATION");

  const l = await prisma.$transaction(async (tx) => {
    if (d.actif === true) await tx.logoSite.updateMany({ where: { actif: true, id: { not: id } }, data: { actif: false, majLe: new Date() } });
    return tx.logoSite.update({
      where: { id },
      data: { nom: d.nom ?? avant.nom, actif: d.actif ?? avant.actif, debut, fin, majLe: new Date() },
    });
  });
  oublierLogoEnVigueur();
  session.audit = {
    motif: d.actif === true ? `logo activé : ${l.nom}` : d.actif === false ? `logo désactivé : ${l.nom}` : `logo modifié : ${l.nom}`,
  };
  return serialiser(l);
}

export async function supprimerLogo(id: bigint, session: SessionAdmin) {
  const l = await prisma.logoSite.findUnique({ where: { id } });
  if (!l) throw new ErreurAdmin(404, "Logo introuvable", "NOT_FOUND");
  await prisma.logoSite.delete({ where: { id } });
  await effacerLogoSiOrphelin(l.fichier);
  oublierLogoEnVigueur();
  session.audit = { motif: `logo supprimé : ${l.nom}` };
}
