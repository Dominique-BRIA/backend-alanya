// Banc d'essai — blocage et effacement à distance (réunion du 30/12/2026).
//
// ⚠️ BASE D'ESSAI SEULEMENT : crée et efface les comptes 990200xx.
//
// Usage : DATABASE_URL=… API_URL=http://localhost:3020 WS_URL=ws://localhost:3021 \
//         CLE_SERVICE_COMPTES=<celle du serveur> node scripts/blocage-banc.mjs
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import WebSocket from "ws";

if (!/@(127\.0\.0\.1|localhost):/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Base locale exigée");
  process.exit(1);
}
const API = process.env.API_URL ?? "http://localhost:3020";
const WS = process.env.WS_URL ?? "ws://localhost:3021";
const CLE = process.env.CLE_SERVICE_COMPTES ?? "";
const MDP = "Banc-blocage-2026";
const TEL = "mob-banc-blocage-0001";
const NAV = "banc-blocage-navigateur-0001";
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
    headers: { "Content-Type": "application/json", "X-Forwarded-For": `10.8.0.${ip++ % 250}`, ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}), ...entetes },
    body: corps === undefined ? undefined : JSON.stringify(corps),
  });
  return { s: r.status, d: await r.json().catch(() => null) };
}
const NUMEROS = ["99020001", "99020002", "99020003"];
const nettoyer = async () => {
  await prisma.user.deleteMany({ where: { publicNumber: { in: NUMEROS } } });
  await prisma.company.deleteMany({ where: { libelle: { startsWith: "Banc blocage" } } });
};
await nettoyer();
const hash = await bcrypt.hash(MDP, 4);
const org = await prisma.company.create({ data: { libelle: "Banc blocage A" } });
const autre = await prisma.company.create({ data: { libelle: "Banc blocage B" } });
const creer = (i, plus) => prisma.user.create({ data: { publicNumber: NUMEROS[i], nom: `Blocage ${i}`, pseudo: `Blocage ${i}`, passwordHash: hash, ...plus } });
await creer(0, { roleAdmin: 2 });
const cible = await creer(1, {});
const membre = await creer(2, { idCompany: org.idCompany });
const jSup = (await appel("POST", "/admin/auth/login", null, { email: NUMEROS[0], password: MDP })).d?.accessToken;

const entrer = (n, deviceId, typeDevice) => appel("POST", "/auth/login", null, { identifier: n, password: MDP, deviceId, typeDevice });
const ouvrir = (jeton) =>
  new Promise((r) => {
    const ws = new WebSocket(`${WS}?token=${jeton}`);
    const o = { ws, recus: [], ferme: null };
    ws.on("message", (m) => {
      const t = JSON.parse(m);
      o.recus.push(t);
      if (t.type === "ready") r(o);
    });
    ws.on("close", (c) => { o.ferme = c; r(o); });
    ws.on("error", () => r(o));
  });
const dors = (ms) => new Promise((r) => setTimeout(r, ms));
const ordres = async (deviceId, effaces) => (await appel("POST", "/appareils/effacements", null, { deviceId, effaces })).d?.comptes;

// ── Un compte connecté sur un téléphone et un navigateur ──
const tel = await entrer(NUMEROS[1], TEL, 1);
verifier("connexion du téléphone", tel.s === 200, tel);
await prisma.appareil.create({ data: { alanyaId: cible.id, cookiesWebId: TEL, libelle: "Téléphone du banc", typeDevice: 1 } }).catch(() => {});
const nav = await entrer(NUMEROS[1], NAV, 3);
verifier("connexion du navigateur", nav.s === 200, nav);
const sTel = await ouvrir(tel.d.accessToken);
verifier("temps réel ouvert", sTel.ferme === null && sTel.recus[0]?.type === "ready", sTel.recus);
await prisma.pushDevice.create({ data: { userId: cible.id, token: "banc-blocage", platform: "ANDROID", deviceId: TEL } }).catch((e) => console.log("push:", e.message.slice(0, 80)));

const b = await appel("POST", `/admin/users/${cible.id}/effacement`, jSup, { reason: "Téléphone volé" });
verifier("bloquer et effacer", b.s === 200 && b.d.appareils.length === 2 && b.d.appareils.every((a) => a.recuLe === null), b);
await dors(2600);
verifier("annonce au téléphone, raison effacement", sTel.recus.some((t) => t.type === "session_revoked" && t.deviceId === TEL && t.raison === "effacement"), sTel.recus);
verifier("connexion en direct fermée", sTel.ferme === 4003, sTel.ferme);
verifier("plus aucune notification", (await prisma.pushDevice.count({ where: { userId: cible.id } })) === 0);
verifier("rafraîchissement refusé, code connu des anciennes applications",
  (await appel("POST", "/auth/refresh", null, { refreshToken: tel.d.refreshToken })).d?.error?.code === "SESSION_REVOQUEE");
await dors(3000);
const me = await appel("GET", "/me", tel.d.accessToken);
verifier("jeton d'accès mort", me.s === 401, me.s);
verifier("reconnexion refusée", (await entrer(NUMEROS[1], TEL, 1)).d?.error?.code === "EXCLUDED");
verifier("le téléphone relève son ordre", (await ordres(TEL))?.join() === cible.id);
verifier("un autre appareil n'a aucun ordre", (await ordres("mob-inconnu-0001"))?.length === 0);
verifier("un autre appareil ne confirme pas à sa place", (await ordres("mob-inconnu-0001", [cible.id]), (await ordres(TEL)).length === 1));
verifier("après confirmation, plus d'ordre", (await ordres(TEL, [cible.id]))?.length === 0);
const suivi = await appel("GET", `/admin/users/${cible.id}/effacement`, jSup);
verifier("la console voit un appareil confirmé sur deux", suivi.d.appareils.filter((a) => a.recuLe).length === 1, suivi.d);

// ── Réactivation ──
verifier("réactiver", (await appel("DELETE", `/admin/users/${cible.id}/ban`, jSup)).s === 200);
verifier("le navigateur éteint doit toujours effacer", (await ordres(NAV))?.length === 1);
const retour = await entrer(NUMEROS[1], "mob-banc-blocage-0002", 1);
verifier("reconnexion possible, même sur un autre téléphone", retour.s === 200, retour);
verifier("une connexion réussie lève l'ordre de cet appareil", (await entrer(NUMEROS[1], NAV, 3)).s === 200 && (await ordres(NAV)).length === 0);

// ── Le blocage simple coupe aussi tout de suite ──
const s2 = await ouvrir(retour.d.accessToken);
await appel("POST", `/admin/users/${cible.id}/ban`, jSup, { reason: "essai" });
await dors(2600);
verifier("blocage simple : connexion fermée, aucun ordre d'effacement", s2.ferme !== null && (await ordres("mob-banc-blocage-0002")).length === 0, s2.ferme);

// ── La plateforme des organisations ──
const service = (m, id, corps, cle = CLE) => appel(m, `/service/comptes/${id}/blocage`, null, corps, { "x-cle-service": cle, "x-service-auteur": "Admin du banc" });
verifier("sans clé : refusé", (await service("POST", membre.id, { organisation: org.idCompany }, "x")).s === 401);
verifier("compte d'une autre organisation : introuvable", (await service("POST", membre.id, { organisation: autre.idCompany, effacer: true })).s === 404);
verifier("compte sans organisation : introuvable", (await service("POST", cible.id, { organisation: org.idCompany })).s === 404);
await entrer(NUMEROS[2], "mob-banc-blocage-0003", 1);
const sv = await service("POST", membre.id, { organisation: org.idCompany, effacer: true, motif: "Départ" });
verifier("bloquer et effacer un membre", sv.s === 200 && sv.d.appareils[0]?.demandePar === "alanyaCenter:Admin du banc", sv);
verifier("le membre est bloqué", (await prisma.user.findUnique({ where: { id: membre.id } })).exclus === 1);
verifier("noté au journal", (await prisma.gestionAudit.count({ where: { cibleId: membre.id, action: "service.comptes.effacer" } })) === 1);
verifier("réactiver le membre", (await service("DELETE", membre.id, { organisation: org.idCompany })).s === 200 && (await prisma.user.findUnique({ where: { id: membre.id } })).exclus === 0);

await nettoyer();
await prisma.$disconnect();
console.log(`${ok} réussis, ${ko} en échec`);
process.exit(ko ? 1 : 0);
