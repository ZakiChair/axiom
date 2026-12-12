import { lazy, Suspense, useLayoutEffect, type ComponentType, type LazyExoticComponent } from "react";
import { WINDOW_REGISTRY, type WindowId } from "./store/windowManager";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { FloatingWindow } from "./components/FloatingWindow";
import { Taskbar } from "./components/Taskbar";
import { SnapOverlay } from "./components/SnapOverlay";

type FenetreComp = ComponentType<Record<string, never>>;

/** Chargeurs dynamiques : un chunk par fenêtre, chargé à la première ouverture. */
const WINDOW_COMPONENTS: Record<WindowId, LazyExoticComponent<FenetreComp>> = {
  derivatives: lazy(() =>
    import("./components/DerivativesWindow").then((m) => ({ default: m.DerivativesWindow })),
  ),
  fundingMatrix: lazy(() =>
    import("./components/FundingMatrixWindow").then((m) => ({ default: m.FundingMatrixWindow })),
  ),
  liquidations: lazy(() =>
    import("./components/LiquidationsWindow").then((m) => ({ default: m.LiquidationsWindow })),
  ),
  eco: lazy(() => import("./components/EcoWindow").then((m) => ({ default: m.EcoWindow }))),
  news: lazy(() => import("./components/NewsWindow").then((m) => ({ default: m.NewsWindow }))),
  corr: lazy(() => import("./components/CorrWindow").then((m) => ({ default: m.CorrWindow }))),
  onchain: lazy(() => import("./components/OnchainWindow").then((m) => ({ default: m.OnchainWindow }))),
  marketMap: lazy(() =>
    import("./components/MarketMapWindow").then((m) => ({ default: m.MarketMapWindow })),
  ),
  portfolio: lazy(() =>
    import("./components/PortfolioWindow").then((m) => ({ default: m.PortfolioWindow })),
  ),
  notes: lazy(() => import("./components/NotesWindow").then((m) => ({ default: m.NotesWindow }))),
  screener: lazy(() =>
    import("./components/ScreenerWindow").then((m) => ({ default: m.ScreenerWindow })),
  ),
  termStructure: lazy(() =>
    import("./components/TermStructureWindow").then((m) => ({ default: m.TermStructureWindow })),
  ),
  options: lazy(() =>
    import("./components/OptionsWindow").then((m) => ({ default: m.OptionsWindow })),
  ),
  dom: lazy(() => import("./components/DomWindow").then((m) => ({ default: m.DomWindow }))),
  backtest: lazy(() =>
    import("./components/BacktestWindow").then((m) => ({ default: m.BacktestWindow })),
  ),
  replay: lazy(() => import("./components/ReplayWindow").then((m) => ({ default: m.ReplayWindow }))),
  macroRates: lazy(() =>
    import("./components/MacroRatesWindow").then((m) => ({ default: m.MacroRatesWindow })),
  ),
  cot: lazy(() => import("./components/CotWindow").then((m) => ({ default: m.CotWindow }))),
  seasonality: lazy(() =>
    import("./components/SeasonalityWindow").then((m) => ({ default: m.SeasonalityWindow })),
  ),
  vol: lazy(() => import("./components/VolWindow").then((m) => ({ default: m.VolWindow }))),
  fund: lazy(() => import("./components/FundWindow").then((m) => ({ default: m.FundWindow }))),
  brief: lazy(() => import("./components/BriefWindow").then((m) => ({ default: m.BriefWindow }))),
  globe: lazy(() => import("./components/GlobeWindow").then((m) => ({ default: m.GlobeWindow }))),
  stablecoins: lazy(() =>
    import("./components/StablecoinsWindow").then((m) => ({ default: m.StablecoinsWindow })),
  ),
  squeeze: lazy(() =>
    import("./components/SqueezeWindow").then((m) => ({ default: m.SqueezeWindow })),
  ),
  cbprem: lazy(() =>
    import("./components/CbpremWindow").then((m) => ({ default: m.CbpremWindow })),
  ),
  dist: lazy(() => import("./components/DistWindow").then((m) => ({ default: m.DistWindow }))),
  netliq: lazy(() =>
    import("./components/NetliqWindow").then((m) => ({ default: m.NetliqWindow })),
  ),
  data: lazy(() => import("./components/DataWindow").then((m) => ({ default: m.DataWindow }))),
  expy: lazy(() => import("./components/ExpyWindow").then((m) => ({ default: m.ExpyWindow }))),
  paper: lazy(() => import("./components/PaperWindow").then((m) => ({ default: m.PaperWindow }))),
  mine: lazy(() => import("./components/MineWindow").then((m) => ({ default: m.MineWindow }))),
  whales: lazy(() => import("./components/WhalesWindow").then((m) => ({ default: m.WhalesWindow }))),
  cycle: lazy(() => import("./components/CycleWindow").then((m) => ({ default: m.CycleWindow }))),
  btcPowerLaw: lazy(() =>
    import("./components/BtcPowerLawWindow").then((m) => ({ default: m.BtcPowerLawWindow })),
  ),
  evts: lazy(() => import("./components/EvtsWindow").then((m) => ({ default: m.EvtsWindow }))),
  scen: lazy(() => import("./components/ScenWindow").then((m) => ({ default: m.ScenWindow }))),
  mcap: lazy(() => import("./components/McapWindow").then((m) => ({ default: m.McapWindow }))),
  sect: lazy(() => import("./components/SectWindow").then((m) => ({ default: m.SectWindow }))),
};

/** Placeholder discret pendant le chargement du chunk de la fenêtre. */
function FenetreFallback() {
  return <div className="p-3 text-xs text-text-dim">Chargement…</div>;
}

/** Charger le cadre des fenêtres à la première ouverture. La barre des tâches
 * garde sa place dans le flux, les fenêtres masquées gardent leurs brouillons. */
export default function WindowLayer({ masque, mesurer, onNavigate, feuilleOuverte }: {
  mesurer: () => void;
  masque: boolean;
  onNavigate: () => void;
  feuilleOuverte: boolean;
}) {
  // La première barre des tâches prend sa place après le chargement du module.
  // Ajuster les fenêtres dès ce rendu, avant le délai de redimensionnement.
  useLayoutEffect(mesurer, [mesurer]);
  return (
    <div className={masque ? "hidden" : "contents"}>
      <Taskbar onNavigate={onNavigate} feuilleOuverte={feuilleOuverte} />
      {/* Fenêtres Bloomberg : chunk chargé à la première ouverture. Sur mobile,
          les fenêtres réduites restent montées pour conserver leurs brouillons. */}
      {WINDOW_REGISTRY.map((entry) => {
        const Contenu = WINDOW_COMPONENTS[entry.id];
        if (!Contenu) return null;
        return (
          <FloatingWindow key={entry.id} id={entry.id} title={entry.title} mnemonic={entry.mnemonic}>
            <ErrorBoundary scope={entry.title} compact recovery="reload">
              <Suspense fallback={<FenetreFallback />}>
                <Contenu />
              </Suspense>
            </ErrorBoundary>
          </FloatingWindow>
        );
      })}
      <SnapOverlay />
    </div>
  );
}
