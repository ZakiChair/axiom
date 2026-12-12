import { useStore } from "zustand";
import { chartStyleStore } from "../store/chartStyle";
import { getActiveChart } from "../chart/drawing";
import { TerminalIcon } from "./TerminalIcon";

/** Retrouver les derniers prix même après un glissement manuel de l’axe vertical. */
function recentrer() {
  const chart = getActiveChart();
  if (!chart) return;
  chart.resize();
  chart.setBarSpace(7);
  chart.setOffsetRightDistance(28);
  chart.scrollToRealTime();
  // KLineChart réactive l'échelle automatique en réappliquant le type de l'axe.
  chart.setStyles({ yAxis: { type: chart.getStyles().yAxis.type } });
}

export function ChartActions({ fermer }: { fermer?: () => void }) {
  const mode = useStore(chartStyleStore, s => s.mode);
  return (
    <div className="chart-actions" role="group" aria-label="Tracé du prix">
      <button type="button" title="Courbe des prix de clôture" aria-label="Courbe" aria-pressed={mode === "line"}
        onClick={() => { chartStyleStore.getState().setMode("line"); fermer?.(); }}>
        <TerminalIcon name="curve" /><span>Courbe</span>
      </button>
      <button type="button" title="Bougies japonaises" aria-label="Bougies" aria-pressed={mode === "candles"}
        onClick={() => { chartStyleStore.getState().setMode("candles"); fermer?.(); }}>
        <TerminalIcon name="candles" /><span>Bougies</span>
      </button>
      <button type="button" title="Recentrer le graphique" aria-label="Recentrer le graphique"
        onClick={() => { recentrer(); fermer?.(); }}>
        <TerminalIcon name="center" /><span>Recentrer</span>
      </button>
    </div>
  );
}
