/**
 * @axiom/indicators — volatility/ulcerIndex.ts
 *
 * Ulcer Index (Peter Martin) — mesure de drawdown :
 *   R[i]   = 100 · (close − maxClose_n) / maxClose_n
 *   UI     = sqrt( mean( R² ) ) sur la fenêtre
 * Plus l'UI est haut, plus les retracements ont été douloureux (risque).
 */

import type { Candle, IndicatorDef } from "@axiom/types";

/** Même dénominateur pour l'indice et le ratio de Martin. Le pic est propre
 * à chaque fenêtre inclusive et évolue en une passe, sans voir le futur.
 */
export function ulcerFenetre(candles: Candle[], debut: number, fin: number): number | undefined {
  let pic = -Infinity;
  let somme = 0;
  for (let i = debut; i <= fin; i++) {
    const cours = candles[i]!.close;
    if (!Number.isFinite(cours)) return undefined;
    pic = Math.max(pic, cours);
    const repli = pic === 0 ? 0 : 100 * ((cours - pic) / pic);
    somme += repli * repli;
  }
  return pic > 0 && Number.isFinite(somme) ? Math.sqrt(somme / (fin - debut + 1)) : undefined;
}

export const ulcerIndex: IndicatorDef = {
  id: "ulcerIndex",
  name: "Ulcer Index",
  category: "volatility",
  pane: "separate",
  precision: 2,
  inputs: [
    { key: "length", name: "Longueur", type: "number", default: 14, min: 2, max: 200 },
  ],
  outputs: [{ key: "ui", name: "UI", style: "line" }],
  calc(candles, params) {
    const length = Math.max(2, Math.floor(Number(params.length) || 14));
    const n = candles.length;
    const out: Array<number | undefined> = new Array(n).fill(undefined);

    for (let i = length - 1; i < n; i++) {
      out[i] = ulcerFenetre(candles, i - length + 1, i);
    }
    return { series: { ui: out } };
  },
};
