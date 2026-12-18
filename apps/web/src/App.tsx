/**
 * App — layout sombre plein écran : toolbar en haut, graphe sur le reste.
 *
 * Monte aussi les surfaces transverses : palette de commandes (⌘K), raccourcis
 * clavier globaux, runtime des alertes, et le mode plein écran (masque toolbars +
 * sidebar pour ne garder que le graphe).
 *
 * Fenêtres Bloomberg : code-splitées via React.lazy (chargées à la première
 * ouverture). Les commandes palette des panneaux à store co-localisé dans le
 * composant passent par `commands/windowPanels.ts` (windowManager only) pour ne
 * pas tirer le graphe chart/canvas au démarrage.
 */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { TerminalIcon } from "./components/TerminalIcon";
import { Toolbar } from "./components/Toolbar";
import { MobileNavigation } from "./components/MobileNavigation";
import { uiSectionsStore } from "./store/ui-sections";
import { useMobileLayout } from "./hooks/useMobileLayout";
import { SessionStrip } from "./components/SessionStrip";
import { TickerBand } from "./components/TickerBand";
import { ChartGrid } from "./chart/ChartGrid";
import { voirSignalAxis, vueAxis, vueCourbe } from "./lib/vueCourbe";
import { MarketHeader } from "./components/MarketHeader";

import { HealthPanel } from "./components/HealthPanel";
import { indicatorMenuUiStore } from "./store/indicator-menu-ui";
import { themeStore } from "./store/theme";
import { THEME_LABEL } from "./store/themeCatalog";
import { settingsUiStore } from "./store/settings-ui";
import { ecoCommands } from "./store/eco";
import { commandes as newsCommands } from "./store/news";
import { commandes as tickerCommands } from "./store/tickerBand";
import { commandes as onchainCommands } from "./store/onchain";
import { commandes as portfolioCommands } from "./store/portfolio";
import { commandes as notesCommands } from "./store/notes";
import { commandes as derivChartCommands } from "./store/derivatives-chart";
import { commandes as liqMarksCommands } from "./chart/liquidationMarkers";
// Niveaux clés du chart maître : bascule persistée + familles (code des sources chargé à la demande).
import { commandesNiveauxOverlays } from "./chart/niveauxOverlays";
// Niveaux de liquidation ESTIMÉS (modèle levier sur l'OI) — l'import démarre le fetch OI
// singleton (effet de bord) ; couche indépendante de la heatmap réelle.
import { commandes as liqEstCommands } from "./chart/liquidationEstimates";
// Niveaux de liquidation RÉELS Hyperliquid (top adresses, via le daemon) — l'import démarre le
// singleton de rafraîchissement (effet de bord) ; 3e couche indépendante du même contrôleur.
import { commandes as hlLiqCommands } from "./data/hyperliquidLiq";
import { commandes as domCommands } from "./store/dom-ui";
import { commandes as replayCommands } from "./store/replay";
import { chartLayoutStore, type ChartLayoutMode } from "./store/chart-layout";
import { commandes as globeCommands } from "./store/globe-ui";
import { commandesOnboarding, onboardingStore } from "./store/onboarding";
import { commandesPlaybooks } from "./data/playbooks";
import {
  commandesBacktest,
  commandesDepthHeat,
  commandesScreener,
  commandesSignaux,
  commandesTradeMarkers,
  commandesWhaleBubbles,
  windowPanelCommands,
} from "./commands/windowPanels";
import { enregistrerCommandes, paletteStore, type Commande } from "./commands/registry";
import { useRaccourcisGlobaux, fullscreenStore } from "./commands/hotkeys";
import { demarrerAlertesDifferees } from "./alerts/demarrageDiffere";
import { demarrerMoteurPaper } from "./store/paper";
import { Toasts } from "./components/Toasts";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { windowManagerStore } from "./store/windowManager";

// ─────────────────────────── Commandes de disposition multi-chart (Phase 4) ───────────────────────────

/**
 * Commandes de palette pour la grille multi-chart. chart-layout n'exporte PAS ses propres
 * commandes (à la différence des fenêtres DOM/BT/REPLAY) : on définit donc ici l'équivalent
 * des mnémoniques GRID demandés. Elles pilotent le store vanilla `chartLayoutStore` (basse
 * fréquence), lequel est déjà lu par la barre flottante de ChartGrid et le sélecteur Toolbar.
 */
const GRID_MODES: { mnemonique: string; mode: ChartLayoutMode; libelle: string; mots: string[] }[] = [
  { mnemonique: "GRID1", mode: "1", libelle: "Disposition — 1 graphe", mots: ["un", "single", "solo"] },
  { mnemonique: "GRID2", mode: "2h", libelle: "Disposition — 2 côte à côte", mots: ["deux", "horizontal", "cote"] },
  { mnemonique: "GRID2V", mode: "2v", libelle: "Disposition — 2 empilés", mots: ["deux", "vertical", "empiles"] },
  { mnemonique: "GRID4", mode: "2x2", libelle: "Disposition — 2×2 (4 graphes)", mots: ["quatre", "2x2", "grille"] },
];

const commandesGrille: Commande[] = GRID_MODES.map((g) => ({
  id: `layout:${g.mode}`,
  mnemonique: g.mnemonique,
  libelle: g.libelle,
  categorie: "action",
  motsCles: ["disposition", "layout", "grille", "multi-chart", "chart", ...g.mots],
  apercu: "Change la disposition de la grille de graphes",
  action: () => chartLayoutStore.getState().setLayout(g.mode),
}));

// ─────────────────────────── Greffe des commandes de palette ───────────────────────────

/**
 * Enregistre les commandes de palette des fenêtres (point d'extension ADDITIF,
 * idempotent par `id`). Fait à l'IMPORT — donc AVANT le premier rendu de la
 * palette. Les panneaux à store co-localisé dans le composant passent par
 * `windowPanelCommands` (pas d'import des fenêtres lourdes).
 */
enregistrerCommandes([
  ...ecoCommands,
  ...newsCommands,
  ...onchainCommands,
  ...portfolioCommands,
  ...notesCommands,
  // EQS : bascule directe, sans charger store/screener (cf. commands/windowPanels.ts).
  ...commandesScreener,
  // Vue Signaux d'EQS (SIG : scan de setups), sans charger store/signaux (cf. commands/windowPanels.ts).
  ...commandesSignaux,
  // Sous-panes OI/funding SUR le chart + marqueurs trades/notes (MARKS : contrôleur chargé
  // au premier usage, cf. commands/windowPanels.ts ; marqueurs éco : chargés avec EcoWindow).
  ...derivChartCommands,
  ...commandesTradeMarkers,
  ...liqMarksCommands,
  ...liqEstCommands,
  ...hlLiqCommands,
  // WHALE : bulles de prints, contrôleur chargé au premier usage (cf. commands/windowPanels.ts).
  ...commandesWhaleBubbles,
  // BOOK : heatmap du carnet, module chargé au premier usage (cf. commands/windowPanels.ts).
  ...commandesDepthHeat,
  ...commandesNiveauxOverlays,
  // Fenêtres Phase 4 (DOM/BT/REPLAY) + grille multi-chart.
  ...domCommands,
  // BT : bascule directe, sans charger store/backtest (cf. commands/windowPanels.ts).
  ...commandesBacktest,
  ...replayCommands,
  ...commandesGrille,
  {
    id: "vue:focus", mnemonique: "FOCUS", libelle: "Mode Focus", categorie: "action",
    motsCles: ["focus", "plein écran", "graphique", "concentration"],
    apercu: "Masquer ou retrouver les panneaux et les fenêtres",
    action: () => fullscreenStore.getState().basculer(),
  },
  // GLOBE + bandeau ticker.
  ...globeCommands,
  ...tickerCommands,
  // CORR / MAP / TERM / OMON / RATE / COT / SEAG / VOL / FUND / BRIEF via windowManager.
  ...windowPanelCommands,
  // Onboarding premier lancement (⌘K → ONBOARD pour rejouer).
  ...commandesOnboarding,
  // Playbooks 1-clic (⌘K → PLAY / PLAY-SCALP / PLAY-FADE / PLAY-FOMC / PLAY-RISK / PLAY-OPT).
  ...commandesPlaybooks,
]);

// ─────────────────────────── Fenêtres lazy (code-splitting) ───────────────────────────

const WindowLayer = lazy(() => import("./WindowLayer"));
const FocusControls = lazy(() => import("./components/FocusControls"));
const SettingsPanel = lazy(() => import("./components/SettingsPanel").then(m => ({ default: m.SettingsPanel })));
// Panneau Alertes de la sidebar : lazy comme les fenêtres (chunk hors budget initial).
// Le runtime d'alertes est différé lui aussi (`alerts/demarrageDiffere`) : aucun import
// statique de `alerts/runtime` ici (garde-fou : chargementInitial.test.ts).
const AlertsPanel = lazy(() => import("./components/AlertsPanel").then(m => ({ default: m.AlertsPanel })));
const OnboardingOverlay = lazy(() => import("./components/OnboardingOverlay").then(m => ({ default: m.OnboardingOverlay })));
const CommandPalette = lazy(() => import("./components/CommandPalette").then(m => ({ default: m.CommandPalette })));

/** Repli Suspense d'AlertsPanel : en-tête « Alertes » statique, même hauteur/typo
 *  que le header de `SidebarSection` replié (son état par défaut). */
function AlertsPanelFallback() {
  return (
    <section className="flex shrink-0 flex-col border-t border-border">
      <header className="flex items-center justify-between gap-2 px-3 py-2">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="w-2 text-[9px] leading-none text-text-dim">
            ▶
          </span>
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-dim">
            Alertes
          </span>
        </span>
      </header>
    </section>
  );
}

const DrawingToolbar = lazy(() => import("./components/DrawingToolbar").then(m => ({ default: m.DrawingToolbar })));
const ChartLayers = lazy(() => import("./components/ChartLayers").then(m => ({ default: m.ChartLayers })));
const Watchlist = lazy(() => import("./components/Watchlist").then(m => ({ default: m.Watchlist })));
const CompareControl = lazy(() => import("./components/CompareControl").then(m => ({ default: m.CompareControl })));

export function App() {
  const [marketHeader, setMarketHeader] = useState<HTMLDivElement | null>(null);
  const [sidebarOverride, setSidebarOverride] = useState<boolean | null>(null);
  const [compact, setCompact] = useState(() => window.innerWidth < 1050);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 1049px)");
    const update = () => setCompact(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const mobile = useMobileLayout();
  const [panneauxOuverts, setPanneauxOuverts] = useState(false);
  const [panneauxCharges, setPanneauxCharges] = useState(!mobile);
  const [dessinsOuverts, setDessinsOuverts] = useState(false);
  const [optionsOuvertes, setOptionsOuvertes] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panneauxRef = useRef<HTMLElement>(null);
  const openSettings = useStore(settingsUiStore, (s) => s.openSettings);
  const reglagesOuverts = useStore(settingsUiStore, (s) => s.open);
  const onboardingTermine = useStore(onboardingStore, (s) => s.completed);
  const paletteOuverte = useStore(paletteStore, (s) => s.ouvert);
  const [paletteChargee, setPaletteChargee] = useState(paletteOuverte);
  const [reglagesCharges, setReglagesCharges] = useState(reglagesOuverts);
  // Chargé à la première ouverture, puis conservé pour préserver les brouillons.
  useEffect(() => { if (reglagesOuverts) setReglagesCharges(true); }, [reglagesOuverts]);
  useEffect(() => { if (paletteOuverte) setPaletteChargee(true); }, [paletteOuverte]);
  const apercuTheme = useStore(themeStore, (s) => s.preview);
  const plein = useStore(fullscreenStore, (s) => s.plein);
  const fenetresOuvertes = useStore(windowManagerStore, s => Object.values(s.windows).some(w => w.open));
  const chartAreaRef = useRef<HTMLDivElement>(null);
  const etaitEnFocus = useRef(false);
  useLayoutEffect(() => {
    // Laisser la commande WS placer le curseur dans son propre formulaire mobile.
    if (etaitEnFocus.current && !plein && document.activeElement === document.body &&
        !rootRef.current?.querySelector(".axiom-toolbar [aria-haspopup=menu][aria-expanded=true]")) {
      const cible = mobile ? 'button[aria-controls="options-graphe"]' : ".focus-entry";
      rootRef.current?.querySelector<HTMLButtonElement>(cible)?.focus({ preventScroll: true });
    }
    etaitEnFocus.current = plein;
  }, [plein, mobile]);
  const panneauxMasques = plein || (mobile ? !panneauxOuverts : (sidebarOverride ?? compact));
  const fermerFeuilles = useCallback(() => {
    setPanneauxOuverts(false);
    setDessinsOuverts(false);
    setOptionsOuvertes(false);
  }, []);

  // Une commande MON, ALRT ou SANTE doit aussi révéler un panneau masqué.
  useEffect(() => uiSectionsStore.subscribe(({ target }) => {
    if (target === null) return;
    fullscreenStore.getState().definir(false);
    if (mobile) {
      setDessinsOuverts(false);
      setOptionsOuvertes(false);
      setPanneauxOuverts(true);
    } else if (panneauxMasques) {
      setSidebarOverride(false);
    }
  }), [mobile, panneauxMasques]);

  // Même durée de vie que la sidebar desktop après sa première utilisation :
  // fermer le tiroir ne doit pas jeter le formulaire d'alerte en cours.
  useEffect(() => {
    if (!mobile || panneauxOuverts) setPanneauxCharges(true);
  }, [mobile, panneauxOuverts]);
  useLayoutEffect(() => {
    if (panneauxRef.current) panneauxRef.current.inert = panneauxMasques;
  }, [panneauxMasques, panneauxCharges]);

  // Toutes les entrées vers une fenêtre (menu, ticker, raccourci, restauration)
  // révèlent le contenu demandé plutôt que de le laisser sous un tiroir.
  useEffect(() => windowManagerStore.subscribe((next, prev) => {
    if (next.windows !== prev.windows && Object.entries(next.windows).some(([id, w]) => {
      const avant = prev.windows[id];
      return w.open && !w.minimized && (!avant?.open || avant.minimized || avant.z !== w.z);
    })) {
      fullscreenStore.getState().definir(false);
      fermerFeuilles();
    }
  }), [fermerFeuilles]);

  // Révéler l'éditeur demandé depuis le graphe ou une commande en mode Focus.
  useEffect(() => indicatorMenuUiStore.subscribe(s => {
    if (s.open) fullscreenStore.getState().definir(false);
  }), []);

  useEffect(() => {
    if (!mobile || reglagesOuverts || paletteOuverte || plein) {
      setPanneauxOuverts(false);
      setDessinsOuverts(false);
      setOptionsOuvertes(false);
    }
  }, [mobile, reglagesOuverts, paletteOuverte, plein]);

  useEffect(() => {
    if (!panneauxOuverts && !dessinsOuverts) return;
    const echap = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setPanneauxOuverts(false); setDessinsOuverts(false); }
    };
    document.addEventListener("keydown", echap);
    return () => document.removeEventListener("keydown", echap);
  }, [panneauxOuverts, dessinsOuverts]);

  // Écouteur clavier global unique (TF, toggles, plein écran, palette…).
  useRaccourcisGlobaux();

  // Runtime des alertes : chargé par import() hors du chargement initial, puis démarré une
  // fois pour toute la session (double montage React StrictMode : le montage annulé ne
  // démarre rien). Échec de chargement signalé et retenté ; arrêté au démontage.
  useEffect(() => demarrerAlertesDifferees(), []);

  // Moteur paper trading : démarrage idempotent (StrictMode-safe). Ne souscrit aux tickers
  // que s'il y a des ordres/positions actifs ; dort sinon (aucun coût réseau).
  useEffect(() => {
    const stop = demarrerMoteurPaper();
    return () => stop();
  }, []);

  // Zone de travail des fenêtres flottantes = la zone du graphe (exclut toolbar/barre
  // de dessin/panneau latéral) — mesurée sur ce div, PAS sur window.innerWidth/innerHeight.
  const mesurer = useCallback(() => {
    const el = chartAreaRef.current;
    if (!el || plein) return;
    const rect = el.getBoundingClientRect();
    if (mobile) {
      // Les dimensions du téléphone ne remplacent jamais celles du bureau.
      const style = rootRef.current?.style;
      style?.setProperty("--mobile-workspace-x", `${rect.x}px`);
      style?.setProperty("--mobile-workspace-y", `${rect.y}px`);
      style?.setProperty("--mobile-workspace-width", `${rect.width}px`);
      style?.setProperty("--mobile-workspace-height", `${rect.height}px`);
    } else {
      windowManagerStore.getState().setWorkspace({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
    }
  }, [mobile, plein]);
  useLayoutEffect(() => {
    const el = chartAreaRef.current;
    // Les dimensions du mode Focus sont temporaires.
    if (!el || plein) return;
    let minuteur: ReturnType<typeof setTimeout> | undefined;
    mesurer();
    const observer = new ResizeObserver(() => {
      if (minuteur !== undefined) clearTimeout(minuteur);
      minuteur = setTimeout(mesurer, 150);
    });
    observer.observe(el);
    return () => {
      if (minuteur !== undefined) clearTimeout(minuteur);
      observer.disconnect();
    };
  }, [mesurer, plein]);

  return (
    <div ref={rootRef} className={`axiom-app flex h-screen w-full flex-col overflow-hidden bg-bg text-text${mobile ? " axiom-mobile" : ""}`}>
      {/* Plein écran : toolbars et sidebar masquées, le graphe occupe tout l'écran. */}
      {!plein && <Toolbar marketHeaderRef={setMarketHeader} sidebarVisible={!panneauxMasques}
        onToggleSidebar={() => setSidebarOverride(!panneauxMasques)} optionsOuvertes={optionsOuvertes} onOptionsChange={(open) => {
        setOptionsOuvertes(open);
        if (open) { setPanneauxOuverts(false); setDessinsOuverts(false); }
      }} />}
      {/* min-h-0 indispensable pour que le graphe (flex-1) prenne une hauteur réelle. */}
      <main className="relative flex min-h-0 flex-1">
        {/* Barre d'outils de dessin verticale, à gauche du graphe. */}
        {!plein && (
          <ErrorBoundary scope="Outils de dessin" compact recovery="reload">
            <Suspense fallback={mobile ? null : <div aria-hidden className="w-[54px] shrink-0" />}>
              <DrawingToolbar mobileOpen={dessinsOuverts} onClose={() => setDessinsOuverts(false)} />
            </Suspense>
          </ErrorBoundary>
        )}
        {/* min-w-0 : la grille de graphes peut rétrécir face aux panneaux latéraux. */}
        <div ref={chartAreaRef} className="relative isolate z-0 min-w-0 flex-1">
          <ErrorBoundary scope="Graphiques">
            <MarketHeader.Provider value={marketHeader}><ChartGrid /></MarketHeader.Provider>
          </ErrorBoundary>
        </div>
        {/* Le même panneau sert de colonne à droite et de tiroir sur téléphone. */}
        {(!mobile || panneauxOuverts || panneauxCharges) && (
          <aside ref={panneauxRef} id="panneaux-terminal" aria-label="Panneaux du terminal"
            role={mobile ? "dialog" : undefined}
            aria-hidden={panneauxMasques || undefined}
            style={{ display: panneauxMasques ? "none" : undefined }}
            className={`${mobile ? "axiom-mobile-sidebar" : "axiom-sidebar flex shrink-0"} flex-col min-h-0 overflow-y-auto border-l border-border bg-surface`}>
            {mobile && <div className="flex shrink-0 items-center justify-between px-3 py-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-dim">
                Panneaux
              </span>
              <button
                type="button"
                onClick={openSettings}
                aria-label="Ouvrir les réglages"
                title="Réglages"
                className="rounded p-1 text-text-dim transition hover:bg-surface hover:text-text"
              >
                <span aria-hidden className="text-sm leading-none">
                  ⚙
                </span>
              </button>
              {mobile && <button type="button" aria-label="Fermer les panneaux" onClick={() => setPanneauxOuverts(false)}
                className="rounded px-3 text-text-dim">✕</button>}
            </div>}
            <ErrorBoundary scope="Liste de suivi" compact recovery="reload">
              <Suspense fallback={<div className="p-4 text-sm text-text-dim">Chargement du suivi…</div>}>
                <Watchlist />
                <ChartLayers />
              </Suspense>
            </ErrorBoundary>
            {/* Le chunk du panneau dépend de celui du runtime des alertes : s'il manque, seule
                cette section propose de recharger, le reste du terminal reste en place. */}
            <ErrorBoundary scope="Alertes" compact recovery="reload">
              <Suspense fallback={<AlertsPanelFallback />}>
                <AlertsPanel />
              </Suspense>
            </ErrorBoundary>
            <ErrorBoundary scope="Comparaison" compact recovery="reload">
              <Suspense fallback={null}><CompareControl /></Suspense>
            </ErrorBoundary>
            <HealthPanel />
          </aside>
        )}
      </main>

      {!plein && <footer className="axiom-status">
        <SessionStrip />
        {vueCourbe ? <div className="terminal-preview">
          {vueAxis
            ? <button type="button" title="Retrouver le dernier signal AXIS" onClick={() => voirSignalAxis()}>AXIS · Dernier signal</button>
            : apercuTheme
              ? <button className="theme-save" type="button" onClick={() => themeStore.getState().setTheme(apercuTheme)}>
                  Conserver {THEME_LABEL[apercuTheme]}
                </button>
              : "Graphique temporaire"}
          <a href={location.pathname}>Retrouver ma session</a>
        </div> : <TickerBand />}
      </footer>}
      {fenetresOuvertes && (
        <ErrorBoundary scope="Fenêtres" compact recovery="reload">
          <Suspense fallback={<span role="status" className="text-xs text-text-dim">Ouverture des fenêtres…</span>}>
            <WindowLayer masque={plein} mesurer={mesurer} onNavigate={fermerFeuilles}
              feuilleOuverte={mobile && (panneauxOuverts || dessinsOuverts || optionsOuvertes)} />
          </Suspense>
        </ErrorBoundary>
      )}
      {mobile && !plein && <MobileNavigation panneauxOuverts={panneauxOuverts} dessinsOuverts={dessinsOuverts}
        onNavigate={fermerFeuilles}
        onPanneaux={() => { setPanneauxOuverts((o) => !o); setDessinsOuverts(false); setOptionsOuvertes(false); }}
        onDessins={() => {
          if (!dessinsOuverts) windowManagerStore.getState().minimizeAll();
          setDessinsOuverts((o) => !o); setPanneauxOuverts(false); setOptionsOuvertes(false);
        }} />}

      {plein && (
        <div role="group" aria-label="Mode Focus" className="focus-dock">
          <strong><TerminalIcon name="focus" size={16} /> Focus</strong>
          <ErrorBoundary scope="Outils du mode Focus" compact recovery="reload">
            <Suspense fallback={null}><FocusControls /></Suspense>
          </ErrorBoundary>
          <button type="button" aria-label="Quitter le mode Focus" title="Quitter le plein écran (Échap)"
            onClick={() => fullscreenStore.getState().definir(false)}>Quitter <kbd>Échap</kbd></button>
        </div>
      )}
      <Suspense fallback={null}>{(reglagesOuverts || reglagesCharges) && <SettingsPanel />}</Suspense>
      <Suspense fallback={null}>{(paletteOuverte || paletteChargee) && <CommandPalette />}</Suspense>
      {/* Premier lancement : 3 étapes (masqué si completed ; ⌘K ONBOARD pour rejouer). */}
      <Suspense fallback={null}>{!onboardingTermine && <OnboardingOverlay />}</Suspense>
      {/* Toasts de feedback (export PNG, workspace, playbook, sauvegarde) — coin bas-droit. */}
      <Toasts />
    </div>
  );
}
