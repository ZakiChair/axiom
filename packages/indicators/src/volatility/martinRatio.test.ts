import type { Candle } from "@axiom/types";
import { describe, expect, it } from "vitest";
import { computeIndicator } from "../engine";
import { martinRatio } from "./martinRatio";
import { ulcerIndex } from "./ulcerIndex";

const bougies = (...closes: number[]): Candle[] => closes.map((close, time) =>
  ({ time, open: close, low: close, high: 200 + time, close, volume: 1 }));
const calcul = (candles: Candle[], length = 4, riskFreePct = 0) =>
  computeIndicator(martinRatio, candles, { length, riskFreePct });

describe("Ratio de Martin sur une fenêtre de clôtures", () => {
  it("calcule le rendement excédentaire de la fenêtre sur les replis successifs aux pics locaux", () => {
    // Rendement 8 %, référence 2 %, replis 0, -20, 0, -10 %.
    const candles = bougies(100, 80, 120, 108);
    const ratio = calcul(candles, 4, 2).series.ratio!;
    expect(ratio.slice(0, 3)).toEqual([undefined, undefined, undefined]);
    expect(ratio[3]).toBeCloseTo(6 / Math.sqrt(125), 12);
    expect(calcul(candles, 4, 10).series.ratio?.[3]).toBeCloseTo(-2 / Math.sqrt(125), 12);
    expect(calcul(candles, 4, -0.5).series.ratio?.[3]).toBeCloseTo(8.5 / Math.sqrt(125), 12);
  });

  it("utilise le même dénominateur que l'Ulcer Index sans anticiper les futurs sommets", () => {
    const candles = bougies(200, 100, 120, 90, 85, 125, 110, 140);
    const ratio = calcul(candles).series.ratio!;
    const ui = computeIndicator(ulcerIndex, candles, { length: 4 }).series.ui!;
    for (let i = 3; i < candles.length; i++) {
      const rendement = 100 * (candles[i]!.close / candles[i - 3]!.close - 1);
      expect(ratio[i]).toBeCloseTo(rendement / ui[i]!, 12);
      expect(calcul(candles.slice(0, i + 1)).series.ratio).toEqual(ratio.slice(0, i + 1));
    }
  });

  it("normalise la fenêtre et ignore les paramètres non finis", () => {
    const candles = bougies(...Array.from({ length: 201 }, (_, i) => 300 - i));
    expect(calcul(candles, 1).series.ratio?.findIndex(Number.isFinite)).toBe(1);
    expect(calcul(candles, 3.5).series.ratio?.findIndex(Number.isFinite)).toBe(2);
    expect(calcul(candles, 1000).series.ratio?.findIndex(Number.isFinite)).toBe(199);
    expect(calcul(candles, Infinity, NaN).series.ratio).toEqual(calcul(candles, 50, 0).series.ratio);
  });

  it("distingue le rendement nul du ratio indéfini sans repli", () => {
    expect(calcul([])).toEqual({ series: { ratio: [] } });
    const resultat = calcul(bougies(100, 80, 100, 100, 120));
    expect(resultat.series.ratio).toEqual([undefined, undefined, undefined, 0, undefined]);
    expect(resultat.annotations?.labels?.[0]?.texte).toMatch(/aucun repli/i);
    expect(calcul(bougies(100, 80)).annotations?.labels?.[0]?.texte).toMatch(/insuffisant/);
  });

  it.each([{ close: NaN }, { close: 0 }, { close: -1 }, { time: NaN }, { closed: false }])(
    "écarte toute fenêtre contenant %j puis reprend", (mutation) => {
      const candles = bougies(100, 80, 70, 60, 55, 50, 45);
      Object.assign(candles[2]!, mutation);
      const ratio = calcul(candles).series.ratio!;
      expect(ratio.slice(0, 6)).toEqual(Array(6).fill(undefined));
      expect(ratio[6]).toBeLessThan(0);
    },
  );

  it("écarte la paire de dates non croissantes sans invalider la nouvelle fenêtre", () => {
    const candles = bougies(100, 80, 70, 60, 55);
    candles[1]!.time = 0;
    const ratio = calcul(candles).series.ratio!;
    expect(ratio[3]).toBeUndefined();
    expect(ratio[4]).toBeLessThan(0);
  });

  it("ne publie aucun nombre infini et résiste au changement d'échelle", () => {
    const grand = Number.MAX_VALUE;
    expect(calcul(bougies(grand, grand / 2), 2).series.ratio?.[1]).toBeCloseTo(-Math.SQRT2, 12);
    expect(calcul(bougies(Number.MIN_VALUE, grand, grand / 2), 3).series.ratio?.[2]).toBeUndefined();
  });

  it("documente le motif de la dernière fenêtre close pendant la formation de la suivante", () => {
    const candles = bougies(80, 90, 100, 110, 70);
    candles[4]!.closed = false;
    const resultat = calcul(candles);
    expect(resultat.series.ratio?.[4]).toBeUndefined();
    expect(resultat.annotations?.labels?.[0]?.texte).toMatch(/clôture.*aucun repli/i);
    candles[1]!.close = 72;
    const avecRepli = calcul(candles);
    expect(avecRepli.series.ratio?.[4]).toBeUndefined();
    expect(avecRepli.annotations?.labels?.[0]?.texte).toBe("Clôture · 7.50");
  });
});
