#!/usr/bin/env node
/**
 * CRÉER, LISTER ET RETIRER UNE PUBLICITÉ DU PANNEAU D'INFORMATIONS.
 *
 *   node --env-file=.env scripts/publicite.mjs --liste
 *   node --env-file=.env scripts/publicite.mjs --creer --fichier affiche.jpg --nom "Afriland"
 *   node --env-file=.env scripts/publicite.mjs --desactiver 3
 *   node --env-file=.env scripts/publicite.mjs --supprimer 3
 *
 * Options de `--creer` :
 *   --nom         obligatoire, pour s'y retrouver dans la liste
 *   --fichier     une image ou une vidéo, sur ce serveur
 *   --duree       secondes avant que l'encart s'efface ; 0 = il reste (défaut 60)
 *   --frequence   par_session (défaut) | chaque_ouverture
 *   --legende     le texte sous le média
 *   --lien        une adresse https, si la publicité doit être cliquable
 *   --annonceur   qui paie, pour la facturation
 *   --priorite    le plus grand passe en premier (défaut 0)
 *
 * 🔴 POURQUOI CE SCRIPT EXISTE. Au 19/12/2026 aucune console n'a d'écran pour
 * les publicités : celui-ci doit être fait dans alanyaCenter. Sans cet outil,
 * la seule façon d'en poser une serait un INSERT à la main — et il faudrait
 * d'abord déposer le média dans le seau ouvert, ce qu'aucune commande ne
 * faisait. Il restera utile ensuite : c'est la marche arrière le jour où la
 * console est en panne et qu'une publicité doit partir ou s'arrêter.
 *
 * ⚠️ LE MÉDIA VA DANS LE SEAU OUVERT, et c'est la seule place possible. La
 * politique de contenu du web n'autorise que ces hôtes-là : un fichier posé
 * ailleurs ne s'afficherait pas, et SANS ERREUR VISIBLE — juste un cadre vide
 * que personne ne saurait expliquer. La base range le chemin RELATIF ;
 * l'adresse complète est fabriquée à la lecture.
 *
 * ⚠️ AUCUNE LIGNE DANS `media_files`. Ce n'est pas un oubli : cette table
 * demande un propriétaire, et une publicité n'en a pas — elle n'appartient à
 * aucun compte. La publicité EST son propre enregistrement. Vérifié le
 * 19/12/2026 : rien ne balaie le seau ouvert pour y effacer ce qui n'a pas de
 * ligne en base, donc l'objet ne risque pas d'être emporté. Si un tel ménage
 * est écrit un jour, il devra épargner les chemins cités par `publicites`.
 */

import { PrismaClient } from "@prisma/client";
import { promises as fs } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { S3Client, PutObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { cibleOuverte, cleOuverte, adresseOuverte } from "../src/lib/adresse-publique.mjs";

const prisma = new PrismaClient();

function echec(message) {
  console.error(`\x1b[31m✗ ${message}\x1b[0m`);
  process.exit(1);
}
function vert(message) {
  console.log(`\x1b[32m${message}\x1b[0m`);
}

/** `--nom valeur` → "valeur" ; absent → `defaut`. */
function option(nom, defaut = null) {
  const i = process.argv.indexOf(`--${nom}`);
  if (i === -1) return defaut;
  const v = process.argv[i + 1];
  return v === undefined || v.startsWith("--") ? defaut : v;
}

const TYPES = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
  ".webp": "image/webp", ".gif": "image/gif",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
};

async function lister() {
  const lignes = await prisma.publicite.findMany({
    orderBy: [{ active: "desc" }, { priorite: "desc" }, { creeLe: "desc" }],
    take: 100,
  });
  if (lignes.length === 0) return console.log("Aucune publicité.");
  for (const p of lignes) {
    const vues = await prisma.publiciteVue.aggregate({
      where: { publiciteId: p.id },
      _count: { userId: true },
      _sum: { nombre: true, clics: true },
    });
    console.log(
      [
        `${p.active ? "\x1b[32m●\x1b[0m" : "\x1b[90m○\x1b[0m"} #${p.id}`,
        `${p.nom} (${p.type})`,
        `${p.dureeSecondes === 0 ? "sans fin" : p.dureeSecondes + " s"} · ${p.frequence}`,
        `${vues._count.userId} personnes, ${vues._sum.nombre ?? 0} affichages, ${vues._sum.clics ?? 0} clics`,
      ].join("  |  "),
    );
    console.log(`   ${adresseOuverte(p.mediaUrl, "public") ?? "(seau ouvert non configuré)"}`);
  }
}

async function creer() {
  const nom = option("nom");
  const fichier = option("fichier");
  if (!nom) echec("--nom est obligatoire.");
  if (!fichier) echec("--fichier est obligatoire.");

  const ext = path.extname(fichier).toLowerCase();
  const mime = TYPES[ext];
  if (!mime) echec(`Extension ${ext || "(aucune)"} non acceptée. Images : jpg png webp gif. Vidéos : mp4 webm mov.`);
  const type = mime.startsWith("video/") ? "video" : "image";

  const octets = await fs.readFile(fichier).catch(() => echec(`Fichier introuvable : ${fichier}`));

  const cible = cibleOuverte();
  if (!cible) echec("Le seau ouvert n'est pas configuré : rien ne pourrait être affiché.");

  /*
   * ⚠️ MÊME CONVENTION DE CHEMIN QUE `buildRelativeUrl` (modules/media/storage.ts) :
   * `AAAA-MM-JJ/<uuid><ext>`. Deux conventions pour un seul seau, et l'on finit
   * par ne plus savoir ce qui est à qui.
   */
  const jour = new Date().toISOString().slice(0, 10);
  const cheminRelatif = `${jour}/${crypto.randomUUID()}${ext}`;

  const s3 = new S3Client({
    endpoint: `https://${cible.endpoint}`,
    region: cible.region,
    credentials: { accessKeyId: cible.keyId, secretAccessKey: cible.secret },
  });

  const cle = cleOuverte(cheminRelatif);
  await s3.send(
    new PutObjectCommand({ Bucket: cible.bucket, Key: cle, Body: octets, ContentType: mime }),
  );

  /*
   * ⚠️ ON RELIT AVANT D'ÉCRIRE EN BASE, et l'ordre est tout ce qui compte ici.
   * La base dirait sinon « cette publicité existe » avant que son média n'y
   * soit : l'encart s'ouvrirait sur un cadre vide. Même règle que la bascule
   * des accueils (`basculer-accueils-ouvert.mjs`).
   */
  const tete = await s3
    .send(new HeadObjectCommand({ Bucket: cible.bucket, Key: cle }))
    .catch(() => null);
  if (!tete) echec("Le média n'est pas relisible après dépôt : rien n'a été créé en base.");
  if (Number(tete.ContentLength) !== octets.length) {
    echec(`Taille relue (${tete.ContentLength}) différente de l'originale (${octets.length}) : rien n'a été créé.`);
  }

  const duree = Number(option("duree", "60"));
  if (!Number.isInteger(duree) || duree < 0 || duree > 3600) echec("--duree : un entier de 0 à 3600.");
  const frequence = option("frequence", "par_session");
  if (!["par_session", "chaque_ouverture"].includes(frequence)) {
    echec("--frequence : par_session ou chaque_ouverture.");
  }
  const lien = option("lien");
  if (lien && !lien.startsWith("https://")) echec("--lien doit commencer par https://");

  const p = await prisma.publicite.create({
    data: {
      nom,
      type,
      mediaUrl: cheminRelatif,
      legende: option("legende"),
      lien,
      dureeSecondes: duree,
      frequence,
      priorite: Number(option("priorite", "0")) || 0,
      annonceur: option("annonceur"),
      creePar: "scripts/publicite.mjs",
    },
  });

  vert(`✓ Publicité #${p.id} créée — ${p.nom}`);
  console.log(`  ${adresseOuverte(cheminRelatif, "public")}`);
  console.log(`  ${duree === 0 ? "reste tant que la conversation est ouverte" : duree + " secondes"} · ${frequence}`);
  console.log(`\n  Pour la retirer :  node --env-file=.env scripts/publicite.mjs --supprimer ${p.id}`);
}

async function changerEtat(id, active) {
  const p = await prisma.publicite
    .update({ where: { id: BigInt(id) }, data: { active, majLe: new Date() } })
    .catch(() => echec(`Publicité #${id} introuvable.`));
  vert(`✓ #${p.id} ${active ? "activée" : "désactivée"}.`);
}

async function supprimer(id) {
  /*
   * L'objet reste dans le seau, exprès : le retirer rendrait la suppression
   * irréversible, pour quelques kilo-octets. Une publicité supprimée par
   * erreur se recrée alors avec le même chemin.
   */
  await prisma.publicite.delete({ where: { id: BigInt(id) } }).catch(() => echec(`Publicité #${id} introuvable.`));
  vert(`✓ #${id} supprimée. Son média reste dans le seau, au cas où.`);
}

const id = option("supprimer") ?? option("desactiver") ?? option("activer");

try {
  if (process.argv.includes("--creer")) await creer();
  else if (process.argv.includes("--supprimer")) await supprimer(id);
  else if (process.argv.includes("--desactiver")) await changerEtat(id, false);
  else if (process.argv.includes("--activer")) await changerEtat(id, true);
  else await lister();
} finally {
  await prisma.$disconnect();
}
