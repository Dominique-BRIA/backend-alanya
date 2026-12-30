import { prisma } from "@/lib/prisma";
import { routeAdmin } from "@/lib/gestion/session";
import { ErreurAdmin, okAdmin } from "@/lib/gestion/reponses";
import { ecrireReglage, lireReglage } from "@/lib/gestion/outils";
import { z } from "zod";
import { CLE_REGLAGE_DEVELOPPEUR, completerReglage, type ReglageDeveloppeur } from "@/lib/developer/enseignes";
import { JOURS_NON_RECUS_MAX, oublierJoursGardes } from "@/lib/developer/livraisons.mjs";
import { scellementPret } from "@/lib/developer/scelle.mjs";

/**
 * GET / PUT /api/admin/developer-settings — l'espace développeur (07/11/2026).
 *
 * `enseignesParPersonne` : combien d'enseignes une personne peut créer depuis
 * la console développeur. 0 ferme la création (les enseignes existantes
 * continuent de marcher). Lu par `limiteDEnseignes()` à chaque création, donc
 * effectif aussitôt.
 *
 * `nouveauNumero`, `numeroExistant` : les deux façons d'avoir une enseigne,
 * fermées séparément. `joursNonRecus` : combien de temps un message que le
 * webhook n'a pas reçu reste demandable (30/12/2026).
 *
 * La réponse dit aussi où en est l'espace : nombre d'enseignes, de personnes
 * qui en ont, et de personnes déjà à la limite — de quoi voir si la limite
 * gêne quelqu'un avant de la changer.
 */

const MAXIMUM = 100;

async function lire() {
  const r = await lireReglage<Partial<ReglageDeveloppeur>>(CLE_REGLAGE_DEVELOPPEUR, {});
  return { ...r, valeur: completerReglage(r.valeur) };
}

async function etat() {
  const r = await lire();
  const parPersonne = await prisma.developerAccount.groupBy({
    by: ["proprietaireId"],
    _count: { _all: true },
  });
  return {
    ...r.valeur,
    maximum: MAXIMUM,
    joursNonRecusMax: JOURS_NON_RECUS_MAX,
    /** Faux : le serveur n'a pas la clé qui protège les numéros existants. */
    numeroExistantPret: scellementPret(),
    enseignes: parPersonne.reduce((s, p) => s + p._count._all, 0),
    personnes: parPersonne.length,
    personnesALaLimite: parPersonne.filter((p) => p._count._all >= r.valeur.enseignesParPersonne).length,
    modifieLe: r.modifieLe,
    modifiePar: r.modifiePar,
  };
}

export const GET = routeAdmin("settings.read", async () => okAdmin(await etat()));

/** Les champs absents gardent leur valeur : un ancien écran n'en envoie qu'un. */
const corpsSchema = z
  .object({
    enseignesParPersonne: z.number().int().min(0).max(MAXIMUM),
    nouveauNumero: z.boolean(),
    numeroExistant: z.boolean(),
    joursNonRecus: z.number().int().min(1).max(JOURS_NON_RECUS_MAX),
  })
  .partial()
  .strict()
  .refine((c) => Object.keys(c).length > 0);

const NOMS: Record<keyof ReglageDeveloppeur, string> = {
  enseignesParPersonne: "enseignes par personne",
  nouveauNumero: "nouveau numéro",
  numeroExistant: "numéro existant",
  joursNonRecus: "jours des messages non reçus",
};

export const PUT = routeAdmin("settings.write", async (req, session) => {
  const lu = corpsSchema.safeParse(await req.json().catch(() => null));
  if (!lu.success) throw new ErreurAdmin(400, "Réglage invalide", "FIELD_INVALID");

  const actuel = (await lire()).valeur;
  const neuf = { ...actuel, ...lu.data };
  const change = (Object.keys(NOMS) as (keyof ReglageDeveloppeur)[]).filter((k) => neuf[k] !== actuel[k]);
  session.audit = {
    motif: change.map((k) => `${NOMS[k]} : ${String(actuel[k])} → ${String(neuf[k])}`).join(" ; ") || null,
  };
  await ecrireReglage(CLE_REGLAGE_DEVELOPPEUR, neuf, session);
  oublierJoursGardes();
  return okAdmin(await etat());
});
