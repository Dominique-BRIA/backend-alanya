/**
 * BANC DE LA RÈGLE « QUEL LOGO MAINTENANT ? » (10/12/2026) — sans base.
 *
 *   node scripts/logos-site-banc.ts
 */
import { logoEnVigueur } from "../src/lib/logos-site-regles.ts";

let echecs = 0;
function verifier(nom: string, obtenu: unknown, attendu: unknown) {
  const a = JSON.stringify(obtenu);
  const b = JSON.stringify(attendu);
  if (a === b) console.log(`  ✓ ${nom}`);
  else {
    echecs++;
    console.log(`  ✗ ${nom}\n      obtenu  ${a}\n      attendu ${b}`);
  }
}

const j = (mois: number, jour: number) => new Date(Date.UTC(2026, mois - 1, jour));
const ligne = (nom: string, o: { actif?: boolean; debut?: Date; fin?: Date; maj?: Date } = {}) => ({
  fichier: `${nom}.webp`, nom, actif: o.actif ?? false, debut: o.debut ?? null, fin: o.fin ?? null, majLe: o.maj ?? j(1, 1),
});
const noel = ligne("noel", { debut: j(12, 20), fin: j(12, 27) });
const nouvelAn = ligne("nouvel-an", { debut: j(12, 31), fin: j(1, 3 + 365) });

verifier("aucun logo : le logo habituel", logoEnVigueur([], j(12, 10)), { logo: null, prochainChangement: null });
verifier("avant Noël : rien, changement le 20/12", logoEnVigueur([noel], j(12, 10)), { logo: null, prochainChangement: j(12, 20) });
verifier("pendant Noël : Noël jusqu'au 27/12", logoEnVigueur([noel, nouvelAn], j(12, 22)), { logo: { fichier: "noel.webp", nom: "noel" }, prochainChangement: j(12, 27) });
verifier("après Noël : rien jusqu'au 31/12", logoEnVigueur([noel, nouvelAn], j(12, 28)), { logo: null, prochainChangement: j(12, 31) });
verifier(
  "un logo activé à la main passe avant tout, sans échéance",
  logoEnVigueur([noel, ligne("20-mai", { actif: true })], j(12, 22)),
  { logo: { fichier: "20-mai.webp", nom: "20-mai" }, prochainChangement: null },
);
verifier(
  "deux logos activés : le plus récemment modifié",
  logoEnVigueur([ligne("a", { actif: true, maj: j(1, 1) }), ligne("b", { actif: true, maj: j(2, 1) })], j(3, 1)).logo,
  { fichier: "b.webp", nom: "b" },
);
verifier(
  "deux périodes qui se chevauchent : celle qui a commencé le plus tard",
  logoEnVigueur([ligne("long", { debut: j(12, 1) }), noel], j(12, 22)).logo,
  { fichier: "noel.webp", nom: "noel" },
);
verifier("sans date de fin : reste affiché", logoEnVigueur([ligne("long", { debut: j(12, 1) })], j(12, 30)).logo, { fichier: "long.webp", nom: "long" });

console.log(echecs === 0 ? "\nTout est vert." : `\n${echecs} échec(s).`);
process.exit(echecs === 0 ? 0 : 1);
