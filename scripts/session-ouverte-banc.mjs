// Banc de la règle « la session est-elle encore ouverte ? » (10/12/2026) — sans base.
//   node scripts/session-ouverte-banc.mjs
import { chaineOuverte } from "../src/lib/session-ouverte.mjs";
let echecs = 0;
const v = (nom, obtenu, attendu) => { if (obtenu === attendu) console.log(`  ✓ ${nom}`); else { echecs++; console.log(`  ✗ ${nom} (obtenu ${obtenu})`); } };
const t = new Date();
v("session vivante", chaineOuverte([{ revoked: false }]), true);
v("ligne introuvable : on ne coupe pas", chaineOuverte([null]), true);
v("rotation puis session vivante", chaineOuverte([{ revoked: true, rotatedAt: t, remplacePar: "h" }, { revoked: false }]), true);
v("rotation puis successeur révoqué (éviction)", chaineOuverte([{ revoked: true, rotatedAt: t, remplacePar: "h" }, { revoked: true, revokedReason: "evicted" }]), false);
v("révoquée sans rotation (déconnexion, nouveau mot de passe)", chaineOuverte([{ revoked: true }]), false);
v("révoquée avec raison", chaineOuverte([{ revoked: true, revokedReason: "revoked" }]), false);
v("rotation sans successeur connu : on ne coupe pas", chaineOuverte([{ revoked: true, rotatedAt: t }]), true);
v("deux rotations puis vivante", chaineOuverte([{ revoked: true, rotatedAt: t, remplacePar: "a" }, { revoked: true, rotatedAt: t, remplacePar: "b" }, { revoked: false }]), true);
console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est vert.");
process.exit(echecs ? 1 : 0);
