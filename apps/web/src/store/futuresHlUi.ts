/** Navigation partagée par le catalogue, la commande FUT et les onglets de LIQ. */
import { createStore } from "zustand/vanilla";
import { mirrorOpenState, windowManagerStore } from "./windowManager";

export type OngletLiq = "live" | "historique" | "futures";
export const liquidationsUiStore = createStore<{ open: boolean; onglet: OngletLiq }>(() => ({
  open: false,
  onglet: "live",
}));

mirrorOpenState("liquidations", liquidationsUiStore);
// Une réduction conserve l’onglet. Une nouvelle ouverture via LIQ repart du flux usuel.
liquidationsUiStore.subscribe((etat, avant) => {
  if (avant.open && !etat.open) liquidationsUiStore.setState({ onglet: "live" });
});

export const ENTREE_FUT = {
  mnemonique: "FUT",
  libelle: "Futures Hyperliquid",
  ouvrir: () => {
    liquidationsUiStore.setState({ onglet: "futures" });
    windowManagerStore.getState().openWindow("liquidations");
  },
};
