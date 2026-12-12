import type { IndicatorResult } from "@axiom/types";
import { axiomName } from "../chart/indicators";
import { getActiveChart } from "../chart/drawing";
import { indicatorsStore } from "../store/indicators";
import { pousserToast } from "../store/toasts";

/** Utiliser la série du graphique au premier plan, avec ses filtres, son amorce et sa référence.
 * Un gros volume ou un retournement potentiel ne constitue pas une transition de position. */
function dernierSignal(etat: Array<number | undefined>): number | undefined {
  for (let i = etat.length - 1; i > 0; i--) {
    const avant = etat[i - 1];
    const apres = etat[i];
    if ((avant === 0 && apres === 1) || (avant === 1 && apres === 0)) return i;
  }
}

export function retrouverSignal(id?: string, fermer?: () => void) {
  const instance = indicatorsStore.getState().indicators.find(inst =>
    inst.defId === "stratAxis" && !inst.masque && (!id || inst.instanceId === id));
  if (!instance) {
    pousserToast("Affichez AXIS dans le menu Stratégies pour retrouver un signal.");
    return;
  }
  const chart = getActiveChart();
  const indicateur = chart?.getIndicatorByPaneId("candle_pane", axiomName(instance.instanceId)) as { extendData?: IndicatorResult } | null;
  const etat = indicateur?.extendData?.series.etat;
  const donnees = chart?.getDataList();
  if (!chart || !etat || !donnees || donnees.length !== etat.length) {
    pousserToast("AXIS n’est pas encore disponible sur ce graphique.");
    return;
  }
  const i = dernierSignal(etat);
  if (i === undefined) {
    pousserToast("Aucun signal AXIS dans l’historique chargé.");
    return;
  }
  const barre = donnees[i]!;
  const date = new Date(barre.timestamp).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" });
  const prix = barre.close.toLocaleString("fr-FR", { maximumSignificantDigits: 8 });
  // KLineChart place l’indice demandé tout à droite. Laisser de la place
  // après le signal pour que son étiquette et la suite du cours soient visibles.
  const { from, to } = chart.getVisibleRange();
  const cible = i + Math.floor((to - from) / 2);
  if (cible >= donnees.length) chart.scrollToRealTime();
  else chart.scrollToDataIndex(cible);
  fermer?.();
  pousserToast(`AXIS · ${etat[i] === 1 ? "Achat" : "Vente"} · bougie du ${date} · clôture ${prix}`);
}
