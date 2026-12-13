import { computeIndicator, getIndicator } from "@axiom/indicators";
import type { Timeframe } from "@axiom/types";
import { BOUGIES_MTF, ECHELLES_MTF, mesurerEchelle, type MesureEchelle } from "./multiEchelle";
import { bougiesCloturees, KLINES_URL, parserKlines, REQ_INTERVAL_MS } from "./screenerEtage";
import { bougiesParJour } from "./screenerRegles";
import { mapPool } from "./screenerRun";

export const TAILLE_RADAR = 8;

export function pairesRadar(symboles: readonly string[]) {
  return [...new Set(symboles.filter(s => /^[\p{L}0-9]+(USDT|USDC)$/u.test(s)))].slice(0, TAILLE_RADAR);
}

export type MesureRadar = MesureEchelle & { rvol: number | null };
export type CelluleRadar = MesureRadar | "Trop court" | "En retard" | "Invalide" | "Indisponible" | "Limité";

function ligneValide(ligne: unknown, pas: number): boolean {
  if (!Array.isArray(ligne) || !Number.isSafeInteger(ligne[0]) || ligne[0] % pas !== 0 ||
      ligne[6] !== ligne[0] + pas - 1) return false;
  for (let i = 1; i <= 5; i++) {
    const v = ligne[i];
    if (!(typeof v === "number" || (typeof v === "string" && v.trim())) || !Number.isFinite(Number(v))) return false;
  }
  return true;
}

/** Une même heure de référence pour toute la matrice, même si le scan franchit une clôture. */
export function lireCellule(raw: unknown, tf: Timeframe, instant: number): CelluleRadar {
  // Comme dans EQS, écarter systématiquement la dernière bougie Binance (en formation).
  if (!Array.isArray(raw) || !raw.length) return "Indisponible";
  const pas = 86_400_000 / bougiesParJour(tf);
  const lignes = raw.slice(0, -1);
  if (!lignes.every(ligne => ligneValide(ligne, pas))) return "Invalide";
  const serie = bougiesCloturees(parserKlines(lignes, instant));
  const fin = Math.floor(instant / pas) * pas;
  if (serie.at(-1)?.time !== fin - pas) return "En retard";
  if (serie.some((c, i) => c.time !== fin - (serie.length - i) * pas || c.volume < 0 ||
    c.low <= 0 || c.low > Math.min(c.open, c.close) || c.high < Math.max(c.open, c.close))) {
    return "Invalide";
  }
  const mesures = mesurerEchelle(tf, serie);
  if (!mesures) return "Trop court";
  const def = getIndicator("relativeVolume");
  const rvol = def && computeIndicator(def, serie, { length: 20 }).series.rvol?.at(-1);
  return { ...mesures, rvol: rvol !== undefined && Number.isFinite(rvol) ? rvol : null };
}

/** Au plus trois requêtes simultanées. La cadence et les bougies sont celles du screener. */
export async function lancerRadar(
  symboles: readonly string[],
  instant: number,
  signal: AbortSignal,
  publier: (symbol: string, tf: Timeframe, cellule: CelluleRadar) => void,
  lire: (url: string, init: RequestInit) => Promise<Response> = fetch,
) {
  const cases = pairesRadar(symboles).flatMap(symbol => ECHELLES_MTF.map(tf => ({ symbol, tf })));
  const delai = AbortSignal.timeout(25_000);
  let prochain = 0;
  let limite = false;
  await mapPool(cases, 3, async ({ symbol, tf }) => {
    if (signal.aborted) return;
    const depart = Math.max(prochain, performance.now());
    prochain = depart + REQ_INTERVAL_MS;
    const attente = depart - performance.now();
    if (attente > 0) await new Promise(resolve => setTimeout(resolve, attente));
    if (signal.aborted) return;
    let cellule: CelluleRadar = "Indisponible";
    try {
      if (!limite && !delai.aborted) {
        const params = new URLSearchParams({ symbol, interval: tf, limit: String(BOUGIES_MTF + 1) });
        const rep = await lire(KLINES_URL + "?" + params, {
          signal: AbortSignal.any([signal, delai, AbortSignal.timeout(7_000)]),
        });
        if (rep.status === 429 || rep.status === 418) limite = true;
        if (rep.ok) cellule = lireCellule(await rep.json(), tf, instant);
      }
      if (limite && cellule === "Indisponible") cellule = "Limité";
    } catch {
      // Les autres cellules restent exploitables si la source ne répond pas.
    }
    if (!signal.aborted) publier(symbol, tf, cellule);
  });
}
