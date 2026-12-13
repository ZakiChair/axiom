import { runBacktest, type ParamsBacktest, type StatsBacktest, type StrategieDef } from "@axiom/backtest";
import type { WorkerRequest } from "../workers/backtest.worker";

export type AxeLab = "stop" | "objectif";
export type StatsLab = Pick<StatsBacktest, "nbTrades" | "pnlTotalPct" | "maxDrawdownPct">;
export const REFERENCE_LAB = 4;

export interface ScenarioLab {
  valeur: number | undefined;
  strat: StrategieDef;
  params: ParamsBacktest;
}

export function raisonRefusLab({ candles, strat, params }: WorkerRequest, axe: AxeLab, surcout: number): string | null {
  if (!candles.length || candles.length > 50_000) return "Le laboratoire accepte de 1 à 50 000 bougies, amorce comprise.";
  if (![params.capitalInitial, strat.tailleFixe, surcout].every(v => Number.isFinite(v) && v > 0)
    || ![params.fraisPct, params.slippagePct].every(v => Number.isFinite(v) && v >= 0 && v + surcout < 100)) {
    return "Vérifiez le capital, la taille et les coûts par côté.";
  }
  const stop = strat.stopAtr?.mult ?? strat.stopPct;
  if ([stop, strat.targetPct, strat.risquePct, strat.stopAtr?.length].some(v => v !== undefined && (!Number.isFinite(v) || v <= 0))) {
    return "Vérifiez les paramètres du stop, de l’objectif et du risque.";
  }
  if ((!strat.stopAtr && (stop ?? 0) * (axe === "stop" ? 1.25 : 1) >= 100)
    || (strat.targetPct ?? 0) * (axe === "objectif" ? 1.25 : 1) >= 100) {
    return "Le stop ou l’objectif atteindrait 100 % ou plus. Réduisez sa valeur ou changez de paramètre.";
  }
  return null;
}

/** Ne modifie ni les règles, ni l'amorce, ni les séries synchronisées. Les coûts
 * sont perturbés séparément, en points de pourcentage par côté. */
export function grilleLab(base: WorkerRequest, axe: AxeLab, surcout: number): ScenarioLab[] {
  const { strat, params } = base;
  const centre = axe === "objectif" ? strat.targetPct : strat.stopAtr?.mult ?? strat.stopPct;
  const niveaux = centre === undefined ? [2, undefined, 5] : [0.75 * centre, centre, 1.25 * centre];
  const couts = [
    { ...params, fraisPct: params.fraisPct + surcout },
    params,
    { ...params, slippagePct: params.slippagePct + surcout },
  ];
  return niveaux.flatMap((valeur, i) => {
    let variante = strat;
    if (i !== 1 && valeur !== undefined) {
      if (axe === "objectif") variante = { ...strat, targetPct: valeur };
      else if (strat.stopAtr) variante = { ...strat, stopAtr: { ...strat.stopAtr, mult: valeur } };
      else {
        variante = { ...strat, stopPct: valeur };
        // En l'absence de stop, le moteur ignorait ce champ. L'ajout d'un stop
        // ne doit pas transformer une taille fixe en dimensionnement par risque.
        if (centre === undefined) delete variante.risquePct;
      }
    }
    return couts.map(params => ({ valeur, strat: variante, params }));
  });
}

/** Exécuté uniquement dans le worker. L'équité et les trades intermédiaires ne
 * traversent jamais le canal de messages et ne rejoignent pas les archives. */
export function calculerGrille(base: WorkerRequest, axe: AxeLab, surcout: number, publier: (s: StatsLab) => void) {
  const refus = raisonRefusLab(base, axe, surcout);
  if (refus) throw new Error(refus);
  for (const { strat, params } of grilleLab(base, axe, surcout)) {
    const { nbTrades, pnlTotalPct, maxDrawdownPct } = runBacktest(base.candles, strat, params).stats;
    if (![nbTrades, pnlTotalPct, maxDrawdownPct].every(Number.isFinite)) throw new Error("Résultat non représentable.");
    publier({ nbTrades, pnlTotalPct, maxDrawdownPct });
  }
}
