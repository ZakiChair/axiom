/** Bougies et paramètres des comparaisons descriptives d’AXIS en 4 h. */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { Candle } from "../packages/types/src/index";

export const exploration = process.argv.includes("--exploration");
const pas = 4 * 3_600_000;
const debut = Date.UTC(exploration ? 2020 : 2023, 6, 1);
const mesure = Date.UTC(exploration ? 2021 : 2024, 0, 1);
const fin = exploration ? Date.UTC(2024, 0, 1) : Date.UTC(2026, 11, 1);
const cache = "scripts/.cache-klines/precision";
const horizon = 12;
const cout = 0.0014;
export const groupeA = ["BTC", "ETH", "SOL", "XRP", "BNB", "ADA", "LINK", "DOGE"];
export const groupeB = ["LTC", "UNI", "ATOM", "AVAX", "NEAR", "AAVE", "DOT", "ETC"];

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

export const empreinte = createHash("sha256");
export async function* seriesAxis() {
  await mkdir(cache, {recursive: true});
  const btc = new Map((await bougies("BTC")).map(b => [b.time, b.close]));
  for (const actif of exploration ? groupeA : [...groupeA, ...groupeB]) {
    const serie = await bougies(actif);
    const ref = serie.map(b => btc.get(b.time)!);
    if (ref.some(x => !Number.isFinite(x))) throw new Error("Référence incomplète");
    empreinte.update(actif).update(JSON.stringify(serie));
    yield { actif, serie, ref };
  }
}

type Position = { net: number; duree: number };

/** Signaux à 48 h et positions complètes. Entrées et sorties à l’ouverture suivante. */
export function mesurerEtats(c: Candle[], etat: Array<number | undefined>) {
  const positions: Position[] = [];
  let achats = 0, hausses = 0, ventes = 0, baisses = 0;
  let entree: number | undefined;
  for (let i = 1; i + 1 < c.length; i++) {
    if (c[i].time < mesure || etat[i] === etat[i - 1] || etat[i - 1] == null || etat[i] == null) continue;
    const prix = c[i + 1].open;
    const achat = etat[i] === 1;
    if (i + horizon < c.length) {
      const variation = c[i + horizon].close / prix - 1;
      if (achat) {
        achats++;
        if (variation > cout) hausses++;
      } else {
        ventes++;
        if (variation < -cout) baisses++;
      }
    }
    if (achat) entree = i;
    else if (entree !== undefined) {
      positions.push({ net: prix / c[entree + 1].open - 1 - cout, duree: i - entree });
      entree = undefined;
    }
  }
  return { achats, hausses, ventes, baisses, positions };
}
