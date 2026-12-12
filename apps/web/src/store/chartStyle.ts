import { createStore } from "zustand/vanilla";

/** Préférence d’affichage commune aux vues du terminal, indépendante du marché. */
export type ChartMode = "candles" | "line";

interface ChartStyleState {
  mode: ChartMode;
  setMode: (mode: ChartMode) => void;
  toggle: () => void;
}

const KEY = "axiom:chartStyle:v1";

function modeInitial(): ChartMode {
  try {
    return localStorage.getItem(KEY) === "line" ? "line" : "candles";
  } catch {
    return "candles";
  }
}

export const chartStyleStore = createStore<ChartStyleState>((set, get) => ({
  mode: modeInitial(),
  setMode: (mode) => {
    // Un lien direct peut afficher la courbe sans changer la préférence.
    // Un choix explicite doit la mémoriser même si elle est déjà à l'écran.
    try {
      localStorage.setItem(KEY, mode);
    } catch {
      // Stockage bloqué ou plein : conserver le choix pour cette session.
    }
    if (mode !== get().mode) set({ mode });
  },
  toggle: () => get().setMode(get().mode === "line" ? "candles" : "line"),
}));
