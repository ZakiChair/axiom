import { describe, expect, it } from "vitest";
import type { Candle } from "@axiom/types";
import { computeIndicator } from "../engine";
import { ulcerIndex } from "./ulcerIndex";

describe("ulcerIndex", () => {
  it("recalcule le pic local de chaque fenêtre et chaque repli sans anticiper", () => {
    const candles = [200, 100, 80, 120, 108, 135, 90].map((close, time) =>
      ({ time, open: close, high: close, low: close, close, volume: 1 }));
    const ui = computeIndicator(ulcerIndex, candles, { length: 4 }).series.ui!;
    for (let i = 3; i < candles.length; i++) {
      const fenetre = candles.slice(i - 3, i + 1).map(c => c.close);
      const carres = fenetre.map((cours, j) =>
        (100 * (cours / Math.max(...fenetre.slice(0, j + 1)) - 1)) ** 2);
      expect(ui[i]).toBeCloseTo(Math.sqrt(carres.reduce((a, b) => a + b, 0) / 4), 12);
    }
  });

  it("série croissante pure → UI ≈ 0", () => {
    const candles: Candle[] = Array.from({ length: 30 }, (_, i) => ({
      time: i,
      open: 100 + i,
      high: 100 + i,
      low: 100 + i,
      close: 100 + i,
      volume: 1,
    }));
    const { series } = ulcerIndex.calc(
      candles,
      { length: 14 },
      { hl2: [], hlc3: [], ohlc4: [], source: candles.map((c) => c.close) },
    );
    expect(series.ui?.[29]).toBeCloseTo(0, 5);
  });
});
