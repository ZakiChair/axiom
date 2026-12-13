import type { IndicatorDef } from "@axiom/types";
import { ulcerFenetre } from "./ulcerIndex";

/** Ulcer Performance Index de Peter Martin, https://www.tangotools.com/ui/ui.htm
 * Variante sur cours de clôture. Rendement simple et taux sans risque portent
 * tous deux sur les N − 1 intervalles entre les N clôtures de la fenêtre.
 */
export const martinRatio: IndicatorDef = {
  id: "martinRatio",
  name: "Ratio de Martin (UPI)",
  category: "volatility",
  pane: "separate",
  precision: 2,
  inputs: [
    { key: "length", name: "Fenêtre (clôtures)", type: "number", default: 50, min: 2, max: 200 },
    { key: "riskFreePct", name: "Sans risque (% fenêtre)", type: "number", default: 0, min: -100 },
  ],
  outputs: [{ key: "ratio", name: "Martin", style: "line" }],
  calc(candles, params) {
    const n = candles.length;
    const ratio: Array<number | undefined> = new Array(n).fill(undefined);
    if (!n) return { series: { ratio } };

    const longueur = typeof params.length === "number" && Number.isFinite(params.length)
      ? Math.max(2, Math.min(200, Math.floor(params.length))) : 50;
    const reference = typeof params.riskFreePct === "number" && Number.isFinite(params.riskFreePct)
      ? Math.max(-100, params.riskFreePct) : 0;
    const attente = candles[n - 1]!.closed === false;
    const fin = attente ? n - 2 : n - 1;
    let debutValide = 0;
    let motif = "Historique insuffisant";
    for (let i = 0; i <= fin; i++) {
      const c = candles[i]!;
      if (c.closed === false || !Number.isFinite(c.time) || !Number.isFinite(c.close) || c.close <= 0) {
        debutValide = i + 1;
      } else if (i > debutValide && c.time <= candles[i - 1]!.time) {
        debutValide = i;
      }
      const debut = i - longueur + 1;
      if (debut < 0) continue;
      if (debut < debutValide) { motif = "Historique invalide"; continue; }
      const ui = ulcerFenetre(candles, debut, i);
      if (ui === 0) { motif = "Aucun repli"; continue; }
      motif = "Ratio non représentable";
      if (ui === undefined) continue;
      const base = candles[debut]!.close;
      const rendement = 100 * ((c.close - base) / base);
      const valeur = (rendement - reference) / ui;
      if (!Number.isFinite(valeur)) continue;
      ratio[i] = valeur;
      motif = "Non annualisé";
    }
    const dernier = ratio[fin];
    const lecture = dernier === undefined ? motif : dernier.toFixed(2);
    return {
      series: { ratio },
      annotations: { labels: [{
        idx: n - 1, valeur: 0, cible: "pane", ancrageY: "haut-pane", couleur: "--text-dim",
        texte: attente ? `Clôture · ${lecture}` : motif,
        info: `Rendement non annualisé. Variation du prix entre la première et la dernière des ${longueur} clôtures, moins le taux sans risque de la fenêtre (${reference} %), divisée par l’Ulcer Index des mêmes clôtures. Hors frais et distributions. Sans repli, le ratio est indéfini.`,
      }] },
    };
  },
};
