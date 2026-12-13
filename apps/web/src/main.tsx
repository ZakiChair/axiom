import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { chartStyleStore } from "./store/chartStyle";
import { marketStore } from "./store/market";
import { onboardingStore } from "./store/onboarding";
import { indicatorsStore } from "./store/indicators";
import { vueAxis, vueCourbe, vueHistoriqueHl, vuePrixHl } from "./lib/vueCourbe";
import { ENTREE_FUT } from "./store/futuresHlUi";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { enablePersistence, hydrateStores } from "./store/persist";
import { startMacroHistoryPolling } from "./store/macroHistory";
import { seedMacroHistoryFromPersistedMcap } from "./store/mcap";
import { startRegimePolling } from "./store/regime";
// Effet de bord du module : pose [data-theme] sur <html> dès l'import, AVANT le
// premier rendu (pas de flash « dark -> thème persisté » au rechargement).
import "./store/theme";
import "./index.css";
import "./terminal.css";
import { initializeServerCredentials } from "./store/serverCredentials";

async function bootstrap(): Promise<void> {
  await initializeServerCredentials();

  if (vueCourbe) {
    // Ne pas restaurer ni sauvegarder les fenêtres
    // et les études du terminal principal pendant la consultation de cette vue.
    onboardingStore.setState({ completed: true });
    if (vueHistoriqueHl) ENTREE_FUT.ouvrir();
    chartStyleStore.setState({ mode: vuePrixHl ? "candles" : "line" });
    indicatorsStore.getState().setAll([{ defId: "volume", params: {} }]);
    if (vueAxis) indicatorsStore.getState().append([{ defId: "stratAxis", params: { repliConfirme: true } }]);
    marketStore.getState().setMarket({ exchange: "binance", symbol: "BTCUSDT", timeframe: vuePrixHl ? "1d" : vueAxis ? "4h" : "1h" });
  } else {
    hydrateStores();
    seedMacroHistoryFromPersistedMcap();
    enablePersistence();
  }

  // Échantillonnage central de la capitalisation totale crypto (CoinGecko n'expose
  // pas l'historique en gratuit) : construit une série persistée VERS L'AVANT,
  // lue par le panneau Macro et l'overlay du graphe. Indépendant de l'UI.
  startMacroHistoryPolling();

  // Score de régime composite (pastille SessionStrip + chapeau BRIEF) : tick 15 min,
  // les historiques sous-jacents sont cachés 1 h (data/referentiels.ts).
  startRegimePolling();

  // Point d'entrée : monte <App/> dans #root.
  const rootElement = document.getElementById("root");
  if (!rootElement) throw new Error("Élément #root introuvable dans index.html");

  // Montage isolé du SPIKE M4 : http://localhost:5173/#spike monte <WebGLSyncSpike/>,
  // sinon l'app normale. Chargé à la demande : le spike ne pèse pas sur le chargement
  // initial de l'application (budget JS d'entrée).
  const isSpike = window.location.hash === "#spike";
  const WebGLSyncSpike = lazy(() =>
    import("./spike/WebGLSyncSpike").then((m) => ({ default: m.WebGLSyncSpike })),
  );

  createRoot(rootElement).render(
    <StrictMode>
      <ErrorBoundary scope="AXIOM">
        {isSpike ? (
          <Suspense fallback={null}>
            <WebGLSyncSpike />
          </Suspense>
        ) : (
          <App />
        )}
      </ErrorBoundary>
    </StrictMode>
  );

}
void bootstrap();
