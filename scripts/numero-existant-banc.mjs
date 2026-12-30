// Banc d'essai — l'API avec un numéro EXISTANT (30/12/2026).
//
// Un vrai client chiffré (même bibliothèque que le site), le téléphone du
// propriétaire, et un faux logiciel derrière un webhook.
//
// ⚠️ BASE D'ESSAI SEULEMENT : crée et efface les comptes 990400xx.
//
// Usage : l'API et le serveur temps réel démarrés avec CLE_APPAREIL_SERVEUR et
//   NODE_OPTIONS="--import ./scripts/numero-existant-recepteur.mjs", puis
//   DATABASE_URL=… CLE_APPAREIL_SERVEUR=… API_URL=… WS_URL=… node scripts/numero-existant-banc.mjs
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import http from "node:http";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, webcrypto } from "node:crypto";
import WebSocket from "ws";
import L from "@privacyresearch/libsignal-protocol-typescript";
import "./numero-existant-recepteur.mjs";
import { attenteApres, traiterLivraisonsDues } from "../src/lib/developer/livraisons.mjs";

if (!/@(127\.0\.0\.1|localhost):/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Base locale exigée");
  process.exit(1);
}
L.setWebCrypto(webcrypto);
const { KeyHelper, SessionBuilder, SessionCipher, SignalProtocolAddress } = L;
const API = process.env.API_URL ?? "http://localhost:3020";
const WS = process.env.WS_URL ?? "ws://localhost:3021";
const MDP = "Banc-numero-2026";
const prisma = new PrismaClient();
let ok = 0, ko = 0;
const verifier = (nom, cond, detail) => {
  if (cond) ok++; else ko++;
  console.log(`${cond ? "ok " : "KO "} ${nom}${cond ? "" : " " + JSON.stringify(detail)?.slice(0, 900)}`);
};
const dormir = (ms) => new Promise((x) => setTimeout(x, ms));
const attendre = async (cond, ms = 6000) => {
  const t = Date.now();
  for (;;) {
    const v = await cond();
    if (v || Date.now() - t > ms) return v;
    await dormir(80);
  }
};
let ip = 1;
async function appel(m, chemin, jeton, corps, entetes = {}) {
  const r = await fetch(`${API}/api${chemin}`, {
    method: m,
    headers: { "X-Forwarded-For": `10.8.0.${ip++ % 250}`, ...(corps instanceof FormData ? {} : { "Content-Type": "application/json" }), ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}), ...entetes },
    body: corps === undefined ? undefined : corps instanceof FormData ? corps : JSON.stringify(corps),
  });
  return { s: r.status, d: await r.json().catch(() => null) };
}
/** Un tour de fond : la route des bancs s'il y en a une, sinon le vrai (30 s). */
async function tourDeFond() {
  const r = await fetch(`${API}/api/__banc/entretien`, { method: "POST" });
  if (!r.ok) await dormir(33_000);
}

// ── Le logiciel ─────────────────────────────────────────────────────────────
const recus = [];
let panne = false;
const logiciel = http.createServer((q, s) => {
  const o = [];
  q.on("data", (d) => o.push(d)).on("end", () => {
    const brut = Buffer.concat(o).toString();
    recus.push({ brut, corps: JSON.parse(brut), signature: q.headers["x-alanya-signature"], livraison: q.headers["x-alanya-delivery"], refuse: panne });
    s.writeHead(panne ? 500 : 200).end();
  });
}).listen(3099, "127.0.0.1");
const messageDe = (r) => r.corps.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
const recu = (id, refuse = false) => recus.find((r) => messageDe(r)?.id === id && r.refuse === refuse);

// ── Un appareil qui chiffre ─────────────────────────────────────────────────
const b64 = (x) => Buffer.from(x).toString("base64");
const oct = (s) => new Uint8Array(Buffer.from(s, "base64")).buffer;
class Coffre {
  s = new Map();
  async getIdentityKeyPair() { return this.id; }
  async getLocalRegistrationId() { return this.reg; }
  async isTrustedIdentity() { return true; }
  async saveIdentity(a, k) { this.s.set("i" + a, k); return false; }
  async loadPreKey(i) { return this.s.get("p" + i); }
  async storePreKey(i, k) { this.s.set("p" + i, k); }
  async removePreKey(i) { this.s.delete("p" + i); }
  async loadSignedPreKey(i) { return this.s.get("g" + i); }
  async storeSignedPreKey(i, k) { this.s.set("g" + i, k); }
  async removeSignedPreKey() {}
  async loadSession(a) { return this.s.get("s" + a); }
  async storeSession(a, r) { this.s.set("s" + a, r); }
}
async function appareil(userId, jeton, dev) {
  const c = new Coffre();
  c.id = await KeyHelper.generateIdentityKeyPair();
  c.reg = KeyHelper.generateRegistrationId();
  const g = await KeyHelper.generateSignedPreKey(c.id, 1);
  await c.storeSignedPreKey(1, g.keyPair);
  const prekeys = [];
  for (let i = 1; i <= 20; i++) {
    const p = await KeyHelper.generatePreKey(i);
    await c.storePreKey(i, p.keyPair);
    prekeys.push({ id: i, clePublique: b64(p.keyPair.pubKey) });
  }
  const r = await appel("PUT", "/e2ee/cles", jeton, {
    deviceId: dev, registrationId: c.reg, cleIdentite: b64(c.id.pubKey),
    prekeySignee: { id: 1, clePublique: b64(g.keyPair.pubKey), signature: b64(g.signature) }, prekeys,
  });
  if (r.s >= 300) throw new Error("publication des clés " + JSON.stringify(r));
  return { userId, jeton, dev, c };
}
const listeDe = async (a, userId) => (await appel("GET", `/e2ee/cles/${userId}?liste=1`, a.jeton)).d;
const appareilsDe = async (a, userId) => ((await listeDe(a, userId))?.appareils ?? []).map((x) => (typeof x === "number" ? x : x.deviceId));

/** Ce que fait l'application à l'envoi : la ligne, puis une enveloppe par appareil. */
async function ecrire(a, convId, luiId, texte, { type = "TEXT", mediaIds, media, plus = {}, message = {} } = {}) {
  const m = await appel("POST", `/conversations/${convId}/messages`, a.jeton, { type, chiffre: true, ...(mediaIds ? { mediaIds } : {}), ...message });
  const id = m.d?.id ?? m.d?.message?.id ?? m.d?.messageId;
  if (!id) throw new Error("ligne refusée " + JSON.stringify(m));
  const charge = "\u0000A2" + JSON.stringify({ v: 2, id, texte, ...(media ? { media } : {}), ...plus });
  const enveloppes = [];
  for (const u of [luiId, a.userId]) {
    for (const d of await appareilsDe(a, u)) {
      if (u === a.userId && d === a.dev) continue;
      const adr = new SignalProtocolAddress(u, d);
      if (!(await new SessionCipher(a.c, adr).hasOpenSession())) {
        const p = (await appel("GET", `/e2ee/cles/${u}?deviceIds=${d}`, a.jeton)).d.paquets[0];
        const pk = p.prekeyUnique;
        await new SessionBuilder(a.c, adr).processPreKey({
          identityKey: oct(p.cleIdentite), registrationId: p.registrationId,
          signedPreKey: { keyId: p.prekeySignee.id ?? p.prekeySignee.prekeyId, publicKey: oct(p.prekeySignee.clePublique), signature: oct(p.prekeySignee.signature) },
          preKey: pk ? { keyId: pk.id ?? pk.prekeyId, publicKey: oct(pk.clePublique) } : undefined,
        });
      }
      const x = await new SessionCipher(a.c, adr).encrypt(new Uint8Array(Buffer.from(charge)).buffer);
      enveloppes.push({ destinataireId: u, destinataireDevice: d, type: x.type, corps: Buffer.from(x.body, "binary").toString("base64") });
    }
  }
  const r = await appel("POST", "/e2ee/enveloppes", a.jeton, { convId, deviceId: a.dev, messageId: id, enveloppes });
  if (r.s !== 201) throw new Error("dépôt refusé " + JSON.stringify(r));
  return { id, vers: enveloppes.map((e) => e.destinataireDevice) };
}
/** Relève et ouvre ce qui attend cet appareil. */
async function lire(a) {
  const r = await appel("GET", `/e2ee/enveloppes?deviceId=${a.dev}`, a.jeton);
  const sortie = new Map();
  const vues = [];
  for (const e of r.d?.enveloppes ?? []) {
    vues.push(e.id);
    const s = new SessionCipher(a.c, new SignalProtocolAddress(e.expediteurId, e.expediteurDevice));
    const brut = Buffer.from(e.corps, "base64").toString("binary");
    try {
      const o = e.type === 3 ? await s.decryptPreKeyWhisperMessage(brut, "binary") : await s.decryptWhisperMessage(brut, "binary");
      sortie.set(e.messageId, JSON.parse(new TextDecoder().decode(o).slice(3)));
    } catch (err) {
      sortie.set(e.messageId, { erreur: String(err?.message ?? err) });
    }
  }
  if (vues.length) await appel("DELETE", `/e2ee/enveloppes?ids=${vues.join(",")}`, a.jeton);
  return sortie;
}
const NONCE = (i, fin) => { const n = Buffer.alloc(12); n.writeUInt32BE(i, 7); n[11] = fin ? 1 : 0; return n; };
/** Le format des applications, écrit à part : le banc ne réutilise pas le code qu'il vérifie. */
function chiffrerFichier(clair) {
  const cle = randomBytes(32), bloc = 65536, nb = Math.max(1, Math.ceil(clair.length / bloc)), o = [];
  for (let i = 0; i < nb; i++) { const c = createCipheriv("aes-256-gcm", cle, NONCE(i, i === nb - 1)); o.push(c.update(clair.subarray(i * bloc, (i + 1) * bloc)), c.final(), c.getAuthTag()); }
  const chiffre = Buffer.concat(o);
  return { chiffre, cle: b64(cle), empreinte: createHash("sha256").update(chiffre).digest("base64") };
}
function ouvrirFichier(chiffre, d) {
  const cle = Buffer.from(d.cle, "base64"), pas = 65552, nb = Math.ceil(chiffre.length / pas), o = [];
  for (let i = 0; i < nb; i++) { const x = chiffre.subarray(i * pas, (i + 1) * pas); const c = createDecipheriv("aes-256-gcm", cle, NONCE(i, i === nb - 1)); c.setAuthTag(x.subarray(-16)); o.push(c.update(x.subarray(0, -16)), c.final()); }
  return Buffer.concat(o);
}

// ── Les comptes ─────────────────────────────────────────────────────────────
const NUMEROS = ["99040001", "99040002", "99040003", "99040004", "99040005"];
const reglageAvant = await prisma.gestionReglage.findUnique({ where: { cle: "developpeur" } });
const nettoyer = async () => {
  const u = await prisma.user.findMany({ where: { publicNumber: { in: NUMEROS } }, select: { id: true } });
  const ids = u.map((x) => x.id);
  const e = await prisma.developerAccount.findMany({ where: { proprietaireId: { in: ids } }, select: { userId: true } });
  await prisma.conversation.deleteMany({ where: { participants: { some: { userId: { in: ids } } } } });
  await prisma.user.deleteMany({ where: { id: { in: [...ids, ...e.map((x) => x.userId)] } } });
};
await nettoyer();
await prisma.gestionReglage.deleteMany({ where: { cle: "developpeur" } });
const hash = await bcrypt.hash(MDP, 4);
const creer = (i, nom, plus) => prisma.user.create({ data: { publicNumber: NUMEROS[i], nom, pseudo: nom, passwordHash: hash, ...plus } });
await creer(0, "Admin banc", { roleAdmin: 2 });
const centre = await creer(1, "Centre banc");
const client = await creer(2, "Client banc");
await creer(3, "Sans clés banc");
const intrus = await creer(4, "Intrus banc");
const entrer = async (n) => {
  const r = await appel("POST", "/auth/login", null, { identifier: n, password: MDP, deviceId: `banc-numero-${n}`, typeDevice: 1 });
  return r.d?.accessToken ?? r.d?.data?.accessToken;
};
const jAdmin = (await appel("POST", "/admin/auth/login", null, { email: NUMEROS[0], password: MDP })).d?.accessToken;
const [jCentre, jClient, jIntrus] = [await entrer(NUMEROS[1]), await entrer(NUMEROS[2]), await entrer(NUMEROS[4])];
await entrer(NUMEROS[3]);
let r = await appel("GET", "/developer/enseignes", jCentre);
if (r.d?.confirmationRequise) {
  // Le code à deux étapes a son propre banc : ici on le suppose saisi.
  await prisma.pushDevice.deleteMany({ where: { userId: { in: [centre.id, intrus.id] } } });
}
const tel = await appareil(centre.id, jCentre, 4101);
const app = await appareil(client.id, jClient, 4201);

// ── Relier, et la validation ────────────────────────────────────────────────
verifier("les deux choix sont proposés", r.d?.choix?.nouveau === true && r.d?.choix?.existant === true, r);
await prisma.gestionReglage.create({ data: { cle: "developpeur", valeur: { numeroExistant: false } } });
r = await appel("POST", "/developer/enseignes", jCentre, { nom: "Centre", numero: "existant" });
verifier("choix fermé dans la console : refusé", r.s === 403 && r.d?.error?.code === "CHOIX_FERME", r);
r = await appel("PUT", "/admin/developer-settings", jAdmin, { numeroExistant: true, nouveauNumero: false });
verifier("la console rouvre l'un et ferme l'autre", r.s === 200 && r.d?.numeroExistant === true && r.d?.nouveauNumero === false && r.d?.joursNonRecus === 7, r);
r = await appel("POST", "/developer/enseignes", jCentre, { nom: "Neuf" });
verifier("un numéro neuf est alors refusé", r.s === 403, r);
await appel("PUT", "/admin/developer-settings", jAdmin, { nouveauNumero: true });
r = await appel("POST", "/developer/enseignes", jCentre, { nom: "Centre", numero: "existant" });
const enseigne = r.d?.enseigne ?? r.d;
verifier("relier son numéro", r.s === 201 && enseigne.numero === NUMEROS[1] && enseigne.numeroExistant === true && enseigne.statut === "en_attente", r);
r = await appel("POST", "/developer/enseignes", jCentre, { nom: "Encore", numero: "existant" });
verifier("une seule fois par numéro", r.s === 409 && r.d?.error?.code === "NUMERO_DEJA_LIE", r);
r = await appel("POST", "/developer/keys", jIntrus, { enseigneId: enseigne.id });
verifier("personne d'autre ne tire de clé", r.s >= 403 && r.s < 500, r);
r = await appel("POST", "/developer/keys", jCentre, { enseigneId: enseigne.id });
const cle = r.d?.cleComplete;
verifier("la clé d'API", typeof cle === "string" && cle.startsWith("ak_"), Object.keys(r.d ?? {}));
r = await appel("POST", "/developer/webhooks", jCentre, { enseigneId: enseigne.id, url: "https://banc-webhook.test/alanya", actif: true });
const secret = r.d?.webhook?.secretKey ?? r.d?.secretKey;
verifier("le webhook", r.s < 300 && !!secret, r);
const v1 = (m, chemin, corps) => appel(m, `/v1${chemin}`, cle, corps);
const envoyer = (to, corps) => v1("POST", "/messages", { messaging_product: "alanya", to, ...corps });
const texte = (to, body) => envoyer(to, { type: "text", text: { body } });

const conv = await prisma.conversation.create({ data: { isGroup: false, participants: { create: [{ userId: centre.id }, { userId: client.id }] } } });
r = await appel("POST", `/conversations/${conv.id}/e2ee`, jClient);
verifier("la discussion est chiffrée", (await prisma.conversation.findUnique({ where: { id: conv.id } })).e2eeActif, r);
r = await texte(NUMEROS[2], "trop tôt");
verifier("avant validation, aucun envoi", r.s === 403 && r.d?.error?.code === "BUSINESS_PENDING_APPROVAL", r);
verifier("avant validation, aucun appareil serveur", (await appareilsDe(app, centre.id)).length === 1);
let e = await ecrire(app, conv.id, centre.id, "avant la liaison");
await lire(tel);
r = await appel("POST", `/admin/enseignes/${enseigne.id}/decision`, jAdmin, { decision: "valider" });
verifier("l'équipe valide", r.s === 200, r);
const devs = await appareilsDe(app, centre.id);
verifier("l'appareil serveur est publié", devs.length === 2, devs);
const devServeur = devs.find((d) => d !== tel.dev);
const enBase = await prisma.appareilServeur.findUnique({ where: { userId: centre.id } });
verifier("ses clés sont illisibles en base", !Buffer.from(enBase.noyau).toString("latin1").includes("identite"), null);

// ── Recevoir ────────────────────────────────────────────────────────────────
e = await ecrire(app, conv.id, centre.id, "Bonjour, où en est mon dossier ?");
let w = await attendre(() => recu(e.id));
verifier("le logiciel reçoit le texte", messageDe(w ?? { corps: {} })?.text?.body === "Bonjour, où en est mon dossier ?" && messageDe(w)?.from === NUMEROS[2], w);
verifier("signé, avec son numéro de livraison", w?.signature === `sha256=${createHmac("sha256", secret).update(w.brut).digest("hex")}` && /^[0-9a-f-]{36}$/.test(w?.livraison), w?.signature);
let l = await attendre(() => prisma.webhookLivraison.findFirst({ where: { messageId: e.id, recuLe: { not: null } } }));
verifier("reçu : le texte n'est plus gardé", !!l && l.corps === null, l);
verifier("rien de ce qui précède la liaison n'est transmis", !recus.some((x) => x.brut.includes("avant la liaison")));
verifier("le téléphone reçoit toujours le sien", (await lire(tel)).get(e.id)?.texte === "Bonjour, où en est mon dossier ?");
let systeme = await attendre(() => prisma.message.findMany({ where: { convId: conv.id, type: "SYSTEM", content: { contains: "numero_logiciel" } } }).then((x) => x.length && x));
verifier("le correspondant est prévenu, une fois", systeme?.length === 1 && JSON.parse(systeme[0].content).actorId === centre.id, systeme);
const muet = await ecrire(app, conv.id, centre.id, "", { plus: { modifie: true } });
const vue = await prisma.message.findUnique({ where: { id: e.id }, select: { status: true } });
verifier("lu par le serveur seul ne veut pas dire lu par la personne", vue.status !== "READ", vue);
e = await ecrire(app, conv.id, centre.id, "réponse", { plus: { reponseA: e.id } });
w = await attendre(() => recu(e.id));
verifier("la citation suit", !!messageDe(w ?? { corps: {} })?.context?.id, w);
verifier("une modification ne crée pas de message", !recu(muet.id));
const priv = await ecrire(tel, conv.id, client.id, "écrit par la personne elle-même");
await dormir(600);
verifier("ses propres messages ne partent pas au logiciel", !recu(priv.id) && !recus.some((x) => x.brut.includes("elle-même")));
verifier("et arrivent bien au client", (await lire(app)).get(priv.id)?.texte === "écrit par la personne elle-même");

// ── Envoyer ─────────────────────────────────────────────────────────────────
r = await texte(NUMEROS[2], "Votre dossier 12 est prêt");
const idApi = r.d?.messages?.[0]?.id;
verifier("envoi accepté", r.s === 200 && !!idApi, r);
let lus = await lire(app);
verifier("le client lit le message du logiciel", lus.get(idApi)?.texte === "Votre dossier 12 est prêt", [...lus]);
verifier("le téléphone du propriétaire aussi", (await lire(tel)).get(idApi)?.texte === "Votre dossier 12 est prêt");
const ligne = await prisma.message.findUnique({ where: { id: idApi } });
verifier("le texte n'est pas en base", ligne.senderId === centre.id && !JSON.stringify(ligne).includes("dossier 12"), ligne);
const rafale = await Promise.all(Array.from({ length: 8 }, (_, i) => texte(NUMEROS[2], `rafale ${i}`)));
lus = await lire(app);
verifier("huit envois simultanés, tous lisibles", rafale.every((x, i) => lus.get(x.d?.messages?.[0]?.id)?.texte === `rafale ${i}`), [rafale.map((x) => x.s), [...lus.values()]]);
await lire(tel);
await Promise.all([ecrire(app, conv.id, centre.id, "croisé"), texte(NUMEROS[2], "croisé api")]);
verifier("envois croisés sans perte", !!(await attendre(() => recus.some((x) => messageDe(x)?.text?.body === "croisé"))) && [...(await lire(app)).values()].some((x) => x.texte === "croisé api"));
await lire(tel);

// ── Les fichiers ────────────────────────────────────────────────────────────
const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), randomBytes(150_000)]);
let f = new FormData();
f.append("messaging_product", "alanya");
f.append("file", new Blob([pdf], { type: "application/pdf" }), "acte.pdf");
r = await v1("POST", "/media", f);
const mediaApi = r.d?.id;
verifier("téléversement", r.s === 200 && !!mediaApi, r);
r = await envoyer(NUMEROS[2], { type: "document", document: { id: mediaApi, filename: "acte de naissance.pdf", caption: "Voici" } });
lus = (await lire(app)).get(r.d?.messages?.[0]?.id);
verifier("le document arrive avec son nom et sa légende", r.s === 200 && lus?.media?.nom === "acte de naissance.pdf" && lus?.texte === "Voici", [r, lus]);
if (lus?.media) {
  const x = await fetch(`${API}/api/media/${lus.media.id}`, { headers: { Authorization: `Bearer ${jClient}` } });
  const o = Buffer.from(await x.arrayBuffer());
  verifier("chiffré sur le serveur, le client l'ouvre", x.status === 200 && !o.includes("%PDF") && ouvrirFichier(o, lus.media).equals(pdf), [x.status, o.length]);
}
r = await envoyer(NUMEROS[2], { type: "document", document: { id: mediaApi } });
verifier("le même fichier se renvoie", r.s === 200, r);
r = await envoyer(NUMEROS[2], { type: "document", document: { id: randomUUID() } });
verifier("un fichier inconnu est refusé", r.s === 403, r);

const depose = async (clair) => {
  const c = chiffrerFichier(clair);
  const fd = new FormData();
  fd.append("file", new Blob([c.chiffre], { type: "application/octet-stream" }), "chiffre.bin");
  fd.append("chiffre", "1");
  const x = await appel("POST", "/media", jClient, fd);
  const id = x.d?.id ?? x.d?.media?.id;
  if (!id) throw new Error("média refusé " + JSON.stringify(x));
  return { id, cle: c.cle, empreinte: c.empreinte, taille: clair.length };
};
const photo = randomBytes(70_000);
let d = await depose(photo);
e = await ecrire(app, conv.id, centre.id, "ma photo", { type: "IMAGE", mediaIds: [d.id], media: { ...d, mime: "image/jpeg", nom: "p.jpg" } });
w = await attendre(() => recu(e.id));
verifier("une photo reçue porte son identifiant", messageDe(w ?? { corps: {} })?.image?.id === d.id && messageDe(w).image.caption === "ma photo", w);
let x = await fetch(`${API}/api/v1/media/${d.id}`, { headers: { Authorization: `Bearer ${cle}` } });
verifier("le logiciel la télécharge en clair", x.status === 200 && x.headers.get("content-type") === "image/jpeg" && Buffer.from(await x.arrayBuffer()).equals(photo), x.status);
d = await depose(photo);
e = await ecrire(app, conv.id, centre.id, "", { type: "FILE", mediaIds: [d.id], media: { ...d, mime: "application/pdf", nom: "secret.pdf", sensible: true } });
w = await attendre(() => recu(e.id));
x = await fetch(`${API}/api/v1/media/${d.id}`, { headers: { Authorization: `Bearer ${cle}` } });
verifier("un document protégé ne sort jamais", messageDe(w ?? { corps: {} })?.type === "unsupported" && !w.brut.includes(d.id) && x.status >= 400, [w, x.status]);
d = await depose(photo);
e = await ecrire(app, conv.id, centre.id, "", { type: "IMAGE", mediaIds: [d.id], media: { ...d, mime: "image/jpeg" }, message: { vueUnique: true } });
w = await attendre(() => recu(e.id));
x = await fetch(`${API}/api/v1/media/${d.id}`, { headers: { Authorization: `Bearer ${cle}` } });
verifier("une vue unique ne sort jamais", messageDe(w ?? { corps: {} })?.type === "unsupported" && x.status >= 400, [w, x.status]);

// ── Un correspondant sans clés : en clair ───────────────────────────────────
const wsC = new WebSocket(`${WS}?token=${jCentre}`);
const trames = [];
await new Promise((res, rej) => { wsC.on("message", (m) => { const t = JSON.parse(m); trames.push(t); if (t.type === "ready") res(); }); wsC.on("error", rej); setTimeout(() => rej(new Error("ws muet")), 8000); });
r = await texte(NUMEROS[3], "sans chiffrement");
const idClair = r.d?.messages?.[0]?.id;
verifier("un correspondant sans clés reçoit aussi", r.s === 200 && (await prisma.message.findUnique({ where: { id: idClair } }))?.content === "sans chiffrement", r);
verifier("le propriétaire le voit en direct", await attendre(() => trames.some((t) => t.type === "message" && t.message?.id === idClair)), trames.map((t) => t.type));
wsC.close();

// ── Les codes de sécurité ───────────────────────────────────────────────────
const officiel = await prisma.user.findFirst({ where: { typeCompte: 5 } });
if (!officiel) throw new Error("il faut un compte officiel dans la base d'essai");
// Le code est demandé par une AUTRE enseigne, comme dans la vraie vie.
r = await appel("POST", "/developer/enseignes", jIntrus, { nom: "Autre banc" });
await prisma.developerAccount.update({ where: { id: r.d.enseigne.id }, data: { statut: "active" } });
const cleAutre = (await appel("POST", "/developer/keys", jIntrus, { enseigneId: r.d.enseigne.id })).d.cleComplete;
r = await appel("POST", "/v1/verifications", cleAutre, { to: NUMEROS[1], purpose: "auth_2fa", channel: "alanya" });
const code = await attendre(() => prisma.message.findFirst({ where: { senderId: officiel.id, conv: { participants: { some: { userId: centre.id } } } }, orderBy: { createdAt: "desc" } }));
await dormir(800);
verifier("un code de sécurité ne part JAMAIS au logiciel", r.s < 300 && /\d{4,8}/.test(code?.content ?? "") && !recus.some((q) => messageDe(q)?.id === code.id) && (await prisma.webhookLivraison.count({ where: { messageId: code.id } })) === 0, [r, code?.content]);

// ── Les groupes ─────────────────────────────────────────────────────────────
const groupe = await prisma.conversation.create({ data: { isGroup: true, name: "Banc", participants: { create: [{ userId: centre.id }, { userId: client.id }] } } });
const avant = recus.length;
await appel("POST", `/conversations/${groupe.id}/messages`, jClient, { type: "TEXT", content: "dans le groupe" });
await dormir(700);
verifier("les groupes ne partent pas au logiciel", recus.length === avant && !recus.some((q) => q.brut.includes("dans le groupe")), recus.slice(avant));

// ── La panne ────────────────────────────────────────────────────────────────
verifier("les délais : 10 s, 1 min, 5 min, 30 min, 2 h, puis 6 h", JSON.stringify([1, 2, 3, 4, 5, 6, 9].map(attenteApres)) === "[10,60,300,1800,7200,21600,21600]");
panne = true;
e = await ecrire(app, conv.id, centre.id, "pendant la panne");
const e2 = await ecrire(app, conv.id, centre.id, "second");
l = await attendre(() => prisma.webhookLivraison.findFirst({ where: { messageId: e.id, dernierEchec: { not: null } } }));
verifier("l'échec est noté, le texte gardé scellé", l?.essais === 1 && l.corps && !Buffer.from(l.corps).toString("utf8").includes("panne"), l);
await attendre(() => prisma.webhookLivraison.findFirst({ where: { messageId: e2.id, dernierEchec: { not: null } } }));
r = await v1("GET", "/messages/undelivered");
verifier("le logiciel demande ce qu'il a manqué, et rien d'autre", r.s === 200 && r.d.data.length === 2 && messageDe({ corps: r.d.data[0].payload })?.text.body === "pendant la panne", r.d);
const livr2 = r.d.data[1]?.delivery_id;
r = await v1("POST", "/messages/undelivered", { delivery_ids: [livr2, randomUUID()] });
verifier("il confirme ce qu'il a pris", r.d?.confirmed === 1, r);
const autre = await prisma.developerAccount.findFirst({ where: { id: enseigne.id } });
await prisma.$executeRaw`UPDATE webhook_livraison SET cree_le = now() - interval '2 hours' WHERE message_id = ${e.id}::uuid`;
await tourDeFond();
await tourDeFond();
const alertes = () => prisma.message.findMany({ where: { sender: { typeCompte: 5 }, conv: { participants: { some: { userId: centre.id } } }, content: { contains: "ne répond plus" } } });
verifier("une seule alerte au propriétaire", (await alertes()).length === 1, (await alertes()).map((q) => q.content));
panne = false;
await prisma.$executeRaw`UPDATE webhook_livraison SET prochain_essai = now() WHERE message_id = ${e.id}::uuid`;
await traiterLivraisonsDues(prisma);
w = await attendre(() => recu(e.id));
verifier("au retour, le même message avec le même identifiant", !!w && w.livraison === recu(e.id, true)?.livraison, w);
r = await v1("GET", "/messages/undelivered");
verifier("il n'y a plus rien à demander", r.d?.data?.length === 0, r);
verifier("la marque d'alerte est retombée", (await prisma.developerWebhook.findUnique({ where: { developerId: autre.id } })).alertePanneLe === null);
panne = true;
e = await ecrire(app, conv.id, centre.id, "supprimé ensuite");
await attendre(() => prisma.webhookLivraison.findFirst({ where: { messageId: e.id, dernierEchec: { not: null } } }));
await prisma.message.update({ where: { id: e.id }, data: { deletedAt: new Date() } });
panne = false;
await prisma.$executeRaw`UPDATE webhook_livraison SET prochain_essai = now() WHERE message_id = ${e.id}::uuid`;
await traiterLivraisonsDues(prisma);
verifier("un message supprimé entre-temps ne part plus", !recu(e.id) && (await prisma.webhookLivraison.count({ where: { messageId: e.id } })) === 0);

// ── Suspendre, puis retirer : le compte reste ───────────────────────────────
r = await appel("POST", `/admin/enseignes/${enseigne.id}/decision`, jAdmin, { decision: "suspendre", motif: "banc" });
verifier("suspendu : l'appareil serveur disparaît", (await appareilsDe(app, centre.id)).join() === String(tel.dev), r);
e = await ecrire(app, conv.id, centre.id, "pendant la suspension");
verifier("on ne chiffre plus pour lui", !e.vers.includes(devServeur));
await dormir(400);
verifier("et rien ne part", !recu(e.id));
// La plateforme partenaires réactive dans la même base, sans nous prévenir.
await prisma.developerAccount.update({ where: { id: enseigne.id }, data: { statut: "active" } });
await tourDeFond();
const neufs = await appareilsDe(app, centre.id);
verifier("réactivé ailleurs : un appareil neuf revient", neufs.length === 2 && !neufs.includes(devServeur), neufs);
const convs = await prisma.message.count({ where: { convId: conv.id } });
r = await appel("DELETE", `/developer/enseignes/${enseigne.id}`, jIntrus);
verifier("personne d'autre ne peut la retirer", r.s >= 403 && r.s < 500, r);
r = await appel("DELETE", `/developer/enseignes/${enseigne.id}`, jCentre);
verifier("retirer l'API garde le compte et ses messages", r.s < 300 && !!(await prisma.user.findUnique({ where: { id: centre.id } })) && (await prisma.message.count({ where: { convId: conv.id } })) === convs, r);
verifier("il ne reste ni appareil, ni clé, ni livraison", (await prisma.appareilServeur.count({ where: { userId: centre.id } })) === 0 && (await appareilsDe(app, centre.id)).length === 1 && (await prisma.webhookLivraison.count({ where: { developerId: enseigne.id } })) === 0);
verifier("la clé d'API ne marche plus", (await texte(NUMEROS[2], "après")).s === 401);
e = await ecrire(app, conv.id, centre.id, "la vie continue");
verifier("la personne reçoit toujours ses messages", (await lire(tel)).get(e.id)?.texte === "la vie continue");

await nettoyer();
await prisma.gestionReglage.deleteMany({ where: { cle: "developpeur" } });
if (reglageAvant) await prisma.gestionReglage.create({ data: { cle: "developpeur", valeur: reglageAvant.valeur } });
console.log(`\n${ok} réussis, ${ko} échoués`);
logiciel.close();
await prisma.$disconnect();
process.exit(ko ? 1 : 0);
