import { datesTradeValides, equityR, histogrammeR, rMultiple, statsExpy, type TradeJournal } from "../data/expy";

export const filtresVides = { jours: "", symbole: "", sens: "", etat: "", tag: "", recherche: "" };
export type Filtres = typeof filtresVides;

export function nombre(valeur: string) {
  const saisie = valeur.trim().replace(",", ".");
  return /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(saisie) ? Number(saisie) : NaN;
}

export function filtrer(trades: readonly TradeJournal[], f: Filtres, maintenant: number) {
  const debut = maintenant - Number(f.jours) * 86400000;
  const recherche = f.recherche.trim().toLowerCase();
  return trades.filter(t => {
    const date = t.fermeTs ?? t.ouvertTs;
    if (f.jours && (!datesTradeValides(t) || date < debut || date > maintenant)) return false;
    if (f.symbole && t.symbol !== f.symbole) return false;
    if (f.sens && t.direction !== f.sens) return false;
    if (f.tag && !t.tags.includes(f.tag)) return false;
    if (recherche && ![t.symbol, t.note, ...t.tags].some(v => v?.toLowerCase().includes(recherche))) return false;
    const r = rMultiple(t);
    switch (f.etat) {
      case "ouvert": return t.fermeTs === null;
      case "ferme": return t.fermeTs !== null;
      case "gain": return r !== null && r > 0;
      case "perte": return r !== null && r < 0;
      case "neutre": return r === 0;
      case "sansR": return datesTradeValides(t) && t.fermeTs !== null && r === null;
      case "date": return !datesTradeValides(t);
      default: return true;
    }
  });
}

/** Même population pour le graphique, les compteurs, la distribution et les ratios.
 * Le tri stable conserve l'ordre du journal entre deux clôtures simultanées. */
export function bilan(trades: readonly TradeJournal[]) {
  const datesValides = trades.filter(datesTradeValides);
  const ouverts = datesValides.filter(t => t.fermeTs === null).length;
  const calculables = datesValides.filter(t => rMultiple(t) !== null)
    .sort((a, b) => a.fermeTs! - b.fermeTs!);
  const points = equityR(calculables).map((point, i) => ({ ...point, trade: calculables[i]! }));
  const gains = calculables.filter(t => rMultiple(t)! > 0).length;
  const pertes = calculables.filter(t => rMultiple(t)! < 0).length;
  return {
    datesInvalides: trades.length - datesValides.length,
    ouverts, sansR: datesValides.length - ouverts - calculables.length, gains, pertes,
    neutres: calculables.length - gains - pertes, cumul: points.at(-1)?.cumR ?? null,
    points, stats: statsExpy(calculables), distribution: histogrammeR(calculables),
  };
}

export const dateTrade = (ts: number) => new Date(ts).toLocaleString("fr-FR", {
  dateStyle: "short", timeStyle: "short",
});

export function fmtR(r: number | null) {
  if (r === null || !Number.isFinite(r)) return "—";
  return `${r > 0 ? "+" : ""}${r.toFixed(2)} R`;
}

export function couleurR(r: number | null) {
  return r === null || r === 0 ? "var(--text)" : r > 0 ? "var(--up)" : "var(--down)";
}
