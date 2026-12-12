#!/usr/bin/env bun
/**
 * Comparaison descriptive d'AXIS classique et sur repli. À la racine, lancer
 * bun scripts/mesurer-axis-repli.ts [--exploration]. Aucune optimisation.
 * Bougies spot Binance publiques, BTC aligné exactement sur chaque ouverture.
 * Données brutes en cache local ignoré par Git, sans clé ni compte.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { Candle } from "../packages/types/src/index";
import { computeIndicator } from "../packages/indicators/src/engine";
import { stratAxis } from "../packages/indicators/src/strategy/stratAxis";

const exploration = process.argv.includes("--exploration");
const pas = 4 * 3_600_000;
const debut = Date.UTC(exploration ? 2020 : 2023, 6, 1);
const mesure = Date.UTC(exploration ? 2021 : 2024, 0, 1);
const fin = exploration ? Date.UTC(2024, 0, 1) : Date.UTC(2026, 11, 1);
const cache = "scripts/.cache-klines/precision";
const horizon = 12;
const cout = 0.0014;
const groupeA = ["BTC", "ETH", "SOL", "XRP", "BNB", "ADA", "LINK", "DOGE"];
const groupeB = ["LTC", "UNI", "ATOM", "AVAX", "NEAR", "AAVE", "DOT", "ETC"];

async function bougies(actif: string): Promise<Candle[]> {
  const symbol = actif + "USDT";
  const chemin = `${cache}/${symbol}-${new Date(fin).getUTCFullYear()}.json`;
  let lignes: Array<Array<number | string>> = [];
  let nouveau = false;
  try {
    lignes = JSON.parse(await readFile(chemin, "utf8"));
  } catch (erreur) {
    if ((erreur as NodeJS.ErrnoException).code !== "ENOENT") throw erreur;
    nouveau = true;
    for (let t = debut; t < fin;) {
      const url = new URL("https://api.binance.com/api/v3/klines");
      url.search = new URLSearchParams({symbol, interval: "4h", startTime: String(t), endTime: String(fin - 1), limit: "1000"}).toString();
      const r = await fetch(url, {signal: AbortSignal.timeout(30_000)});
      if (!r.ok) throw new Error(`${symbol} HTTP ${r.status}`);
      const page = await r.json();
      if (!Array.isArray(page) || !page.length || !(page.at(-1)[0] >= t)) throw new Error(symbol);
      lignes.push(...page);
      t = Number(page.at(-1)[0]) + pas;
      await Bun.sleep(180);
    }
  }
  const serie = lignes.map(([t, o, h, l, c, v, finBarre, , , achat], i) => {
    const [time, open, high, low, close, volume, buyVolume] = [t, o, h, l, c, v, achat].map(Number);
    // Quelques anciennes bougies ont une dernière transaction avant la fin du créneau.
    // Contrôler la continuité des ouvertures, sans inventer de prix.
    if (![time, open, high, low, close, volume, buyVolume, finBarre].every(Number.isFinite) ||
        low <= 0 || low > Math.min(open, close) || high < Math.max(open, close) ||
        volume < 0 || buyVolume < 0 || buyVolume > volume || Number(finBarre) < time || Number(finBarre) >= time + pas ||
        time < debut || time >= fin || (i && time !== Number(lignes[i - 1][0]) + pas)) {
      throw new Error(`${symbol} · bougie invalide ou manquante à la ligne ${i + 1}`);
    }
    return {time, open, high, low, close, volume, buyVolume, sellVolume: volume - buyVolume, closed: true};
  });
  // SOL n'était pas encore coté au début de l'amorce exploratoire.
  if ((serie[0]?.time !== debut && !(exploration && actif === "SOL")) ||
      serie.at(-1)?.time !== fin - pas || serie[0].time > mesure - 300 * pas) throw new Error(symbol + " incomplet");
  if (nouveau) await writeFile(chemin, JSON.stringify(lignes));
  return serie;
}

const vide = () => ({ achats: 0, hausses: 0, ventes: 0, baisses: 0, positions: 0, gagnantes: 0 });
function mesurer(c: Candle[], refClose: number[], repliConfirme: boolean) {
  const etat = computeIndicator(stratAxis, c, {repliConfirme}, {refClose}, "4h").series.etat!;
  const bilan = vide();
  let entree: number | undefined;
  for (let i = 1; i + 1 < c.length; i++) {
    if (c[i].time < mesure || etat[i] === etat[i - 1] || etat[i - 1] == null || etat[i] == null) continue;
    const achat = etat[i] === 1;
    const prix = c[i + 1].open;
    // La dernière des douze bougies est incluse. Exclure les horizons tronqués.
    if (i + horizon < c.length) {
      const variation = c[i + horizon].close / prix - 1;
      if (achat) {
        bilan.achats++;
        if (variation > cout) bilan.hausses++;
      } else {
        bilan.ventes++;
        if (variation < -cout) bilan.baisses++;
      }
    }
    if (achat) entree = prix;
    else if (entree !== undefined) {
      bilan.positions++;
      if (prix / entree - 1 > cout) bilan.gagnantes++;
      entree = undefined;
    }
  }
  return bilan;
}

await mkdir(cache, {recursive: true});
const btc = new Map((await bougies("BTC")).map(b => [b.time, b.close]));
const resultats = [];
const empreinte = createHash("sha256");
for (const actif of exploration ? groupeA : [...groupeA, ...groupeB]) {
  const serie = await bougies(actif);
  const ref = serie.map(b => btc.get(b.time)!);
  if (ref.some(x => !Number.isFinite(x))) throw new Error("Référence incomplète");
  empreinte.update(actif).update(JSON.stringify(serie));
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
