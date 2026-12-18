import type { LiqDaemon } from "../data/daemon";
import type { ActiviteHl, MouvementHl } from "../data/futuresHl";

/** Deux décimales sur BTC et jusqu’à six chiffres significatifs sur les petites cotations. */
export function prixUsd(valeur: number | null) {
  if (valeur === null || !Number.isFinite(valeur) || valeur <= 0) return "—";
  const maximumFractionDigits = Math.max(2, 5 - Math.floor(Math.log10(valeur)));
  if (maximumFractionDigits > 12) return `$${valeur.toExponential(5)}`;
  return `$${valeur.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits })}`;
}

export type FiltreAction = "toutes" | "sorties" | "entrees";
export type FiltreSens = "tous" | "long" | "short";

export function filtrerMouvements(mouvements: MouvementHl[], filtre: FiltreAction) {
  if (filtre === "toutes") return mouvements;
  return mouvements.filter(({ action }) =>
    (action === "cloture" || action === "reduction") === (filtre === "sorties"));
}

/** Une vue illisible se distingue d’un relevé réussi sans ligne sur l’actif. */
export function avertissementsHl(releve: ActiviteHl): string[] {
  const { adresses, limite, tronque, nbPositionsLues, nbHistoriquesLus } = releve;
  const messages: string[] = [];
  if (limite) messages.push("Quota Hyperliquid atteint (429). Lecture interrompue.");
  if (nbPositionsLues < adresses.length) {
    messages.push(`Positions lues pour ${nbPositionsLues}/${adresses.length} comptes.`);
  }
  if (nbHistoriquesLus < adresses.length) {
    messages.push(`Historiques lus pour ${nbHistoriquesLus}/${adresses.length} comptes.`);
  }
  if (tronque) messages.push("Exécutions et liquidations incomplètes. Limite de 2 000 lignes par compte ou données invalides.");
  return messages;
}

export { symboleLocalHl } from "../data/futuresHl";

/** Double contrôle car le daemon peut aussi servir des liquidations Bybit et OKX. */
export function liquidationsLocalesHl(lignes: LiqDaemon[], debut: number, fin: number) {
  return lignes.filter((l) => l?.venue === "hyperliquid" && (l.side === "short" || l.side === "long")
    && Number.isSafeInteger(l.t) && l.t >= debut && l.t <= fin
    && [l.qty, l.price, l.usd].every(v => Number.isFinite(v) && v > 0))
    .sort((a, b) => b.t - a.t);
}
