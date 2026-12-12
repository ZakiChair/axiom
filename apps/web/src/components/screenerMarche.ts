import { parseTicker24h, type ScreenerRow } from "../data/screener";

export interface Cotation extends ScreenerRow {
  fourchette?: { bas: number; haut: number; position: number };
}
export const FILTRES = ["Toutes", "Hausses", "Baisses", "Favoris"] as const;
export type FiltreMarche = (typeof FILTRES)[number];
export interface TriMarche {
  colonne: "symbol" | "lastPrice" | "priceChangePct24h" | "volumeUsd24h";
  sens: 1 | -1;
}

function nombre(v: unknown): number {
  return typeof v === "number" || (typeof v === "string" && v.trim()) ? Number(v) : NaN;
}

/** Écarter une variation absente avant le parseur commun, qui la lirait comme 0 %. */
export function lireMarche(brut: unknown): Cotation[] {
  if (!Array.isArray(brut)) return [];
  const parSymbole = new Map<string, Cotation>();
  for (const t of brut) {
    if (typeof t?.symbol !== "string" || !/^[\p{L}0-9]+$/u.test(t.symbol)
        || !Number.isFinite(nombre(t.priceChangePercent))
        || !(nombre(t.lastPrice) > 0) || !(nombre(t.quoteVolume) > 0)) continue;
    const [ligne] = parseTicker24h([t]);
    if (!ligne) continue;
    const bas = nombre(t.lowPrice);
    const haut = nombre(t.highPrice);
    const cours = ligne.lastPrice;
    const fourchette = bas > 0 && Number.isFinite(haut) && haut > bas && bas <= cours && cours <= haut
      ? { bas, haut, position: (cours - bas) / (haut - bas) }
      : undefined;
    parSymbole.set(ligne.symbol, { ...ligne, fourchette });
  }
  return [...parSymbole.values()];
}

export function selection(
  lignes: Cotation[], filtre: FiltreMarche, recherche: string, favoris: Set<string>, tri: TriMarche,
): Cotation[] {
  const terme = recherche.toUpperCase().replace(/[\s/-]+/g, "");
  return lignes.filter(l => {
    if (terme && !l.symbol.includes(terme)) return false;
    if (filtre === "Favoris") return favoris.has(l.symbol);
    if (filtre === "Hausses") return l.priceChangePct24h > 0;
    if (filtre === "Baisses") return l.priceChangePct24h < 0;
    return true;
  }).sort((a, b) => {
    const delta = tri.colonne === "symbol"
      ? a.symbol.localeCompare(b.symbol) : a[tri.colonne] - b[tri.colonne];
    return tri.sens * delta || a.symbol.localeCompare(b.symbol);
  });
}

// La précision des paires stables et des très petits prix est utile dans une colonne triable.
const prix = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 8 });
export function prixMarche(v: number): string {
  return v < 1e-8 ? v.toPrecision(3) : prix.format(v);
}
