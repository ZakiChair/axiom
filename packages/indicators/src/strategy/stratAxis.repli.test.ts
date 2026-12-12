import { describe, expect, it } from "vitest";
import { computeIndicator } from "../engine";
import { etatsStrategie } from "../utils-fabrique-strategie";
import { positionsStopAxis, stratAxis } from "./stratAxis";
import { stratAxisSr } from "./stratAxisSr";
import { bougiesBtcusdt4h } from "./fixtures/btcusdt4h";
import bougies from "../golden/fixture-ohlcv.json";

const params = { repliConfirme: true, emaTendance: 50 };
const lire = (scores: Array<number | undefined>, closes: number[], fin = scores.length - 1, stop = 0, filtre = scores.map(() => true)) =>
  positionsStopAxis(scores, filtre, closes, scores.map(() => 1), 5, 4, fin, stop, true);

describe("AXIS sur repli", () => {
  it("ne poursuit pas une hausse, ni une égalité, ni un repli sans confluence", () => {
    const s = [0, 5, 6, 5, 3, 5, 6, 5];
    const c = [9, 11, 12, 12, 11, 13, 12, 11];
    expect(lire(s, c, 7, 0, s.map((_, i) => i !== 6)).pos).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(lire(s, c, 6, 0).pos).toEqual([0, 0, 0, 0, 0, 0, 1, 1]);
  });
  it("un achat déjà actif à l'amorce reste muet, même sur repli", () => {
    expect(lire([5, 5, 6, 3, 5], [12, 11, 10, 9, 8]).pos).toEqual([0, 0, 0, 0, 1]);
  });
  it("exige deux clôtures vendeuses consécutives, ou un score unanime", () => {
    const s = [0, 5, -4, 0, -5, undefined, -4, -5, 5, -6];
    const c = s.map((_, i) => 100 - i);
    const r = lire(s, c);
    expect(r.pos).toEqual([0, 1, 1, 1, 1, 1, 1, 0, 1, 0]);
    expect([...r.raisons]).toEqual([[7, "score"], [9, "score"]]);
    expect(lire(s, c, 8).pos[9]).toBe(1);
  });
  it("respecte le stop précédent dès la première alerte vendeuse et impose un réarmement", () => {
    const r = lire([0, 5, -4, 5, 5, 0, 5], [12, 11, 8, 7, 6, 5, 4], 6, 2);
    expect(r.raisons.get(2)).toBe("stop");
    expect(r.pos).toEqual([0, 1, 0, 0, 0, 0, 1]);
    expect(r.stop[1]).toBe(9);
  });
  it("décide sans anticipation, aux mêmes indices sur le graphe et en rejeu", () => {
    const serie = bougies.map(b => ({ ...b, closed: true }));
    const res = computeIndicator(stratAxis, serie, params);
    const etat = res.series.etat!;
    expect(etat).toEqual(etatsStrategie("stratAxis", serie, params));
    expect(res.series.score).toEqual(computeIndicator(stratAxis, serie, {emaTendance: 50}).series.score);
    const marques = res.annotations?.marqueurs?.filter(m => m.couleur === "--up" || m.couleur === "--down") ?? [];
    expect(marques.map(m => m.idx)).toEqual([74, 89, 108, 140, 282]);
    for (const m of marques) {
      const prefixe = serie.slice(0, m.idx + 1);
      expect(computeIndicator(stratAxis, prefixe, params).series.etat?.at(-1)).toBe(etat[m.idx]);
      prefixe[m.idx] = { ...prefixe[m.idx]!, closed: false };
      expect(computeIndicator(stratAxis, prefixe, params).series.etat?.at(-1)).toBe(etat[m.idx - 1]);
      expect(m.info).toContain("repli non validé");
      expect(m.info).not.toContain("test réussi");
    }
  });
  it("ne reprend pas les performances du flux classique sur un autre ensemble de bougies", () => {
    const res = computeIndicator(stratAxis, bougiesBtcusdt4h(), params, undefined, "4h");
    const flux = res.annotations?.marqueurs?.filter(m => m.couleur === "--accent") ?? [];
    expect(flux.length).toBeGreaterThan(0);
    for (const m of flux) expect(m.info).toContain("couche flux non mesurée");
  });
  it("reste sans effet sur AXIS S/R et les anciens réglages", () => {
    expect(stratAxisSr.inputs.some(i => i.key === "repliConfirme")).toBe(false);
    expect(computeIndicator(stratAxisSr, bougies, params)).toEqual(computeIndicator(stratAxisSr, bougies, {emaTendance: 50}));
    expect(computeIndicator(stratAxis, bougies, {})).toEqual(computeIndicator(stratAxis, bougies, {repliConfirme: false}));
  });
});
