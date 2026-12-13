import { describe, expect, it } from "vitest";
import type { IndicatorCategory } from "@axiom/types";
import { INDICATORS, getIndicator } from "./registry";

const VALID_CATEGORIES = new Set<IndicatorCategory>([
  "trend",
  "momentum",
  "volatility",
  "statistical",
  "volume",
  "orderflow",
  "billwilliams",
  "support_resistance",
  "derivatives",
  "strategy",
  "custom",
]);

describe("registry", () => {
  it("câble exactement 223 indicateurs", () => {
    expect(INDICATORS.length).toBe(223);
  });

  it("câble la prime de vol sur la seule série DVOL quotidienne", () => {
    const def = getIndicator("primeVol");
    expect(def?.category).toBe("volatility");
    expect(def?.aux).toEqual(["dvol"]);
    expect(def?.outputs.map((o) => o.key)).toEqual(["dvol", "vrp", "percentile"]);
  });

  it("rend les analyses de prix disponibles sans série auxiliaire", () => {
    for (const id of ["narrowRange", "returnAutocorrelation", "rollingDrawdown", "timeUnderWater", "martinRatio"]) {
      const def = getIndicator(id);
      expect(def, id).toBeDefined();
      expect(def?.pane).toBe("separate");
      expect(def?.aux ?? []).toEqual([]);
    }
  });

  it("n'a aucun id dupliqué", () => {
    const ids = INDICATORS.map((def) => def.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("chaque def a une category valide et ≥ 1 output", () => {
    for (const def of INDICATORS) {
      expect(VALID_CATEGORIES.has(def.category)).toBe(true);
      expect(def.outputs.length).toBeGreaterThanOrEqual(1);
    }
  });

  it("résout un indicateur connu par id", () => {
    expect(getIndicator("cvd")?.id).toBe("cvd");
  });

  it("renvoie undefined pour un id inconnu", () => {
    expect(getIndicator("__inexistant__")).toBeUndefined();
  });

  it("catégorie strategy : 8 defs v2.1 déplacés + 7 stratégies v2.2 + 5 v2.3 + 7 v2.6 + 3 v2.8 + AXIS + AXIS S/R", () => {
    const strategie = INDICATORS.filter((def) => def.category === "strategy").map((d) => d.id);
    expect(strategie.sort()).toEqual([
      "cvdDivergence", "cvdSpotPerp", "macdDivergence", "mfiDivergence",
      "obvDivergence", "premiumSpotPerp", "rsiDivergence", "stochDivergence",
      "stratAxis", "stratAxisSr", "stratBollingerReversion", "stratChampion", "stratCroisementMM", "stratDivergenceRsi",
      "stratDonchian", "stratIchimokuKumo", "stratMacdCross", "stratMacdSupertrend",
      "stratMmAdx", "stratMmRsi", "stratNetPositionFade", "stratPsar", "stratPsarAdx",
      "stratRsiRange", "stratRsiReversion", "stratSmartMoneyDivergence", "stratSpotBreakout",
      "stratSqueezeBreakout", "stratSqueezeKumo",
      "stratSupertrend", "stratSupertrendAdx", "stratTripleConfirmation",
    ]);
  });
});
