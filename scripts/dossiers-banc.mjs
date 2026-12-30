// Banc d'essai — suivi de dossier par l'API, et codes envoyés par le compte
// officiel (réunion du 30/12/2026, A1, A3, A4).
//
// ⚠️ BASE D'ESSAI SEULEMENT : crée et efface les comptes 990300xx.
//
// Usage : DATABASE_URL=… API_URL=http://localhost:3020 WS_URL=ws://localhost:3021 \
//         node scripts/dossiers-banc.mjs
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import WebSocket from "ws";

if (!/@(127\.0\.0\.1|localhost):/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Base locale exigée");
  process.exit(1);
}
const API = process.env.API_URL ?? "http://localhost:3020";
const WS = process.env.WS_URL ?? "ws://localhost:3021";
const MDP = "Banc-dossiers-2026";
const prisma = new PrismaClient();
let ok = 0, ko = 0;
const verifier = (nom, cond, detail) => {
  if (cond) ok++; else ko++;
  console.log(`${cond ? "ok " : "KO "} ${nom}${cond ? "" : " " + JSON.stringify(detail)}`);
};
let ip = 1;
async function appel(m, chemin, jeton, corps, entetes = {}) {
  const r = await fetch(`${API}/api${chemin}`, {
    method: m,
    headers: { "Content-Type": "application/json", "X-Forwarded-For": `10.9.0.${ip++ % 250}`, ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}), ...entetes },
    body: corps === undefined ? undefined : JSON.stringify(corps),
  });
  return { s: r.status, d: await r.json().catch(() => null) };
}
const NUMEROS = ["99030001", "99030002", "99030003", "99030004", "99030005"];
const nettoyer = async () => {
  const orgs = await prisma.company.findMany({ where: { libelle: { startsWith: "Banc ministère" } }, select: { idCompany: true, emetteur: true } });
  await prisma.user.deleteMany({ where: { id: { in: orgs.map((o) => o.emetteur?.userId).filter(Boolean) } } });
  await prisma.user.deleteMany({ where: { OR: [{ publicNumber: { in: NUMEROS } }, { nom: "Banc enseigne" }] } });
  const ids = orgs.map((o) => o.idCompany);
  await prisma.agence.deleteMany({ where: { idCompany: { in: ids } } });
  await prisma.service.deleteMany({ where: { idCompany: { in: ids } } });
  await prisma.company.deleteMany({ where: { idCompany: { in: ids } } });
  await prisma.clePlateforme.deleteMany({ where: { nom: { startsWith: "Banc " } } });
};
await nettoyer();

const hash = await bcrypt.hash(MDP, 4);
const org = await prisma.company.create({ data: { libelle: "Banc ministère A" } });
const autre = await prisma.company.create({ data: { libelle: "Banc ministère B" } });
const unite = await prisma.agence.create({ data: { libelle: "Délégation du Centre", idCompany: org.idCompany } });
const uniteB = await prisma.agence.create({ data: { libelle: "Unité B", idCompany: autre.idCompany } });
const courrier = await prisma.service.create({ data: { libelle: "Courrier [1]", idCompany: org.idCompany } });
const visas = await prisma.service.create({ data: { libelle: "Visas", idCompany: org.idCompany } });
const serviceB = await prisma.service.create({ data: { libelle: "Service B", idCompany: autre.idCompany } });
const creer = (i, plus) => prisma.user.create({ data: { publicNumber: NUMEROS[i], nom: `Dossier ${i}`, pseudo: `Dossier ${i}`, passwordHash: hash, ...plus } });
await creer(0, { roleAdmin: 2 });
await creer(1, { roleAdmin: 1 });
const usager = await creer(2, { langue: "en" });
const agent = await creer(3, { nom: "Agent Secret", pseudo: "Agent Secret", typeCompte: 2, idCompany: org.idCompany });
await creer(4, { typeCompte: 2, idCompany: org.idCompany });
await prisma.fonction.create({ data: { libelle: "Instructeur", idService: courrier.idService, idAgence: unite.idAgence, alanyaID: agent.id } });

// ── Les clés, depuis la console ─────────────────────────────────────────────
const entrerAdmin = async (n) => (await appel("POST", "/admin/auth/login", null, { email: n, password: MDP })).d?.accessToken;
const [jSup, jAdm] = [await entrerAdmin(NUMEROS[0]), await entrerAdmin(NUMEROS[1])];
let r = await appel("POST", "/admin/cles-plateforme", jAdm, { nom: "Banc refusé" });
verifier("un administrateur simple ne crée pas de clé", r.s === 403, r);
r = await appel("POST", "/admin/cles-plateforme", jSup, { nom: "Banc administration" });
const cle = r.d?.secret, cleId = r.d?.cle?.id;
verifier("le super-admin crée une clé, montrée une fois", r.s === 201 && cle?.startsWith("ak_plat_"), r);
r = await appel("GET", "/admin/cles-plateforme", jSup);
verifier("la liste ne rend jamais la clé entière", r.s === 200 && !JSON.stringify(r.d).includes(cle), r.s);
const enBase = await prisma.clePlateforme.findUnique({ where: { id: cleId } });
verifier("la base ne garde que l'empreinte", enBase.empreinte === crypto.createHash("sha256").update(cle).digest("hex"), enBase);

// ── Les refus ───────────────────────────────────────────────────────────────
const avis = (corps, c = cle) => appel("POST", "/v1/case-updates", c, corps);
const enTete = { organisation_id: org.idCompany, unit_id: unite.idAgence, service_id: courrier.idService };
const base = { to: NUMEROS[2], event: "taken_over", header: enTete };
verifier("sans clé : 401", (await avis(base, null)).d?.error?.code === "API_KEY_MISSING");
verifier("clé inconnue : 401", (await avis(base, "ak_plat_faux")).d?.error?.code === "API_KEY_INVALID");
verifier("sans en-tête : 422", (await avis({ to: NUMEROS[2], event: "taken_over" })).s === 422);
verifier("en-tête incomplet : 422", (await avis({ ...base, header: { organisation_id: org.idCompany } })).s === 422);
verifier("en-tête ET agent : 422", (await avis({ ...base, agent: NUMEROS[3] })).s === 422);
verifier("unité d'une autre organisation : 422", (await avis({ ...base, header: { ...enTete, unit_id: uniteB.idAgence } })).s === 422);
verifier("service d'une autre organisation : 422", (await avis({ ...base, header: { ...enTete, service_id: serviceB.idService } })).s === 422);
verifier("transfert sans destination : 422", (await avis({ ...base, event: "transferred" })).s === 422);
verifier("transfert vers une autre organisation : 422", (await avis({ ...base, event: "transferred", transfer_to: { service_id: serviceB.idService } })).s === 422);
verifier("transfert vers le même service : 422", (await avis({ ...base, event: "transferred", transfer_to: { service_id: courrier.idService } })).s === 422);
verifier("pièce manquante sans pièce : 422", (await avis({ ...base, event: "document_missing" })).s === 422);
verifier("champ inconnu refusé : 422", (await avis({ ...base, handled_by: "Agent Secret" })).s === 422);
verifier("numéro inconnu : 404", (await avis({ ...base, to: "00000000" })).s === 404);
verifier("agent sans service : 422", (await avis({ to: NUMEROS[2], event: "taken_over", agent: NUMEROS[4] })).d?.error?.code === "AGENT_WITHOUT_SERVICE");
verifier("aucun refus ne laisse de trace", (await prisma.dossierAvis.count({ where: { userId: usager.id } })) === 0);

// ── Les trois avis, et leur livraison en direct ─────────────────────────────
r = await appel("POST", "/auth/login", null, { identifier: NUMEROS[2], password: MDP, deviceId: "banc-dossier-mob-0001", typeDevice: 1 });
const jUsager = r.d?.accessToken ?? r.d?.data?.accessToken;
const recus = [];
const ws = new WebSocket(`${WS}?token=${jUsager}`);
await new Promise((res, rej) => {
  ws.on("message", (m) => { const t = JSON.parse(m); recus.push(t); if (t.type === "ready") res(); });
  ws.on("error", rej);
  setTimeout(() => rej(new Error("ws muet")), 8000);
});
const attendre = async (cond, ms = 4000) => { const t = Date.now(); while (!cond() && Date.now() - t < ms) await new Promise((x) => setTimeout(x, 50)); return cond(); };

r = await avis({ ...base, header: undefined, agent: NUMEROS[3], case_reference: "2026-0451", client_reference: "etat-1" });
const idMsg = r.d?.messages?.[0]?.id;
verifier("pris en charge, remonté depuis l'agent", r.s === 200 && !!idMsg && r.d.header.unit === "Délégation du Centre", r);
let m = await prisma.message.findUnique({ where: { id: idMsg } });
verifier("l'en-tête porte organisation, unité, service et dossier", ["Banc ministère A", "Délégation du Centre", "Courrier (1)", "2026-0451"].every((x) => m.content.includes(x)), m.content);
verifier("dans la langue de la personne", m.content.includes("Your file is now being handled"), m.content);
verifier("jamais le nom de la personne qui traite", !m.content.includes("Agent Secret") && !JSON.stringify(r.d).includes("Agent"), m.content);
verifier("livré en direct", await attendre(() => recus.some((t) => t.type === "message" && t.message?.id === idMsg)), recus.map((t) => t.type));
r = await avis({ ...base, header: undefined, agent: NUMEROS[3], case_reference: "2026-0451", client_reference: "etat-1" });
verifier("la même référence ne renvoie pas un second message", r.d?.duplicate === true && r.d.messages[0].id === idMsg, r);
const enRafale = await Promise.all(Array.from({ length: 6 }, () => avis({ ...base, client_reference: "rafale" })));
verifier("six appels simultanés, un seul message", (await prisma.dossierAvis.count({ where: { cleId, idClient: "rafale" } })) === 1 && enRafale.every((x) => [200, 409].includes(x.s)), enRafale.map((x) => x.s));
r = await avis({ ...base, event: "transferred", transfer_to: { service_id: visas.idService } });
m = await prisma.message.findUnique({ where: { id: r.d?.messages?.[0]?.id } });
verifier("transféré du service X au service Y", m?.content.includes("from the Courrier (1) department to the Visas department"), m?.content);
r = await avis({ ...base, event: "document_missing", missing_document: "acte de naissance [original]" });
m = await prisma.message.findUnique({ where: { id: r.d?.messages?.[0]?.id } });
verifier("pièce manquante, texte tapé par l'agent", m?.content.includes("acte de naissance (original)"), m?.content);

// ── Un canal à sens unique ──────────────────────────────────────────────────
const lien = await prisma.organisationEmetteur.findMany({ where: { idCompany: org.idCompany }, include: { user: true } });
verifier("un seul compte par organisation, hors de ses agents", lien.length === 1 && lien[0].user.typeCompte === 7 && lien[0].user.idCompany === null, lien);
r = await appel("GET", "/conversations", jUsager);
const conv = (r.d?.conversations ?? r.d?.data ?? r.d ?? []).find?.((c) => c.id === m.convId);
verifier("la liste annonce un fil sans réponse, avec son badge", conv?.officiel === true && conv?.badge?.type === "organisation", conv);
r = await appel("POST", `/conversations/${m.convId}/messages`, jUsager, { type: "TEXT", content: "Bonjour ?" });
verifier("répondre par l'API est refusé", r.s >= 400 && r.s < 500, r);
ws.send(JSON.stringify({ type: "send", convId: m.convId, content: "Bonjour ?", messageType: "TEXT", tempId: "t1" }));
verifier("répondre en direct est refusé", await attendre(() => recus.some((t) => t.code === "COMPTE_OFFICIEL")), recus.slice(-3));
r = await appel("GET", `/users/search?q=${lien[0].user.publicNumber}`, jUsager);
verifier("le compte ne se trouve pas par la recherche", !JSON.stringify(r.d).includes(lien[0].userId), r);
await prisma.company.update({ where: { idCompany: org.idCompany }, data: { libelle: "Banc ministère A bis" } });
await avis(base);
verifier("l'organisation renommée, son compte suit", (await prisma.user.findUnique({ where: { id: lien[0].userId } })).nom === "Banc ministère A bis");

// ── La console ──────────────────────────────────────────────────────────────
r = await appel("GET", "/admin/dossiers", jAdm);
verifier("la console liste les avis envoyés", r.s === 200 && r.d.items.some((a) => a.evenement === "piece_manquante" && a.destinataire.numero === NUMEROS[2] && a.envoye), r);
r = await appel("DELETE", `/admin/cles-plateforme/${cleId}`, jSup);
verifier("une clé révoquée ne passe plus", r.s === 200 && (await avis(base)).s === 401, r);

// ── Le code de sécurité vient du compte officiel ────────────────────────────
const officiel = await prisma.user.findFirst({ where: { typeCompte: 5, isDelete: false }, orderBy: { createdAt: "asc" } })
  ?? await prisma.user.create({ data: { typeCompte: 5, nom: "Alanya Work", pseudo: "alanyawork", publicNumber: "99030099" } });
const compteEns = await prisma.user.create({ data: { typeCompte: 6, nom: "Banc enseigne", pseudo: "Banc enseigne", publicNumber: `9903${Date.now() % 10000}`.padEnd(8, "0") } });
const ens = await prisma.developerAccount.create({ data: { userId: compteEns.id, proprietaireId: agent.id, nom: "Banc enseigne", statut: "active" } });
const brute = `ak_live_${crypto.randomBytes(24).toString("hex")}`;
await prisma.apiKey.create({ data: { developerId: ens.id, keyHash: crypto.createHash("sha256").update(brute).digest("hex"), prefix: brute.slice(0, 12), name: "banc" } });
verifier("une clé d'enseigne n'ouvre pas le suivi de dossier", (await avis(base, brute)).s === 401);
recus.length = 0;
r = await appel("POST", "/v1/verifications", brute, { purpose: "auth_2fa", to: NUMEROS[2], channel: "alanya" });
verifier("le code est émis", r.s === 200 && !/\d{6}\b/.test(JSON.stringify({ ...r.d, to: "", id: "", expiration_timestamp: "" })), r);
await attendre(() => recus.some((t) => t.type === "message"));
const code = recus.find((t) => t.type === "message")?.message;
verifier("il arrive en direct, du compte officiel", code?.senderId === officiel.id && /^\d{6}\n/.test(code.content), code);
verifier("il dit pour qui, dans la langue de la personne", code?.content.includes("code for Banc enseigne"), code?.content);
const cc = await prisma.conversation.findUnique({ where: { id: code.convId } });
verifier("l'aperçu de la liste ne montre pas le code", cc.lastMessage === "Verification code", cc.lastMessage);
r = await appel("POST", "/v1/verifications/check", brute, { purpose: "auth_2fa", to: NUMEROS[2], code: code.content.slice(0, 6) });
verifier("le code reçu est accepté", r.s === 200, r);

ws.close();
await nettoyer();
await prisma.$disconnect();
console.log(`\n${ok} réussis, ${ko} échoués`);
process.exit(ko ? 1 : 0);
