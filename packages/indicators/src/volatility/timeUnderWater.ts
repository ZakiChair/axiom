import type { IndicatorDef } from "@axiom/types";

/** Barres de repli depuis la dernière clôture au sommet du segment chargé.
 * Le sommet ne sort jamais d'une fenêtre glissante. Une égalité suffit à le retrouver.
 */
export const timeUnderWater: IndicatorDef = {
  id: "timeUnderWater",
  name: "Durée sous le sommet (barres)",
  category: "volatility",
  pane: "separate",
  precision: 0,
  inputs: [],
  outputs: [{ key: "bars", name: "Barres", style: "line" }],
  calc(candles) {
    const n = candles.length;
    const bars: Array<number | undefined> = new Array(n).fill(undefined);
    if (!n) return { series: { bars } };

    let sommet = 0;
    let debut = 0;
    let dernierSommet = 0;
    const attente = candles[n - 1]!.closed === false;
    const fin = attente ? n - 2 : n - 1;
    for (let i = 0; i <= fin; i++) {
      const c = candles[i]!;
      if (c.closed === false || !Number.isFinite(c.time) || !Number.isFinite(c.close) || c.close <= 0
        || (i > debut && c.time <= candles[i - 1]!.time)) {
        debut = i + 1;
        sommet = 0;
        continue;
      }
      if (c.close >= sommet) {
        sommet = c.close;
        dernierSommet = i;
      }
      bars[i] = i - dernierSommet;
    }

    const duree = bars[fin];
    const segment = debut > 0 ? "Après rupture" : "Historique chargé";
    const texte = duree === undefined
      ? attente ? "Attente de clôture" : "Donnée invalide"
      : attente ? `Clôture · ${duree} barre${duree === 1 ? "" : "s"}` : segment;
    return {
      series: { bars },
      annotations: { labels: [{
        idx: n - 1, valeur: 0, cible: "pane", ancrageY: "haut-pane", couleur: "--text-dim",
        texte,
        info: `${segment}. Nombre de barres depuis la dernière clôture au plus haut de l’historique chargé. Une clôture égale ou supérieure remet le compteur à zéro. Seules les barres observées comptent. Après une donnée invalide, le calcul repart au premier cours valide. Charger plus d’historique peut modifier le sommet.`,
      }] },
    };
  },
};
