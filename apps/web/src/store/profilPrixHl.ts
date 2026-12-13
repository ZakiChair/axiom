import { createStore } from "zustand/vanilla";
import type { NiveauPrixHl } from "../../../../shared/hlPrix";
import { basePerp, COTATIONS_USD, splitSymbol } from "../data/symbol";
import { grapheSansPerp, marketStore } from "./market";
import { replayStore } from "./replay";

/** Photographie volontaire du filtre de FUT. Aucune adresse, aucune persistance. */
export interface ProjectionPrixHl {
  coin: string;
  mode: "executions" | "seuils";
  depuis: number;
  jusqua: number;
  niveaux: NiveauPrixHl[];
  parAdresse?: boolean;
}

function rejeuMaitre() {
  const r = replayStore.getState();
  return r.slot === 0 && (r.active || r.identityTransition);
}

/** Le profil reste en USD, même en superposition au comptant. Ne jamais
 * déduire qu'un contrat kPEPE s'exprime dans la même unité que PEPE. */
export function compatiblePrixHl(coin: string): boolean {
  const marche = marketStore.getState();
  const { symbol, exchange } = marche;
  if (rejeuMaitre() || grapheSansPerp(marche)) return false;
  if (exchange === "hyperliquid" && symbol.endsWith("-PERP")) {
    return symbol === coin.toUpperCase() + "-PERP";
  }
  if (basePerp(symbol, exchange) !== coin.toUpperCase()) return false;
  const { quote } = splitSymbol(symbol.replace("-", "/"), exchange);
  return COTATIONS_USD.includes(quote);
}

export const profilPrixHlStore = createStore<{
  projection: ProjectionPrixHl | null;
  projeter: (projection: ProjectionPrixHl | null) => void;
}>((set) => ({
  projection: null,
  projeter: p => set({ projection: p?.niveaux.length && compatiblePrixHl(p.coin) ? p : null }),
}));

function retirer() {
  const profil = profilPrixHlStore.getState();
  if (profil.projection) profil.projeter(null);
}

marketStore.subscribe((m, avant) => {
  if (m.symbol !== avant.symbol || m.exchange !== avant.exchange) retirer();
});
replayStore.subscribe(() => { if (rejeuMaitre()) retirer(); });
