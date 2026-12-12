/**
 * Tests du store des workspaces (presets nommés). Logique pure de sélection/snapshot :
 * on vérifie enregistrement, application via les setters des stores, renommage,
 * suppression, l'auto-maj du « Défaut » au moment de le quitter, et la normalisation
 * défensive d'un contenu persisté corrompu.
 *
 * workspaces.ts tire `priceScaleStore` (chart/Chart) et `themeStore` (store/theme), tous
 * deux non évaluables hors navigateur (klinecharts / accès `document`). On les neutralise
 * par de vrais stores vanilla minimaux — même approche que registry.test.ts / persist.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../chart/Chart", async () => {
  const { createStore } = await import("zustand/vanilla");
  const priceScaleStore = createStore<{ type: string; setType: (t: string) => void }>((set) => ({
    type: "normal",
    setType: (type) => set({ type }),
  }));
  return { priceScaleStore };
});

vi.mock("../store/theme", async () => {
  const { createStore } = await import("zustand/vanilla");
  const { THEMES } = await import("./themeCatalog");
  const themeStore = createStore<{ theme: string; setTheme: (t: string) => void }>((set) => ({
    theme: "dark",
    setTheme: (theme) => set({ theme }),
  }));
  return { THEMES, themeStore };
});

import { marketStore } from "./market";
import { demarrerSyncTimeframes } from "./chart-sync-timeframes";
import { chartLayoutStore, snapshotLayout } from "./chart-layout";
import { chartStyleStore } from "./chartStyle";
import { indicatorsStore } from "./indicators";
import { compareStore } from "./compare";
import { orderflowStore } from "./orderflow";
import { volumeProfileStore } from "./volumeProfile";
import { revenueStore } from "./revenue";
import { macroOverlayStore } from "./macro-overlays";
import { uiSectionsStore } from "./ui-sections";
import { priceScaleStore } from "../chart/Chart";
import { themeStore } from "../store/theme";
import { THEMES } from "./themeCatalog";
import { windowManagerStore } from "./windowManager";
import {
  workspacesStore,
  DEFAULT_WORKSPACE_ID,
  PRESETS_METIERS_WORKSPACES,
  appliquerPresetMetier,
  type WorkspaceContent,
} from "./workspaces";

/** Mock localStorage en mémoire (la persistance interne du store écrit dessus). */
function installMockLocalStorage(): void {
  const data = new Map<string, string>();
  const mock: Storage = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
    clear: () => data.clear(),
    key: (i) => Array.from(data.keys())[i] ?? null,
    get length() {
      return data.size;
    },
  };
  (globalThis as { localStorage?: Storage }).localStorage = mock;
}

/** Contenu de workspace vierge (session baseline). */
function contenuVierge(): WorkspaceContent {
  return {
    exchange: "binance",
    symbol: "BTCUSDT",
    timeframe: "1m",
    indicators: [],
    orderflow: false,
    volumeProfile: false,
    revenue: false,
    compare: [],
    macroOverlays: [],
    theme: "dark",
    sections: {},
    priceScale: "normal",
    windowGeometry: {},
  };
}

/** Retrouve un workspace par nom. */
function parNom(name: string) {
  return workspacesStore.getState().workspaces.find((w) => w.name === name);
}

beforeEach(() => {
  installMockLocalStorage();
  marketStore.setState({ exchange: "binance", symbol: "BTCUSDT", timeframe: "1m", candles: [] });
  chartLayoutStore.setState(chartLayoutStore.getInitialState());
  chartStyleStore.setState({ mode: "candles" });
  indicatorsStore.setState({ indicators: [] });
  compareStore.getState().clear();
  orderflowStore.getState().setEnabled(false);
  volumeProfileStore.getState().setEnabled(false);
  revenueStore.getState().setEnabled(false);
  macroOverlayStore.getState().setEnabled([]);
  uiSectionsStore.getState().setAll({});
  priceScaleStore.getState().setType("normal");
  themeStore.getState().setTheme("dark");
  // Un unique « Défaut » vierge, actif.
  workspacesStore.setState({
    workspaces: [{ id: DEFAULT_WORKSPACE_ID, name: "Défaut", content: contenuVierge() }],
    currentId: DEFAULT_WORKSPACE_ID,
    erreurStockage: false,
  });
});

describe("workspacesStore — enregistrer / appliquer", () => {
  it.each([false, true])("préserve des unités incompatibles même si le graphique secondaire est actif (démarrage différé %s)", (differe) => {
    const grille = chartLayoutStore.getState();
    grille.setLayout("2h");
    grille.setSlotMarket(1, { exchange: "bybit", symbol: "ETHUSDT", timeframe: "1m" });
    let arreter = demarrerSyncTimeframes();
    try {
      grille.setSyncOption("syncTimeframe", true);
      marketStore.getState().setTimeframe("12M");
      grille.setFocus(1);
      expect(chartLayoutStore.getState().slots[0].timeframe).toBe("1m");
      workspacesStore.getState().saveAs("Deux sources");
      grille.setSyncOption("syncTimeframe", false);
      marketStore.getState().setTimeframe("1h");
      if (differe) arreter();
      workspacesStore.getState().apply(parNom("Deux sources")!.id, true);
      if (differe) arreter = demarrerSyncTimeframes();
      expect(marketStore.getState().timeframe).toBe("12M");
      expect(chartLayoutStore.getState().slots[0].timeframe).toBe("1m");
      expect(chartLayoutStore.getState().focus).toBe(1);
      grille.setSlotTimeframe(1, "4h");
      expect(marketStore.getState().timeframe).toBe("4h");
    } finally {
      arreter();
    }
  });

  it("signale le refus d’écriture, conserve la session et réessaie tout au prochain changement", () => {
    const cle = "axiom:workspaces:v1";
    const ws = workspacesStore.getState();
    ws.saveAs("Ancien");
    const premier = workspacesStore.getState().currentId;
    const avant = localStorage.getItem(cle);
    const ecrire = localStorage.setItem;
    const stockage = vi.spyOn(localStorage, "setItem").mockImplementation((k, valeur) => {
      if (k === cle) throw new DOMException("Stockage plein", "QuotaExceededError");
      ecrire(k, valeur);
    });
    try {
      ws.saveAs("Suivi");
      const id = workspacesStore.getState().currentId;
      expect(workspacesStore.getState().erreurStockage).toBe(true);
      ws.rename(id, "Analyse");
      chartLayoutStore.getState().setLayout("2h");
      ws.updateCurrent();
      expect(parNom("Analyse")?.content.chartLayout?.layout).toBe("2h");
      ws.remove(premier);
      expect(parNom("Ancien")).toBeUndefined();
      ws.apply(DEFAULT_WORKSPACE_ID);
      expect(workspacesStore.getState().currentId).toBe(DEFAULT_WORKSPACE_ID);
      expect(workspacesStore.getState().erreurStockage).toBe(true);
      expect(localStorage.getItem(cle)).toBe(avant);
    } finally {
      stockage.mockRestore();
    }
    ws.saveAs("Autre");
    expect(workspacesStore.getState().erreurStockage).toBe(false);
    const resultat = JSON.parse(localStorage.getItem(cle) ?? "{}");
    expect(resultat.workspaces.map((w: { name: string }) => w.name)).toEqual(["Défaut", "Analyse", "Autre"]);
    expect(resultat).not.toHaveProperty("erreurStockage");
  });

  it("actualise uniquement l’espace nommé actif même si deux anciens noms coïncident", () => {
    const ws = workspacesStore.getState();
    ws.saveAs("Suivi");
    const premier = workspacesStore.getState().currentId;
    ws.saveAs("Autre");
    const second = workspacesStore.getState().currentId;
    ws.rename(second, "Suivi");
    chartLayoutStore.getState().setLayout("2v");
    chartStyleStore.getState().setMode("line");
    ws.updateCurrent();
    expect(workspacesStore.getState().currentId).toBe(second);
    ws.apply(premier);
    expect(chartLayoutStore.getState().layout).toBe("1");
    expect(chartStyleStore.getState().mode).toBe("candles");
    ws.apply(second);
    expect(chartLayoutStore.getState().layout).toBe("2v");
    expect(chartStyleStore.getState().mode).toBe("line");
  });

  it("restaure l’état masqué d’un calque sans supprimer sa configuration", () => {
    const indicateur = { defId: "ema", instanceId: "courte", couleurIdx: 3, params: { length: 22 }, masque: true };
    indicatorsStore.getState().setAll([indicateur]);
    workspacesStore.getState().saveAs("calques");
    const id = parNom("calques")?.id ?? "";
    workspacesStore.getState().apply(DEFAULT_WORKSPACE_ID);
    workspacesStore.getState().apply(id);
    expect(indicatorsStore.getState().indicators).toEqual([indicateur]);
  });

  it("restaure l’identité HL enregistrée en une mutation sans la réinterpréter spot", () => {
    workspacesStore.setState({
      workspaces: [
        { id: DEFAULT_WORKSPACE_ID, name: "Défaut", content: contenuVierge() },
        { id: "hl-ancien", name: "Perp HL", content: { ...contenuVierge(), exchange: "hyperliquid", symbol: "BTCUSDT", timeframe: "4h" } },
      ],
      currentId: DEFAULT_WORKSPACE_ID,
    });
    const identites: unknown[] = [];
    const stop = marketStore.subscribe((s) => identites.push({ exchange: s.exchange, symbol: s.symbol, timeframe: s.timeframe }));
    try {
      workspacesStore.getState().apply("hl-ancien");
      expect(identites).toEqual([{ exchange: "hyperliquid", symbol: "BTCUSDT", timeframe: "4h" }]);
    } finally {
      stop();
    }
  });

  it("saveAs capture l'agencement courant et devient le workspace courant", () => {
    marketStore.getState().setSymbol("ETHUSDT");
    marketStore.getState().setTimeframe("4h");
    orderflowStore.getState().setEnabled(true);

    workspacesStore.getState().saveAs("scalp");

    const scalp = parNom("scalp");
    expect(scalp).toBeDefined();
    expect(workspacesStore.getState().currentId).toBe(scalp?.id);
    expect(scalp?.content.symbol).toBe("ETHUSDT");
    expect(scalp?.content.timeframe).toBe("4h");
    expect(scalp?.content.orderflow).toBe(true);
  });

  it("apply reconfigure les stores via leurs setters (symbole, TF, toggles)", () => {
    marketStore.getState().setSymbol("ETHUSDT");
    marketStore.getState().setTimeframe("4h");
    orderflowStore.getState().setEnabled(true);
    priceScaleStore.getState().setType("log");
    workspacesStore.getState().saveAs("scalp");
    const idScalp = parNom("scalp")?.id ?? "";

    // Change la session live puis applique le preset.
    marketStore.getState().setSymbol("BTCUSDT");
    marketStore.getState().setTimeframe("1m");
    orderflowStore.getState().setEnabled(false);
    priceScaleStore.getState().setType("normal");

    // On repart de « Défaut » pour que apply(idScalp) ne soit pas un no-op « déjà courant ».
    workspacesStore.getState().apply(DEFAULT_WORKSPACE_ID);
    workspacesStore.getState().apply(idScalp);

    expect(marketStore.getState().symbol).toBe("ETHUSDT");
    expect(marketStore.getState().timeframe).toBe("4h");
    expect(orderflowStore.getState().enabled).toBe(true);
    expect(priceScaleStore.getState().type).toBe("log");
    expect(workspacesStore.getState().currentId).toBe(idScalp);
  });

  it("apply est un no-op si le workspace est déjà courant", () => {
    workspacesStore.getState().saveAs("a"); // currentId = a
    const idA = parNom("a")?.id ?? "";
    marketStore.getState().setSymbol("SOLUSDT"); // modif libre non enregistrée
    workspacesStore.getState().apply(idA); // déjà courant -> ne doit rien ré-appliquer
    expect(marketStore.getState().symbol).toBe("SOLUSDT"); // la vue courante est préservée
  });

  it("saveAs écrase un preset de même nom (même id réutilisé)", () => {
    marketStore.getState().setSymbol("ETHUSDT");
    workspacesStore.getState().saveAs("dup");
    const id1 = parNom("dup")?.id;

    marketStore.getState().setSymbol("SOLUSDT");
    workspacesStore.getState().saveAs("dup");

    const dups = workspacesStore.getState().workspaces.filter((w) => w.name === "dup");
    expect(dups).toHaveLength(1);
    expect(dups[0]?.id).toBe(id1);
    expect(dups[0]?.content.symbol).toBe("SOLUSDT");
  });
});

describe("workspacesStore — « Défaut » auto-mis à jour", () => {
  it("fige la session libre dans « Défaut » quand on le quitte, et la restaure au retour", () => {
    // Un preset cible « alt » (peu importe son contenu exact).
    marketStore.getState().setSymbol("ADAUSDT");
    workspacesStore.getState().saveAs("alt"); // currentId = alt
    const idAlt = parNom("alt")?.id ?? "";

    // Revenir sur « Défaut » pour repartir d'une session libre contrôlée.
    workspacesStore.getState().apply(DEFAULT_WORKSPACE_ID);
    expect(workspacesStore.getState().currentId).toBe(DEFAULT_WORKSPACE_ID);
    marketStore.getState().setSymbol("DOTUSDT"); // session libre sur « Défaut »

    // Quitter « Défaut » vers « alt » -> DOTUSDT est figé dans « Défaut ».
    workspacesStore.getState().apply(idAlt);
    expect(marketStore.getState().symbol).toBe("ADAUSDT"); // preset appliqué

    // Retour sur « Défaut » -> la session libre (DOTUSDT) est restaurée.
    workspacesStore.getState().apply(DEFAULT_WORKSPACE_ID);
    expect(marketStore.getState().symbol).toBe("DOTUSDT");
  });
});

describe("workspacesStore — renommer / supprimer", () => {
  it("renomme un preset ; le « Défaut » garde son nom réservé", () => {
    workspacesStore.getState().saveAs("temp");
    const idTemp = parNom("temp")?.id ?? "";
    workspacesStore.getState().rename(idTemp, "renommé");
    expect(workspacesStore.getState().workspaces.find((w) => w.id === idTemp)?.name).toBe("renommé");

    workspacesStore.getState().rename(DEFAULT_WORKSPACE_ID, "piraté");
    expect(workspacesStore.getState().workspaces.find((w) => w.id === DEFAULT_WORKSPACE_ID)?.name).toBe(
      "Défaut"
    );
  });

  it("supprime un preset ; « Défaut » indestructible ; bascule sur Défaut si courant", () => {
    workspacesStore.getState().saveAs("jetable"); // currentId = jetable
    const idJetable = parNom("jetable")?.id ?? "";

    // Défaut indestructible.
    workspacesStore.getState().remove(DEFAULT_WORKSPACE_ID);
    expect(workspacesStore.getState().workspaces.some((w) => w.id === DEFAULT_WORKSPACE_ID)).toBe(true);

    // Supprime le preset courant -> disparait + currentId retombe sur Défaut.
    workspacesStore.getState().remove(idJetable);
    expect(workspacesStore.getState().workspaces.some((w) => w.id === idJetable)).toBe(false);
    expect(workspacesStore.getState().currentId).toBe(DEFAULT_WORKSPACE_ID);
  });
});

describe("workspacesStore — validation au chargement", () => {
  it("retrouve les trois marchés secondaires, les liaisons, le focus et le tracé après rechargement", async () => {
    const ws = workspacesStore.getState();
    const grille = chartLayoutStore.getState();
    grille.setLayout("2x2");
    grille.setSlotMarket(1, { exchange: "binance", symbol: "DOGEUSDT", timeframe: "4h" });
    grille.setSlotMarket(2, { exchange: "twelvedata", symbol: "SPY", timeframe: "1d" });
    grille.setSlotMarket(3, { exchange: "hyperliquid", symbol: "ETH-PERP", timeframe: "1h" });
    grille.setSyncOption("syncViewport", true);
    grille.setSyncOption("syncTimeframe", true);
    grille.setSyncOption("syncCrosshair", false);
    grille.setFocus(3);
    grille.toggleLinked();
    chartStyleStore.getState().setMode("line");
    const attendue = snapshotLayout(chartLayoutStore.getState());
    ws.saveAs("Suivi");
    const id = workspacesStore.getState().currentId;
    grille.setLayout("1");
    grille.setSlotSymbol(1, "BTCUSDT");
    grille.toggleLinked();
    chartStyleStore.getState().setMode("candles");
    ws.saveAs("Solo");

    vi.resetModules();
    const { workspacesStore: restaure } = await import("./workspaces");
    const { chartLayoutStore: disposition } = await import("./chart-layout");
    const { chartStyleStore: style } = await import("./chartStyle");
    expect(disposition.getState().layout).toBe("1");
    const changement = vi.fn();
    disposition.subscribe(changement);
    restaure.getState().apply(id);
    expect(changement).toHaveBeenCalledTimes(1);
    expect(snapshotLayout(disposition.getState())).toEqual(attendue);
    expect(style.getState().mode).toBe("line");
    expect(localStorage.getItem("axiom:chartStyle:v1")).toBe("line");
  });

  it.each([{}, { chartLayout: { layout: "16" }, chartMode: "inconnu" }])(
    "un ancien espace ou un format inconnu préserve la grille et le tracé (%j)", async options => {
      localStorage.setItem("axiom:workspaces:v1", JSON.stringify({
        workspaces: [{ id: "ancien", name: "Ancien", content: { ...options, symbol: "ETHUSDT" } }],
      }));
      vi.resetModules();
      const { workspacesStore: restaure } = await import("./workspaces");
      const { chartLayoutStore: disposition } = await import("./chart-layout");
      const { chartStyleStore: style } = await import("./chartStyle");
      disposition.getState().setLayout("2h");
      disposition.getState().setFocus(1);
      disposition.getState().setSyncOption("syncViewport", true);
      style.getState().setMode("line");
      const initial = disposition.getState();
      restaure.getState().apply("ancien");
      expect(disposition.getState()).toBe(initial);
      expect(style.getState().mode).toBe("line");
    }
  );

  it("conserve chaque thème après sauvegarde, rechargement et application de son espace", async () => {
    for (const theme of THEMES) {
      themeStore.getState().setTheme(theme);
      workspacesStore.getState().saveAs(theme);
    }
    vi.resetModules();
    const { workspacesStore: restaure } = await import("./workspaces");
    const espaces = restaure.getState().workspaces.filter((w) => w.id !== DEFAULT_WORKSPACE_ID);
    expect(espaces.map((w) => w.content.theme)).toEqual(THEMES);
    for (const espace of espaces) {
      restaure.getState().apply(espace.id);
      expect(themeStore.getState().theme).toBe(espace.name);
    }
  });

  it("normalise un contenu persisté corrompu vers des défauts sûrs", async () => {
    installMockLocalStorage();
    localStorage.setItem(
      "axiom:workspaces:v1",
      JSON.stringify({
        workspaces: [
          { id: "defaut", name: "Défaut", content: {} },
          {
            id: "x",
            name: "X",
            content: {
              exchange: "deribit", // source non câblée (retirée d'ExchangeId) -> binance
              symbol: "", // vide -> BTCUSDT
              priceScale: "diagonale", // -> normal
              theme: "neon", // inconnu -> dark
              orderflow: "non", // pas booléen -> false
              macroOverlays: ["m2", "bidon"], // "bidon" filtré
              sections: { a: 1 }, // valeur non booléenne écartée
              indicators: "pas-un-tableau", // -> []
            },
          },
        ],
        currentId: "x",
      })
    );

    vi.resetModules();
    const mod = await import("./workspaces");
    const wsX = mod.workspacesStore.getState().workspaces.find((w) => w.id === "x");

    expect(wsX?.content.exchange).toBe("binance");
    expect(wsX?.content.symbol).toBe("BTCUSDT");
    expect(wsX?.content.priceScale).toBe("normal");
    expect(wsX?.content.theme).toBe("dark");
    expect(wsX?.content.orderflow).toBe(false);
    expect(wsX?.content.macroOverlays).toEqual(["m2"]);
    expect(wsX?.content.sections).toEqual({});
    expect(wsX?.content.indicators).toEqual([]);
  });

  // Source de vérité unique (EXCHANGE_IDS) : la restauration doit accepter TOUTE source
  // câblée, y compris "synthetic" (9ᵉ entrée absente de la copie locale historique).
  // Régression si RESTORABLE_EXCHANGES diverge de l'autorité @axiom/types.
  it("restaure un workspace persisté avec la source 'synthetic' (liste complète des exchanges câblés)", async () => {
    installMockLocalStorage();
    localStorage.setItem(
      "axiom:workspaces:v1",
      JSON.stringify({
        workspaces: [
          { id: "defaut", name: "Défaut", content: contenuVierge() },
          { id: "synth", name: "Synth", content: { ...contenuVierge(), exchange: "synthetic" } },
        ],
        currentId: "synth",
      })
    );

    vi.resetModules();
    const mod = await import("./workspaces");
    const wsSynth = mod.workspacesStore.getState().workspaces.find((w) => w.id === "synth");

    expect(wsSynth?.content.exchange).toBe("synthetic");
  });

  it("remplace un timeframe non supporté par la source du workspace par un défaut applicable", async () => {
    installMockLocalStorage();
    localStorage.setItem(
      "axiom:workspaces:v1",
      JSON.stringify({
        workspaces: [
          { id: "defaut", name: "Défaut", content: { ...contenuVierge(), exchange: "coinbase", timeframe: "6M" } },
        ],
        currentId: "defaut",
      })
    );

    vi.resetModules();
    const mod = await import("./workspaces");
    const ws = mod.workspacesStore.getState().workspaces.find((w) => w.id === "defaut");

    // La docstring de validateContent promet un contenu « TOUJOURS applicable » :
    // 6M sur Coinbase ne l'est pas → repli sur 1h (supporté par Coinbase).
    expect(ws?.content.timeframe).toBe("1h");
  });

  it("un ratio ÷SPY enregistré en 4h (unité retirée) passe à l'unité suivante, pas à la minute", async () => {
    installMockLocalStorage();
    localStorage.setItem(
      "axiom:workspaces:v1",
      JSON.stringify({
        workspaces: [
          { id: "defaut", name: "Défaut", content: { ...contenuVierge(), exchange: "synthetic", symbol: "binance:BTCUSDT|/|twelvedata:SPY", timeframe: "4h" } },
        ],
        currentId: "defaut",
      })
    );
    vi.resetModules();
    const mod = await import("./workspaces");
    expect(mod.workspacesStore.getState().workspaces.find((w) => w.id === "defaut")?.content.timeframe).toBe("1d");
  });

  it("un workspace relu depuis localStorage conserve l'état ouvert des fenêtres (sémantique unique, revue v2 H15)", async () => {
    windowManagerStore.getState().openWindow("derivatives");
    workspacesStore.getState().saveAs("plan");

    // Simule un reload : ré-exécute la lecture initiale (module frais) sur le JSON
    // réellement persisté par la sauvegarde ci-dessus — même mécanique que le test de
    // corruption ci-dessus (vi.resetModules() + réimport lit `axiom:workspaces:v1`).
    vi.resetModules();
    const mod = await import("./workspaces");
    const plan = mod.workspacesStore.getState().workspaces.find((w) => w.name === "plan");

    expect(plan?.content.windowGeometry["derivatives"]?.open).toBe(true);
  });
});

describe("workspacesStore — re-clamp de la géométrie à l'apply", () => {
  it("une fenêtre ouverte sauvegardée hors du workspace courant est re-clampée dans ses bornes (revue whole-branch #1)", () => {
    const workspace = { x: 0, y: 0, width: 1920, height: 1080 };
    windowManagerStore.setState({ windows: {}, workspace });

    // Contenu « grand écran » : une fenêtre ouverte positionnée bien au-delà du
    // workspace courant (ex. sauvegardée sur un moniteur plus large).
    const contenu: WorkspaceContent = {
      ...contenuVierge(),
      windowGeometry: {
        derivatives: {
          id: "derivatives",
          open: true,
          x: 5000,
          y: 5000,
          width: 420,
          height: 640,
          z: 1,
          minimized: false,
          groupColor: null,
          preSnapGeometry: null,
        },
      },
    };
    workspacesStore.setState({
      workspaces: [
        { id: DEFAULT_WORKSPACE_ID, name: "Défaut", content: contenuVierge() },
        { id: "grand-ecran", name: "Grand écran", content: contenu },
      ],
      currentId: DEFAULT_WORKSPACE_ID,
    });

    workspacesStore.getState().apply("grand-ecran");

    const fenetre = windowManagerStore.getState().windows["derivatives"];
    expect(fenetre?.open).toBe(true);
    // Re-clampée : entièrement contenue dans le workspace courant, pas seulement un bord.
    expect(fenetre?.x).toBeLessThanOrEqual(workspace.x + workspace.width - (fenetre?.width ?? 0));
    expect(fenetre?.y).toBeLessThanOrEqual(workspace.y + workspace.height - (fenetre?.height ?? 0));
  });

  it("un preset métier préserve la vue libre de départ dans Défaut", () => {
    marketStore.getState().setTimeframe("15m");
    chartLayoutStore.getState().setLayout("2v");
    chartStyleStore.getState().setMode("line");
    const avant = windowManagerStore.getState().windows;
    appliquerPresetMetier("preset-chasse-alpha");
    expect(marketStore.getState().timeframe).toBe("4h");
    chartLayoutStore.getState().setLayout("1");
    chartStyleStore.getState().setMode("candles");
    workspacesStore.getState().apply(DEFAULT_WORKSPACE_ID);
    expect(marketStore.getState().timeframe).toBe("15m");
    expect(revenueStore.getState().enabled).toBe(false);
    expect(chartLayoutStore.getState().layout).toBe("2v");
    expect(chartStyleStore.getState().mode).toBe("line");
    expect(windowManagerStore.getState().windows["screener"]?.open).toBe(avant["screener"]?.open);
  });

  it("appliquerPresetMetier ouvre les fenêtres du preset, les lie au même groupe couleur et enregistre le workspace", () => {
    expect(PRESETS_METIERS_WORKSPACES.length).toBeGreaterThanOrEqual(4);
    const ok = appliquerPresetMetier("preset-chasse-alpha");
    expect(ok).toBe(true);
    expect(appliquerPresetMetier("preset-inexistant")).toBe(false);

    const wm = windowManagerStore.getState();
    expect(wm.windows["screener"]?.open).toBe(true);
    expect(wm.windows["sect"]?.open).toBe(true);
    expect(wm.windows["derivatives"]?.open).toBe(true);
    expect(wm.windows["screener"]?.groupColor).toBeTruthy();
    expect(wm.windows["screener"]?.groupColor).toBe(wm.windows["derivatives"]?.groupColor);
    expect(revenueStore.getState().enabled).toBe(true);
    expect(parNom("Chasse Alpha & Contrats")).toBeDefined();
  });
});
