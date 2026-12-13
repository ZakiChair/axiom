import type { Candle } from "@axiom/types";
import { describe, expect, it } from "vitest";
import { computeIndicator } from "../engine";
import { timeUnderWater } from "./timeUnderWater";

const bougies = (...closes: number[]): Candle[] => closes.map((close, time) =>
  ({ time, open: close, low: close, high: 200 + time, close, volume: 1 }));
const calcul = (candles: Candle[]) => computeIndicator(timeUnderWater, candles);

describe("Durée sous le sommet des clôtures chargées", () => {
  it("compte les barres observées indépendamment des mèches et annule le repli dès l'égalité", () => {
    const candles = bougies(100, 95, 90, 99, 100, 110, 106, 106, 111);
    candles[8]!.time = 110;
    expect(calcul(candles).series.bars).toEqual([0, 1, 2, 3, 0, 0, 1, 2, 0]);
  });

  it("reste causal et signale que la première bougie chargée borne l'historique", () => {
    const candles = bougies(150, 100, 90, 110);
    const resultat = calcul(candles);
    expect(resultat.series.bars).toEqual([0, 1, 2, 3]);
    expect(calcul(candles.slice(1)).series.bars).toEqual([0, 1, 0]);
    expect(resultat.annotations?.labels?.[0]?.info).toMatch(/historique chargé/i);
    for (let n = 0; n < candles.length; n++) {
      expect(calcul(candles.slice(0, n)).series.bars).toEqual(resultat.series.bars?.slice(0, n));
    }
    expect(calcul([])).toEqual({ series: { bars: [] } });
  });

  it.each([{ close: NaN }, { close: 0 }, { close: -1 }, { time: NaN }, { time: 1 }, { closed: false }])(
    "reprend avec un sommet local explicite après une observation inutilisable %j", (mutation) => {
      const candles = bougies(100, 95, 90, 75, 80, 78);
      Object.assign(candles[2]!, mutation);
      const resultat = calcul(candles);
      expect(resultat.series.bars).toEqual([0, 1, undefined, 0, 0, 1]);
      expect(resultat.annotations?.labels?.[0]?.texte).toMatch(/rupture/i);
    },
  );

  it("n'anticipe pas le franchissement du sommet par une bougie ouverte", () => {
    const candles = bougies(100, 80, 110);
    candles[2]!.closed = false;
    expect(calcul(candles).series.bars).toEqual([0, 1, undefined]);
    expect(calcul(candles).annotations?.labels?.[0]?.texte).toBe("Clôture · 1 barre");
  });
});
