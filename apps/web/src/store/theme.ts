/**
 * Store thème — Zustand VANILLA (hors render-loop React).
 *
 * Tient le thème courant et le persiste dans localStorage (clé `axiom:theme`,
 * distincte de `axiom:chartState` / `axiom:watchlist`). À chaque changement — et
 * une fois au boot (exécution top-level de ce module, importé tôt par main.tsx) —
 * il pose l'attribut [data-theme="…"] sur <html> (document.documentElement) ;
 * tout le reste (variables CSS, classes Tailwind sémantiques, canvas KLineChart)
 * découle de cet attribut. Poser l'attribut AVANT le premier rendu évite le flash
 * « dark -> thème persisté » au rechargement.
 */
import { createStore } from "zustand/vanilla";
import { vueCourbe } from "../lib/vueCourbe";

import { THEMES, type ThemeId } from "./themeCatalog";
import { appliquerPalette, clePalette, lirePalette, type Palette } from "./themePalette";
export { THEMES, type ThemeId } from "./themeCatalog";

/** Clé localStorage dédiée au thème. */
const STORAGE_KEY = "axiom:theme";
/** Thème par défaut (rendu historique sombre). */
const DEFAULT_THEME: ThemeId = "dark";

/** Garde de type : valeur restaurée == thème connu ? */
function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && (THEMES as readonly string[]).includes(value);
}

/** Lecture tolérante du thème persisté (localStorage indisponible / valeur invalide => défaut). */
function readPersisted(): ThemeId {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (isThemeId(raw)) return raw;
  } catch {
    /* localStorage indisponible (mode privé) : on retombe sur le défaut. */
  }
  return DEFAULT_THEME;
}

/** Pose l'attribut [data-theme] sur <html> : sélectionne le jeu de variables CSS. */
function applyTheme(theme: ThemeId): void {
  document.documentElement.setAttribute("data-theme", theme);
  appliquerPalette(lirePalette(theme));
}

export interface ThemeState {
  theme: ThemeId;
  previousTheme?: ThemeId;
  preview?: ThemeId;
  /** Change le thème : applique l'attribut, persiste, notifie les abonnés. */
  setTheme: (theme: ThemeId) => void;
}

// L'ouverture d'un lien d'aperçu ne modifie ni les préférences ni les autres fenêtres.
const apercu = vueCourbe ? new URL(location.href) : null;
const propose = apercu?.searchParams.get("theme");
const preview = isThemeId(propose) ? propose : undefined;
const enregistre = readPersisted();
export const themeStore = createStore<ThemeState>((set) => ({
  theme: preview ?? enregistre,
  preview,
  previousTheme: preview && preview !== enregistre ? enregistre : undefined,
  setTheme: (theme) => {
    applyTheme(theme); // d'abord le DOM : les abonnés (Chart) relisent des tokens à jour.
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      /* Le thème reste actif dans cette fenêtre si le stockage est désactivé. */
    }
    try {
      if (apercu?.searchParams.has("theme")) {
        apercu.searchParams.delete("theme");
        history.replaceState(history.state, "", apercu);
      }
    } catch {
      /* Le navigateur peut interdire le remplacement de l’URL. */
    }
    set(s => ({ theme, preview: undefined, previousTheme: theme === s.theme ? s.previousTheme : s.theme }));
  },
}));

// Boot : pose l'attribut dès l'import du module (avant le premier rendu de main.tsx).
applyTheme(themeStore.getState().theme);

/** Réveille les rendus canvas sans changer l'identifiant, l'URL ni la préférence. */
export function afficherCouleurs(palette: Partial<Palette>) {
  appliquerPalette(palette);
  themeStore.setState({});
}

// Les fenêtres partagent le stockage local. Ne jamais diffuser les aperçus en cours d'édition.
if (!vueCourbe) window.addEventListener("storage", ({ key }) => {
  const { theme } = themeStore.getState();
  if (key === clePalette(theme) || key === null) afficherCouleurs(lirePalette(theme));
});
