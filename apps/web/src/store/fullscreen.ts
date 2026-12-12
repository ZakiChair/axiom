import { createStore } from "zustand/vanilla";

export interface FullscreenState {
  /** true = chart plein écran (sidebar + toolbars masquées). */
  plein: boolean;
  /** Bascule le plein écran. */
  basculer: () => void;
  /** Force un état plein écran. */
  definir: (plein: boolean) => void;
}

/**
 * Store « plein écran » — VANILLA (hors render-loop). Éphémère : NON persisté.
 * Lu par App.tsx pour masquer la sidebar et les barres d'outils.
 */
export const fullscreenStore = createStore<FullscreenState>((set, get) => ({
  plein: false,
  basculer: () => set({ plein: !get().plein }),
  definir: (plein) => set({ plein }),
}));
