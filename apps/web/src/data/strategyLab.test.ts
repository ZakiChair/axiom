import { runBacktest } from "@axiom/backtest";
import { describe, expect, it } from "vitest";
import type { WorkerRequest } from "../workers/backtest.worker";
import { calculerGrille, grilleLab, raisonRefusLab } from "./strategyLab";

const H = 3_600_000;
const base: WorkerRequest = {
  type: "run", runId: 15,
  candles: [70, 100, 99, 104, 103, 106].map((open, i) => ({
    time: i * H, open, high: open + 5, low: open - 4, close: open, volume: 10, closed: true,
  })),
  strat: {
    reglesEntree: [{ type: "comparaison", gauche: { type: "prix", champ: "close" },
      comparateur: ">", droite: { type: "constante", valeur: 0 } }],
    reglesSortie: [], tailleFixe: 1000, direction: "long", stopPct: 5,
  },
  params: {
    fraisPct: 0.05, slippagePct: 0.02, capitalInitial: 10000, intrabar: true,
    timeframe: "1h", debutEvaluationMs: 2 * H, finDonneesMs: 6 * H, aux: { refClose: [1, 2, 3, 4, 5, 6] },
    funding: { modele: "perp-lineaire", reglements: [{ temps: 3 * H, taux: 0.01, mark: 104, tempsMark: 3 * H }] },
  },
};

describe("Strategy Lab", () => {
  it("conserve au centre le run complet, y compris amorce, funding, intrabar et série auxiliaire", () => {
    const grille = grilleLab(base, "stop", 0.05);
    expect(grille).toHaveLength(9);
    expect(grille[4]).toMatchObject({ strat: base.strat, params: base.params });
    for (const variante of grille) {
      expect(variante.params.aux).toBe(base.params.aux);
      expect(variante.params.funding).toBe(base.params.funding);
      expect(variante.params.debutEvaluationMs).toBe(2 * H);
      expect(variante.params.intrabar).toBe(true);
    }
    expect(grille.map(g => g.valeur)).toEqual([3.75, 3.75, 3.75, 5, 5, 5, 6.25, 6.25, 6.25]);
    expect(grille[3]?.params).toMatchObject({ fraisPct: 0.1, slippagePct: 0.02 });
    expect(grille[5]?.params).toMatchObject({ fraisPct: 0.05, slippagePct: 0.07 });
    expect(base.params.fraisPct).toBe(0.05);
    expect(base.strat.stopPct).toBe(5);
  });

  it("rejoue le moteur sans altérer l’original, et transmet uniquement les statistiques utiles", () => {
    const copie = structuredClone(base);
    const publiees: unknown[] = [];
    calculerGrille(base, "stop", 0.05, stats => publiees.push(stats));
    const stats = runBacktest(base.candles, base.strat, base.params).stats;
    expect(publiees).toHaveLength(9);
    expect(publiees[4]).toEqual({ nbTrades: stats.nbTrades, pnlTotalPct: stats.pnlTotalPct, maxDrawdownPct: stats.maxDrawdownPct });
    expect(publiees[3]).toMatchObject({ pnlTotalPct: expect.any(Number) });
    expect(publiees[3]).not.toEqual(publiees[4]);
    expect(publiees[5]).not.toEqual(publiees[4]);
    expect(base).toEqual(copie);
  });

  it("varie le multiplicateur ATR ou l’objectif seul, sans modifier la période ou le risque", () => {
    const run = { ...base, strat: { ...base.strat, stopPct: undefined, stopAtr: { length: 14, mult: 2 }, targetPct: 4, risquePct: 1 } };
    expect(grilleLab(run, "stop", 0.01)[1]?.strat).toMatchObject({ targetPct: 4, stopAtr: { length: 14, mult: 1.5 }, risquePct: 1 });
    expect(grilleLab(run, "objectif", 0.01)[7]?.strat).toMatchObject({ targetPct: 5, stopAtr: { length: 14, mult: 2 }, risquePct: 1 });
  });

  it("sans stop, les deux ajouts de stops restent en taille fixe même avec un risque dormant", () => {
    const run = { ...base, strat: { ...base.strat, stopPct: undefined, risquePct: 1 } };
    const grille = grilleLab(run, "stop", 0.05);
    expect(grille[4]?.strat).toEqual(run.strat);
    for (const i of [1, 7]) {
      expect(grille[i]?.strat.risquePct).toBeUndefined();
      expect(grille[i]?.strat.stopPct).toBeGreaterThan(0);
      expect(grille[i]?.strat.tailleFixe).toBe(1000);
    }
  });

  it("ne crée pas de trades quand la règle d’entrée est absente", () => {
    const run = { ...base, strat: { ...base.strat, reglesEntree: [] } };
    const stats: unknown[] = [];
    calculerGrille(run, "objectif", 0.1, resultat => stats.push(resultat));
    expect(stats).toEqual(Array(9).fill({ nbTrades: 0, pnlTotalPct: 0, maxDrawdownPct: 0 }));
  });

  it("refuse les configurations incohérentes et le dépassement du plafond", () => {
    expect(raisonRefusLab(base, "stop", 0.05)).toBeNull();
    expect(raisonRefusLab({ ...base, candles: Array(50_001) }, "stop", 0.05)).toMatch(/bougies/);
    expect(raisonRefusLab(base, "stop", NaN)).toBeTruthy();
    expect(raisonRefusLab({ ...base, params: { ...base.params, capitalInitial: 0 } }, "stop", 0.05)).toBeTruthy();
    expect(raisonRefusLab({ ...base, strat: { ...base.strat, stopPct: 92 } }, "stop", 0.05)).toBeTruthy();
  });
});
