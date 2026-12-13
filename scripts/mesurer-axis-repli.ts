#!/usr/bin/env bun
/**
 * Comparaison descriptive d'AXIS classique et sur repli. À la racine, lancer
 * bun scripts/mesurer-axis-repli.ts [--exploration]. Aucune optimisation.
 * Bougies spot Binance publiques, BTC aligné exactement sur chaque ouverture.
 * Données brutes en cache local ignoré par Git, sans clé ni compte.
 */
import { empreinte, exploration, mesurerEtats, seriesAxis } from "./mesurer-axis-bougies";
import type { Candle } from "../packages/types/src/index";
import { computeIndicator } from "../packages/indicators/src/engine";
import { stratAxis } from "../packages/indicators/src/strategy/stratAxis";

const vide = () => ({ achats: 0, hausses: 0, ventes: 0, baisses: 0, positions: 0, gagnantes: 0 });
function mesurer(c: Candle[], refClose: number[], repliConfirme: boolean) {
  const etat = computeIndicator(stratAxis, c, {repliConfirme}, {refClose}, "4h").series.etat!;
  const { positions, ...signaux } = mesurerEtats(c, etat);
  return { ...signaux, positions: positions.length, gagnantes: positions.filter(p => p.net > 0).length };
}

const resultats = [];
for await (const { actif, serie, ref } of seriesAxis()) {
  resultats.push({actif, classique: mesurer(serie, ref, false), repli: mesurer(serie, ref, true)});
}
const pct = (n: number, total: number) => total ? (100 * n / total).toFixed(2) + "%" : "—";
for (const [nom, groupe] of Object.entries(exploration ? { exploration: resultats } :
    { A: resultats.slice(0, 8), B: resultats.slice(8), ensemble: resultats })) {
  for (const mode of ["classique", "repli"] as const) {
    const s = vide();
    for (const r of groupe) for (const cle of Object.keys(s) as (keyof typeof s)[]) s[cle] += r[mode][cle];
    console.log(nom, mode, JSON.stringify(s), pct(s.hausses, s.achats), pct(s.baisses, s.ventes), pct(s.gagnantes, s.positions));
  }
}
console.log("SHA-256 des séries", empreinte.digest("hex"));
if (process.argv.includes("--detail")) console.log(JSON.stringify(resultats, null, 2));
