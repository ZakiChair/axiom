import { describe, expect, it } from "vitest";
import { computeIndicator } from "../engine";
import { etatsStrategie } from "../utils-fabrique-strategie";
import { modeSignalAxis, positionsStopAxis, stratAxis } from "./stratAxis";
import { stratAxisSr } from "./stratAxisSr";
import { bougiesBtcusdt4h } from "./fixtures/btcusdt4h";
import bougies from "../golden/fixture-ohlcv.json";

const params = { troisClotures: true, emaTendance: 50 };
const lire = (
  scores: Array<number | undefined>,
  filtres: Array<boolean | undefined> = scores.map(() => true),
  closes = scores.map(() => 10),
  stop = 0,
) => positionsStopAxis(scores, filtres, closes, scores.map(() => 1), 5, 4, scores.length - 1, stop, "persistance");

describe("AXIS 3 clôtures", () => {
  it("attend trois achats consécutifs après armement et vérifie aussi les filtres sur chaque bougie", () => {
    const s = [5, 6, 6, 1, 6, 6, 5, 6, 5, 6, 5, 5, 6];
    const filtres = s.map((_, i) => i === 9 ? undefined : i !== 6);
    expect(lire(s, filtres).pos).toEqual([...Array(12).fill(0), 1]);
    expect(lire([0, 5, 5, undefined, 6, 5, 4, 5, 6, 5]).pos).toEqual([...Array(9).fill(0), 1]);
  });

  it("attend deux ventes de suite ou six votes vendeurs et exige trois nouveaux achats après sortie", () => {
    const r = lire([0, 6, 6, 6, -4, 0, -4, undefined, -4, -5, 6, 6, 6, -6]);
    expect(r.pos).toEqual([0, 0, 0, 1, 1, 1, 1, 1, 1, 0, 0, 0, 1, 0]);
    expect([...r.raisons]).toEqual([[9, "score"], [13, "score"]]);
  });

  it("le stop ne dépend pas d’une seconde clôture et interdit le rachat sans réarmement", () => {
    const s = [0, 6, 6, 6, -4, 5, 6, 5, 1, 5, 5, 6];
    const r = lire(s, undefined, s.map((_, i) => i < 4 ? 10 : 7), 2);
    expect(r.stop[3]).toBe(8);
    expect(r.raisons.get(4)).toBe("stop");
    expect(r.pos).toEqual([0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
  });

  it("ne déplace aucun signal en ajoutant des bougies et ignore la dernière si elle reste ouverte", () => {
    const serie = bougies.map(b => ({ ...b, closed: true }));
    const r = computeIndicator(stratAxis, serie, params);
    const etat = r.series.etat!;
    expect(etat).toEqual(etatsStrategie("stratAxis", serie, params));
    expect(r.series.score).toEqual(computeIndicator(stratAxis, serie, { emaTendance: 50 }).series.score);
    const marques = r.annotations?.marqueurs?.filter(m => m.couleur === "--up" || m.couleur === "--down") ?? [];
    expect(marques.map(m => m.idx)).toEqual([72, 89, 109, 140, 282]);
    for (const { idx, info } of marques) {
      expect(info).toContain("3 clôtures non validé");
      expect(info).not.toContain("test réussi");
      const prefixe = serie.slice(0, idx + 1);
      expect(computeIndicator(stratAxis, prefixe, params).series.etat).toEqual(etat.slice(0, idx + 1));
      prefixe[idx] = { ...prefixe[idx]!, closed: false };
      const ouvert = computeIndicator(stratAxis, prefixe, params);
      expect(ouvert.series.etat?.at(-1)).toBe(etat[idx - 1]);
      expect(ouvert.annotations?.marqueurs?.some(m => m.idx === idx)).not.toBe(true);
    }
  });

  it("applique la référence à chaque clôture et détache les infobulles des campagnes classiques", () => {
    const serie = bougiesBtcusdt4h();
    const refClose = serie.map(b => b.close);
    const avec = computeIndicator(stratAxis, serie, params, { refClose }, "4h");
    const flux = avec.annotations?.marqueurs?.filter(m => m.couleur === "--accent") ?? [];
    expect(flux.length).toBeGreaterThan(0);
    for (const m of flux) expect(m.info).toContain("couche flux non mesurée");
    const idx = avec.series.etat!.findIndex((v, i) => i > 500 && v === 1 && avec.series.etat![i - 1] === 0);
    expect(idx).toBeGreaterThan(500);
    refClose[idx - 1] = 1;
    const sans = computeIndicator(stratAxis, serie, params, { refClose }, "4h");
    expect(sans.series.etat![idx]).toBe(0);
  });

  it("préserve les anciennes instances, le mode par défaut et AXIS S/R", () => {
    expect(modeSignalAxis()).toBe("classique");
    expect(modeSignalAxis({ ...params, repliConfirme: true })).toBe("repli");
    expect(computeIndicator(stratAxis, bougies, {})).toEqual(computeIndicator(stratAxis, bougies, { troisClotures: false }));
    expect(stratAxisSr.inputs.some(i => i.key === "troisClotures")).toBe(false);
    expect(computeIndicator(stratAxisSr, bougies, params)).toEqual(computeIndicator(stratAxisSr, bougies, { emaTendance: 50 }));
  });
});
