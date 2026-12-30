// Banc d'essai — rôles séparés, empreintes à deux, diffusions à deux et ciblage
// par unité (réunion du 30/12/2026).
//
// ⚠️ BASE D'ESSAI SEULEMENT : crée et efface les comptes 990100xx. Refuse de
// tourner si DATABASE_URL ne désigne pas la machine locale.
//
// Usage : DATABASE_URL=… API_URL=http://localhost:3020 node scripts/reunion-30-12-banc.mjs
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

if (!/@(127\.0\.0\.1|localhost):/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Base locale exigée");
  process.exit(1);
}
const API = process.env.API_URL ?? "http://localhost:3020";
const MDP = "Banc-reunion-2026";
const prisma = new PrismaClient();
let ok = 0, ko = 0;
const verifier = (nom, cond, detail) => {
  if (cond) ok++; else ko++;
  console.log(`${cond ? "ok " : "KO "} ${nom}${cond ? "" : " " + JSON.stringify(detail)}`);
};
async function appel(methode, chemin, jeton, corps, entetes = {}) {
  const brut = corps instanceof Uint8Array;
  const r = await fetch(`${API}${chemin}`, {
    method: methode,
    headers: {
      "Content-Type": brut ? "application/octet-stream" : "application/json",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36",
      "X-Forwarded-For": "10.9.8.7",
      ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}),
      ...entetes,
    },
    body: corps === undefined ? undefined : brut ? corps : JSON.stringify(corps),
  });
  return { s: r.status, d: await r.json().catch(() => null) };
}
const adm = (m, c, j, b, e) => appel(m, `/api/admin${c}`, j, b, e);

// ── Les comptes ──
const NUMEROS = ["99010001", "99010002", "99010003", "99010004", "99010005", "99010006"];
const nettoyer = async () => {
  const ids = (await prisma.user.findMany({ where: { publicNumber: { in: NUMEROS } }, select: { id: true } })).map((u) => u.id);
  await prisma.diffusion.deleteMany({ where: { creePar: { in: ids.map((i) => `user:${i}`) } } });
  await prisma.gestionEmpreinteAcces.deleteMany({ where: { userId: { in: ids } } });
  await prisma.gestionEmpreinteDemande.deleteMany({ where: { demandeurId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
};
await nettoyer();
const hash = await bcrypt.hash(MDP, 4);
const creer = (i, nom, roleAdmin) =>
  prisma.user.create({ data: { publicNumber: NUMEROS[i], nom, pseudo: nom, passwordHash: hash, roleAdmin } });
const sup = await creer(0, "Super Banc", 2);
const a = await creer(1, "Alice Banc", 1);
const b = await creer(2, "Bob Banc", 1);
const fuite = await creer(3, "Fuiteur Banc", 0);
const c = await creer(4, "Carole Banc", 1);
const agent = await creer(5, "Agent Banc", 0);
const jeton = async (n) => (await adm("POST", "/auth/login", null, { email: n, password: MDP })).d?.accessToken;
const [jSup, jA, jB, jC] = await Promise.all([0, 1, 2, 4].map((i) => jeton(NUMEROS[i])));
verifier("les quatre comptes se connectent à la console", jSup && jA && jB && jC);

// ── Les fonctions ──
let r = await adm("PUT", `/users/${sup.id}/fonctions`, jSup, { fonctions: ["diffusions.valider"] });
verifier("le super-admin ne se donne pas de fonction", r.s === 403 && r.d.code === "CANNOT_TARGET_SELF", r);
r = await adm("POST", "/empreintes", jSup, { motif: "essai du super-admin", empreinte: "0".repeat(32) });
verifier("le super-admin ne vérifie pas seul", r.s === 403, r);
r = await adm("PUT", `/users/${a.id}/fonctions`, jA, { fonctions: ["empreintes.demander"] });
verifier("un admin ne distribue pas les fonctions", r.s === 403, r);
r = await adm("PUT", `/users/${a.id}/fonctions`, jSup, { fonctions: ["tout.faire"] });
verifier("fonction inconnue refusée", r.s === 400, r);
r = await adm("PUT", `/users/${fuite.id}/fonctions`, jSup, { fonctions: ["empreintes.demander"] });
verifier("pas de fonction à un simple utilisateur", r.s === 400, r);
await adm("PUT", `/users/${a.id}/fonctions`, jSup, { fonctions: ["empreintes.demander", "empreintes.autoriser", "diffusions.valider"] });
await adm("PUT", `/users/${b.id}/fonctions`, jSup, { fonctions: ["empreintes.autoriser", "diffusions.valider"] });
await adm("PUT", `/users/${c.id}/fonctions`, jSup, { fonctions: ["empreintes.autoriser", "acces.limite"] });
r = await adm("GET", "/me", jC);
verifier("le compte dédié n'a que ses fonctions", r.d.permissions.join() ===
  "empreintes.decider,empreintes.read,profile.password,profile.read,profile.update", r.d.permissions);
r = await adm("GET", "/users?limit=1", jC);
verifier("le compte dédié ne lit pas les utilisateurs", r.s === 403, r);

// ── Les empreintes ──
const code = "3f9a0c1e5b7d2a4c6e8f0a1b2c3d4e5f";
const autreCode = "aaaa0c1e5b7d2a4c6e8f0a1b2c3d4e5f";
await prisma.documentConsultation.deleteMany({ where: { codeTrace: { in: [code, autreCode] } } });
for (const codeTrace of [code, autreCode]) {
  await prisma.documentConsultation.create({
    data: { userId: fuite.id, mediaId: "media-banc", appareil: "samsung SM-A515F", ip: "41.202.1.2", action: "TELECHARGEMENT", codeTrace },
  });
}
r = await appel("GET", "/api/maintenance");
verifier("l'application apprend que la vérification est fermée", (r.d.data ?? r.d).verificationEmpreinte === false, r.d);
const app = await appel("POST", "/api/auth/login", null, { identifier: NUMEROS[3], password: MDP, deviceId: "banc-web", typeDevice: 0 });
const jApp = (app.d?.data ?? app.d)?.accessToken;
r = await appel("GET", `/api/documents-sensibles/empreintes/${code}`, jApp);
verifier("l'application ne vérifie plus une empreinte", r.s === 403 && JSON.stringify(r.d).includes("EMPREINTE_FERMEE") && !JSON.stringify(r.d).includes("Fuiteur"), r);

r = await adm("POST", "/empreintes", jA, { motif: "court", empreinte: code });
verifier("un motif trop court est refusé", r.s === 400 && r.d.code === "REASON_REQUIRED", r);
r = await adm("POST", "/empreintes", jA, { motif: "Document retrouvé en ligne", empreinte: "f".repeat(32) });
verifier("empreinte inconnue → 404", r.s === 404, r);
r = await adm("POST", "/empreintes", jA, { motif: "Document retrouvé en ligne", empreinte: "3F9A 0C1E 5B7D 2A4C 6E8F 0A1B 2C3D 4E5F" });
verifier("la demande est enregistrée, sans aucun nom", r.s === 201 && r.d.statut === "en_attente" && !JSON.stringify(r.d).includes("Fuiteur"), r);
const id1 = r.d?.id;
r = await adm("GET", `/empreintes/${id1}`, jA);
verifier("rien à lire avant l'autorisation", r.s === 403, r);
r = await adm("POST", `/empreintes/${id1}/decision`, jA, { autoriser: true });
verifier("le demandeur n'autorise pas sa demande", r.s === 403 && r.d.code === "DEUX_PERSONNES", r);
r = await adm("POST", `/empreintes/${id1}/decision`, jSup, { autoriser: true });
verifier("le super-admin n'autorise pas sans la fonction", r.s === 403, r);
r = await adm("POST", `/empreintes/${id1}/decision`, jB, { autoriser: true });
verifier("un second responsable autorise", r.s === 200 && r.d.statut === "autorisee" && r.d.peutConsulter, r);
r = await adm("POST", `/empreintes/${id1}/decision`, jC, { autoriser: false, motif: "trop tard" });
verifier("une demande ne se décide qu'une fois", r.s === 409, r);
for (const [qui, j] of [["demandeur", jA], ["responsable qui a autorisé", jB]]) {
  r = await adm("GET", `/empreintes/${id1}`, j);
  verifier(`le ${qui} lit le résultat`, r.s === 200 && r.d.resultat.visible.compte.nom === "Fuiteur Banc" &&
    r.d.resultat.visible.ip === "41.202.1.2" && r.d.comparaison === "visible_seule" && r.d.reserve.includes("Aucune personne"), r);
}
for (const [qui, j] of [["super-admin", jSup], ["compte dédié étranger à la demande", jC]]) {
  r = await adm("GET", `/empreintes/${id1}`, j);
  verifier(`le ${qui} ne lit pas le résultat`, r.s === 403 && !JSON.stringify(r.d).includes("Fuiteur"), r);
}

// Chaque format, tel que l'écrivent le site et le mobile.
const L = (s) => Buffer.from(s, "latin1");
const utf16 = (s) => "FEFF" + Buffer.from(s, "utf16le").swap16().toString("hex").toUpperCase();
const bourre = Buffer.alloc(200_000, 0x20);
const fichiers = {
  "a.pdf": ["PDF", Buffer.concat([L("%PDF-1.7\n"), bourre, L(`<< /Creator (x) /Empreinte#20numerique <${utf16(code)}> >>`)])],
  "b.pdf": ["PDF", Buffer.concat([L("%PDF-1.7\n"), L(`<< /Empreinte#20numerique (${code}) >>`), bourre])],
  "photo été.jpg": ["Image JPEG", Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), L(`Alanya ID=67 64; Empreinte numerique=${code}; Geste=PARTAGE\0${code}\0`), bourre])],
  "c.png": ["Image PNG", Buffer.concat([L("\x89PNG\r\n\x1a\n"), bourre, L(`iTXtEmpreinte numerique\0\0\0\0\0${code}abcd`.replace("abcd", "\x01\x02"))])],
  "d.mp4": ["Vidéo MP4", Buffer.concat([Buffer.from([0, 0, 0, 24]), L("ftypisom"), bourre, L("----mean\0\0\0\0com.x\0\0\0\x1bname\0\0\0\0Empreinte numerique\0\0\0\x30data\0\0\0\x01\0\0\0\0" + code)])],
  "e.mp3": ["Audio MP3", Buffer.concat([L("ID3\x03\0\0\0\0\0\x50TXXX\0\0\0\x35\0\0\0Empreinte numerique\0" + code), bourre])],
};
for (const [nom, [nature, octets]] of Object.entries(fichiers)) {
  r = await adm("POST", "/empreintes", jA, new Uint8Array(octets), {
    "X-Motif": encodeURIComponent("Vérification du fichier reçu"), "X-Empreinte": encodeURIComponent(code), "X-Nom-Fichier": encodeURIComponent(nom),
  });
  verifier(`empreinte cachée lue : ${nom}`, r.s === 201 && r.d.comparaison === "concordantes" && r.d.fichier.nature === nature && r.d.fichier.nom === nom && r.d.fichier.taille === octets.length, r);
}
r = await adm("POST", "/empreintes", jA, new Uint8Array(fichiers["a.pdf"][1]), {
  "X-Motif": encodeURIComponent("Vérification du fichier reçu"), "X-Empreinte": autreCode, "X-Nom-Fichier": "a.pdf",
});
verifier("deux empreintes différentes sont signalées", r.d.comparaison === "differentes", r);
const id2 = r.d.id;
await adm("POST", `/empreintes/${id2}/decision`, jC, { autoriser: true });
r = await adm("POST", `/empreintes/${id2}/rapport`, jC);
verifier("le rapport porte les deux empreintes et le journal", r.s === 200 && r.d.resultat.visible.empreinte === autreCode &&
  r.d.resultat.cachee.empreinte === code && r.d.acces.map((x) => x.geste).join() === "demande,autorisation,rapport" && r.d.acces[0].ip === "10.9.8.7", r);
r = await adm("POST", "/empreintes", jA, new Uint8Array(Buffer.concat([L("%PDF-1.7\n/Empreinte#20numerique <DEADBEEF> /Encrypt 5 0 R")])), { "X-Motif": encodeURIComponent("PDF protégé reçu"), "X-Nom-Fichier": "p.pdf" });
verifier("PDF protégé : le dire", r.s === 422 && r.d.code === "FICHIER_PROTEGE", r);
r = await adm("POST", "/empreintes", jA, new Uint8Array(L("rien du tout")), { "X-Motif": encodeURIComponent("Fichier sans trace"), "X-Nom-Fichier": "x.txt" });
verifier("fichier sans empreinte : le dire", r.s === 422 && r.d.code === "AUCUNE_EMPREINTE", r);
r = await adm("GET", "/empreintes/journal", jSup);
verifier("le super-admin lit le journal, sans aucun nom vérifié", r.s === 200 && r.d.items.length > 8 && !JSON.stringify(r.d).includes("Fuiteur"), r);

// ── Les diffusions ──
await adm("POST", "/official-account", jSup, {});
const company = await prisma.company.create({ data: { libelle: "Banc Organisation" } });
const unite = await prisma.agence.create({ data: { libelle: "Unité Nord", idCompany: company.idCompany } });
await prisma.agence.create({ data: { libelle: "Unité Sud", idCompany: company.idCompany } });
await prisma.user.updateMany({ where: { id: { in: [agent.id, fuite.id] } }, data: { idCompany: company.idCompany } });
await prisma.fonction.create({ data: { libelle: "agent", idAgence: unite.idAgence, alanyaID: agent.id } });
r = await adm("GET", `/entreprises/${company.idCompany}/unites`, jA);
verifier("les unités de l'organisation et leurs comptes", r.d?.unites?.map((u) => `${u.libelle}:${u.comptes}`).join() === "Unité Nord:1,Unité Sud:0", r);
const criteria = { v: 1, op: "and", conditions: [{ field: "idCompany", op: "eq", value: company.idCompany }, { field: "idAgence", op: "in", value: [unite.idAgence] }] };
r = await adm("POST", "/broadcasts/estimate", jA, { criteria });
verifier("l'unité choisie seulement : un destinataire", r.d?.count === 1, r);
const envoi = (cle, x = {}) => ({ content: "Réunion demain à 8 h", criteria, clientId: `banc-${cle}-${Date.now()}`, singleLanguage: true, confirmedEstimate: 1, ...x });
r = await adm("POST", "/broadcasts", jA, envoi("tous", { criteria: { v: 1, op: "and", conditions: [] }, confirmedEstimate: null }));
verifier("une seule langue refusée vers tout le monde", r.s === 400, r);
r = await adm("POST", "/broadcasts", jA, envoi("un"));
verifier("la diffusion attend une validation", r.s === 201 && r.d.status === "pending_approval", r);
const d1 = r.d?.id;
await new Promise((x) => setTimeout(x, 1500));
verifier("rien n'est parti", (await prisma.diffusionEnvoi.count({ where: { diffusionId: BigInt(d1 ?? 0) } })) === 0);
r = await adm("POST", `/broadcasts/${d1}/decision`, jA, { valider: true });
verifier("l'auteur ne valide pas la sienne", r.s === 403 && r.d.code === "DEUX_PERSONNES", r);
r = await adm("POST", `/broadcasts/${d1}/decision`, jSup, { valider: true });
verifier("le super-admin ne valide pas sans la fonction", r.s === 403, r);
r = await adm("POST", `/broadcasts/${d1}/decision`, jB, { valider: true });
verifier("un autre compte valide", r.s === 200 && r.d.decidedByName === "Bob Banc", r);
let envoyes = [];
for (let i = 0; i < 20 && envoyes.length === 0; i++) {
  await new Promise((x) => setTimeout(x, 500));
  envoyes = await prisma.diffusionEnvoi.findMany({ where: { diffusionId: BigInt(d1 ?? 0), statut: "envoye" } });
}
verifier("elle part, à l'agent de l'unité seulement", envoyes.length === 1 && envoyes[0].userId === agent.id, envoyes.length);
r = await adm("POST", "/broadcasts", jB, envoi("deux"));
r = await adm("POST", `/broadcasts/${r.d.id}/decision`, jA, { valider: false, motif: "Texte à revoir" });
verifier("un refus garde son motif", r.d.status === "rejected" && r.d.rejectionReason === "Texte à revoir", r);
const enBase = await prisma.$executeRawUnsafe(`UPDATE diffusion SET decide_par = cree_par WHERE id = ${d1}`).then(() => "accepté", () => "refusé");
verifier("la base refuse une validation par l'auteur", enBase === "refusé");

await prisma.fonction.deleteMany({ where: { idAgence: unite.idAgence } });
await nettoyer();
await prisma.agence.deleteMany({ where: { idCompany: company.idCompany } });
await prisma.company.delete({ where: { idCompany: company.idCompany } });
await prisma.$disconnect();
console.log(`\n${ok} réussis, ${ko} en échec`);
process.exit(ko ? 1 : 0);
