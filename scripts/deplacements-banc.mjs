// Banc d'essai — le suivi en direct sur une carte (réunion du 30/12/2026, A11).
//
// ⚠️ BASE D'ESSAI SEULEMENT : crée et efface les comptes 990500xx.
//
// Usage : DATABASE_URL=… API_URL=http://localhost:3020 WS_URL=ws://localhost:3021 \
//         node scripts/deplacements-banc.mjs
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import WebSocket from "ws";

if (!/@(127\.0\.0\.1|localhost):/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Base locale exigée");
  process.exit(1);
}
const API = process.env.API_URL ?? "http://localhost:3020";
const WS = process.env.WS_URL ?? "ws://localhost:3021";
const MDP = "Banc-deplacements-2026";
const prisma = new PrismaClient();
let ok = 0, ko = 0;
const verifier = (nom, cond, detail) => {
  if (cond) ok++; else ko++;
  console.log(`${cond ? "ok " : "KO "} ${nom}${cond ? "" : " " + JSON.stringify(detail)?.slice(0, 600)}`);
};
let ip = 1;
async function appel(m, chemin, jeton, corps) {
  const r = await fetch(`${API}/api${chemin}`, {
    method: m,
    headers: { "Content-Type": "application/json", "X-Forwarded-For": `10.7.0.${ip++ % 250}`, ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}) },
    body: corps === undefined ? undefined : JSON.stringify(corps),
  });
  return { s: r.status, d: await r.json().catch(() => null), code: null };
}
const code = (r) => r.d?.code ?? r.d?.error?.code;
const NUMEROS = ["99050001", "99050002", "99050003", "99050004", "99050005", "99050006"];
const nettoyer = async () => {
  await prisma.user.deleteMany({ where: { publicNumber: { in: NUMEROS } } });
  await prisma.company.deleteMany({ where: { libelle: "Banc déplacements" } });
};
await nettoyer();
const hash = await bcrypt.hash(MDP, 4);
const org = await prisma.company.create({ data: { libelle: "Banc déplacements" } });
const creer = (i, nom, plus) => prisma.user.create({ data: { publicNumber: NUMEROS[i], nom, pseudo: nom, passwordHash: hash, ...plus } });
const sup = await creer(0, "Super banc", { roleAdmin: 2 });
const commandement = await creer(1, "Commandement banc", { roleAdmin: 1 });
await creer(2, "Autre suiveur banc", { roleAdmin: 1 });
const agent = await creer(3, "Agent banc", { typeCompte: 2, idCompany: org.idCompany });
await creer(4, "Particulier banc");
const agent2 = await creer(5, "Second agent banc", { typeCompte: 2, idCompany: org.idCompany });
const admin = async (n) => (await appel("POST", "/admin/auth/login", null, { email: n, password: MDP })).d?.accessToken;
const entrer = async (n) => {
  const r = await appel("POST", "/auth/login", null, { identifier: n, password: MDP, deviceId: `banc-depl-${n}`, typeDevice: 1 });
  return r.d?.accessToken ?? r.d?.data?.accessToken;
};
const [jSup, jCom0, jAgent, jAgent2] = [await admin(NUMEROS[0]), await admin(NUMEROS[1]), await entrer(NUMEROS[3]), await entrer(NUMEROS[5])];
const suivre = (j, numero = NUMEROS[3], motif = "Mission du jour") => appel("POST", "/admin/deplacements", j, { numero, motif });
const relever = (lat, lon, le = new Date()) => appel("POST", "/geo", jAgent, { lat, lon, collectedAt: le.toISOString() });

// ── La fonction ─────────────────────────────────────────────────────────────
verifier("un administrateur sans la fonction : refusé", (await suivre(jCom0)).s === 403);
verifier("même le super-admin : refusé", (await suivre(jSup)).s === 403);
let r = await appel("PUT", `/admin/users/${commandement.id}/fonctions`, jSup, { fonctions: ["deplacements.suivre", "acces.limite"] });
verifier("le super-admin donne la fonction", r.s === 200, r);
r = await appel("PUT", `/admin/users/${sup.id}/fonctions`, jSup, { fonctions: ["deplacements.suivre"] });
verifier("mais pas à lui-même", r.s === 403, r);
const jCom = await admin(NUMEROS[1]);
r = await appel("GET", "/admin/me", jCom);
verifier("le compte dédié ne voit que cela", JSON.stringify(r.d).includes("deplacements.suivre") && !JSON.stringify(r.d).includes("users.read"), r);

// ── L'accord de la personne ─────────────────────────────────────────────────
verifier("sans motif : refusé", code(await suivre(jCom, NUMEROS[3], "")) === "MOTIF_REQUIS");
verifier("un numéro inconnu : 404", (await suivre(jCom, "00000000")).s === 404);
verifier("un particulier ne se suit pas", code(await suivre(jCom, NUMEROS[4])) === "SANS_ORGANISATION");
verifier("pas de réponse de la personne : refusé", code(await suivre(jCom)) === "SANS_REPONSE");
await appel("POST", "/geo/consentement", jAgent, { accepte: false });
verifier("la personne a dit non : refusé", code(await suivre(jCom)) === "SUIVI_REFUSE");
await appel("POST", "/geo/consentement", jAgent, { accepte: true });
verifier("un accord d'avant le direct ne suffit pas", code(await suivre(jCom)) === "DIRECT_NON_ACCEPTE");
await appel("POST", "/geo/consentement", jAgent, { accepte: true, version: 2 });
verifier("aucun refus n'a ouvert de suivi", (await prisma.suiviDirect.count({ where: { cibleId: agent.id } })) === 0);

// ── Le direct ───────────────────────────────────────────────────────────────
const ws = new WebSocket(`${WS}?token=${jAgent}`);
const trames = [];
await new Promise((res, rej) => {
  ws.on("message", (m) => { const t = JSON.parse(m); trames.push(t); if (t.type === "ready") res(); });
  ws.on("error", rej);
  setTimeout(() => rej(new Error("ws muet")), 8000);
});
const attendre = async (cond, ms = 4000) => { const t = Date.now(); while (!cond() && Date.now() - t < ms) await new Promise((x) => setTimeout(x, 50)); return cond(); };
const hier = new Date(Date.now() - 20 * 3_600_000);
await relever(3.8480325, 11.5020752, hier);
await relever(3.85, 11.51, new Date(hier.getTime() + 600_000));
r = await relever(3.866, 11.516);
verifier("personne ne regarde : le téléphone reste au rythme normal", r.d?.direct?.actif === false, r);
r = await suivre(jCom);
const id = r.d?.id;
verifier("le suivi s'ouvre", r.s === 201 && r.d.personne.organisation === "Banc déplacements", r);
verifier("le téléphone est prévenu aussitôt", await attendre(() => trames.some((t) => t.type === "geo_direct" && t.actif === true)), trames);
r = await appel("GET", "/geo", jAgent);
verifier("il peut aussi le demander", r.d?.direct?.actif === true && r.d.direct.intervalleSec === 20, r);
r = await appel("GET", `/admin/deplacements/${id}`, jCom);
verifier("à l'ouverture : la dernière position, sans le passé", r.d?.positions?.length === 1 && r.d.positions[0].lat === 3.866, r);
let curseur = r.d.curseur;
r = await relever(3.8665, 11.5165);
verifier("chaque relevé redit au téléphone qu'il est suivi", r.d?.direct?.actif === true);
await relever(3.86, 11.514, new Date(Date.now() - 1_800_000));
r = await appel("GET", `/admin/deplacements/${id}?curseur=${curseur}`, jCom);
verifier("les nouveaux relevés arrivent, retardataire compris et à sa place", r.d?.positions?.length === 2 && r.d.positions[0].lat === 3.86, r);
curseur = r.d.curseur;
r = await appel("GET", `/admin/deplacements/${id}?curseur=${curseur}`, jCom);
verifier("rien de neuf : rien", r.d?.positions?.length === 0 && r.d.curseur === curseur, r);

r = await appel("GET", `/admin/deplacements/${id}`, jCom);
verifier("rechargée, la carte retrouve le tracé depuis le début du suivi", r.d?.positions?.length === 1 && r.d.positions[0].lat === 3.8665 && r.d.curseur < curseur + "~", r);

// ── Le trajet ───────────────────────────────────────────────────────────────
const periode = (du, au) => `du=${encodeURIComponent(du.toISOString())}&au=${encodeURIComponent(au.toISOString())}`;
r = await appel("GET", `/admin/deplacements/${id}/trajet?${periode(new Date(Date.now() - 86_400_000), new Date())}`, jCom);
verifier("le trajet d'une période, dans l'ordre", r.d?.positions?.length === 5 && r.d.positions.every((p, i, t) => i === 0 || t[i - 1].le <= p.le) && r.d.incomplet === false, r);
verifier("plus de 31 jours : refusé", (await appel("GET", `/admin/deplacements/${id}/trajet?${periode(new Date(Date.now() - 40 * 86_400_000), new Date())}`, jCom)).s === 400);

// ── Chacun ses suivis ───────────────────────────────────────────────────────
await appel("PUT", `/admin/users/${(await prisma.user.findUnique({ where: { publicNumber: NUMEROS[2] } })).id}/fonctions`, jSup, { fonctions: ["deplacements.suivre"] });
const jAutre = await admin(NUMEROS[2]);
verifier("un autre suiveur ne lit pas ce suivi", (await appel("GET", `/admin/deplacements/${id}`, jAutre)).s === 404);
verifier("ni son trajet", (await appel("GET", `/admin/deplacements/${id}/trajet?${periode(hier, new Date())}`, jAutre)).s === 404);
r = await appel("GET", "/admin/deplacements", jAutre);
verifier("ni son journal", r.s === 200 && !r.d.items.some((x) => x.id === id), r);
r = await appel("GET", "/admin/deplacements", jSup);
verifier("le super-admin lit le journal, motif compris, sans position", r.d?.items?.some((x) => x.id === id && x.motif === "Mission du jour" && x.enCours && !x.aMoi) && !JSON.stringify(r.d).includes("3.86"), r);
verifier("mais pas la carte", (await appel("GET", `/admin/deplacements/${id}`, jSup)).s === 403);
verifier("l'ouverture est au journal d'audit", (await prisma.gestionAudit.count({ where: { admin: `user:${commandement.id}`, cibleType: "deplacement", cibleId: NUMEROS[3], statutHttp: 201 } })) >= 1);

// ── La fin ──────────────────────────────────────────────────────────────────
await prisma.suiviDirect.update({ where: { id }, data: { dernierSigne: new Date(Date.now() - 90_000) } });
r = await relever(3.867, 11.517);
verifier("carte fermée sans prévenir : le direct s'arrête seul", r.d?.direct?.actif === false, r);
trames.length = 0;
await appel("GET", `/admin/deplacements/${id}?curseur=${curseur}`, jCom);
verifier("la carte revient : le téléphone le réaffiche", await attendre(() => trames.some((t) => t.type === "geo_direct" && t.actif)), trames);
trames.length = 0;
await appel("POST", "/geo/consentement", jAgent, { accepte: false });
r = await appel("GET", `/admin/deplacements/${id}?curseur=${curseur}`, jCom);
verifier("la personne coupe : la carte ne reçoit plus rien", r.s === 410 && !r.d.positions, r);
verifier("ni le trajet passé", (await appel("GET", `/admin/deplacements/${id}/trajet?${periode(hier, new Date())}`, jCom)).s === 410);
verifier("et son téléphone revient au rythme normal", await attendre(() => trames.some((t) => t.type === "geo_direct" && t.actif === false)), trames);
await appel("POST", "/geo/consentement", jAgent, { accepte: true, version: 2 });
r = await suivre(jCom);
await appel("POST", "/geo/consentement", jAgent2, { accepte: true, version: 2 });
const deux = await suivre(jCom, NUMEROS[5]);
verifier("plusieurs personnes à la fois", deux.s === 201 && (await prisma.suiviDirect.count({ where: { cibleId: agent2.id, fin: null } })) === 1, deux);
trames.length = 0;
const fin = await appel("DELETE", `/admin/deplacements/${r.d.id}`, jCom);
verifier("arrêter le suivi prévient le téléphone", fin.s === 200 && (await attendre(() => trames.some((t) => t.type === "geo_direct" && t.actif === false))), [fin, trames]);
await prisma.user.update({ where: { id: agent2.id }, data: { idCompany: null } });
verifier("la personne quitte l'organisation : plus de suivi", (await appel("GET", `/admin/deplacements/${deux.d.id}`, jCom)).s === 409);

ws.close();
await nettoyer();
console.log(`\n${ok} réussis, ${ko} échoués`);
await prisma.$disconnect();
process.exit(ko ? 1 : 0);
