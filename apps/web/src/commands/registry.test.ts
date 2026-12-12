/**
 * Tests des fonctions PURES du registre de commandes : parsing de navigation,
 * score fuzzy et filtrage. Les valeurs attendues sont justifiées en commentaire.
 * Vérifie aussi l'UNICITÉ GLOBALE des ids et mnémoniques sur l'union de TOUTES les
 * sources de commandes greffées par App.tsx / Toolbar.tsx (voir dernier describe).
 *
 * registry.ts (et les modules chart importés plus bas) tirent des modules à effet de
 * bord non évaluables hors navigateur (store/theme pose [data-theme] sur <html> au
 * chargement ; chart/drawing et klinecharts exigent `window`). On les neutralise via
 * vi.mock — même approche que drawing.test.ts — pour importer en environnement Node.
 */
import { describe, it, expect, vi } from "vitest";

// Le thème : forme minimale (THEMES + getState().setTheme) + `subscribe` inerte pour les
// modules chart importés plus bas (contrôleurs démarrés par effet de bord).
vi.mock("../store/theme", async () => ({
  ...await import("../store/themeCatalog"),
  themeStore: {
    getState: () => ({ theme: "dark", setTheme: () => {} }),
    subscribe: () => () => {},
  },
}));
// Le pont de dessin : stubs inertes (aucune de ces actions n'est exécutée ici).
vi.mock("../chart/drawing", () => ({
  exportChartImage: () => {},
  clearAllOverlays: () => {},
  getActiveChart: () => null,
}));
// klinecharts (build UMD exigeant `window`) : stubs pour importer les modules chart — les
// contrôleurs de heatmap importent ActionType/DomPosition (lus uniquement dans des méthodes
// jamais exécutées ici).
vi.mock("klinecharts", () => ({
  ActionType: {},
  DomPosition: {},
}));

import {
  parseNavigation,
  scoreFuzzy,
  rechercher,
  construireRegistre,
  commandeNavigation,
  appliquerNavigation,
  type Commande,
  type NavCommande,
} from "./registry";
import { marketStore } from "../store/market";
import { THEMES, THEME_LABEL } from "../store/themeCatalog";
import { indicatorsStore } from "../store/indicators";
import { indicatorMenuUiStore } from "../store/indicator-menu-ui";
import { macroRatesViewStore } from "../store/macroRatesView";
import { windowManagerStore } from "../store/windowManager";
import { toastsStore, retirerToast } from "../store/toasts";
// ─── Sources de commandes greffées par App.tsx (`enregistrerCommandes([...])`) ───
// Ces modules n'enregistrent RIEN eux-mêmes : ils exportent un tableau `Commande[]`
// que App.tsx (ou Toolbar.tsx) greffe par side-effect d'import. On importe donc les
// tableaux BRUTS pour asserter l'unicité globale AVANT le dédoublonnage par id
// d'`enregistrerCommandes` (qui masquerait justement une collision d'ids).
// L'import de liquidation* démarre leurs contrôleurs (effet de bord) : inertes ici grâce
// aux mocks theme / drawing / klinecharts ci-dessus.
import { ecoCommands } from "../store/eco";
import { commandes as newsCommandes } from "../store/news";
import { commandes as onchainCommandes } from "../store/onchain";
import { commandes as portfolioCommandes } from "../store/portfolio";
import { commandes as notesCommandes } from "../store/notes";
import { commandes as derivChartCommandes } from "../store/derivatives-chart";
import { commandes as liqMarksCommandes } from "../chart/liquidationMarkers";
import { commandes as liqEstCommandes } from "../chart/liquidationEstimates";
import { commandes as hlLiqCommandes } from "../data/hyperliquidLiq";
import { commandesNiveauxOverlays } from "../chart/niveauxOverlays";
import { commandes as domCommandes } from "../store/dom-ui";
import { commandes as replayCommandes } from "../store/replay";
import { commandes as globeCommandes } from "../store/globe-ui";
import { commandes as tickerCommandes } from "../store/tickerBand";
import {
  commandesBacktest,
  commandesDepthHeat,
  commandesScreener,
  commandesSignaux,
  commandesTradeMarkers,
  commandesWhaleBubbles,
  windowPanelCommands,
} from "./windowPanels";
import { commandesOnboarding } from "../store/onboarding";
import { commandesPlaybooks } from "../data/playbooks";

/**
 * Toutes les sources IMPORTABLES de commandes greffées, nommées pour le diagnostic
 * (clé = module source). Miroir de la liste `enregistrerCommandes([...])` de App.tsx.
 */
const SOURCES_GREFFEES: Record<string, readonly Commande[]> = {
  "store/eco": ecoCommands,
  "store/news": newsCommandes,
  "store/onchain": onchainCommandes,
  "store/portfolio": portfolioCommandes,
  "store/notes": notesCommandes,
  "commands/windowPanels (EQS)": commandesScreener,
  "store/derivatives-chart": derivChartCommandes,
  "commands/windowPanels (MARKS)": commandesTradeMarkers,
  "chart/liquidationMarkers": liqMarksCommandes, // LIQMARK + LIQMODE (déplacée de liquidationHeat)
  "chart/liquidationEstimates": liqEstCommandes,
  "data/hyperliquidLiq": hlLiqCommandes,
  "commands/windowPanels (WHALE)": commandesWhaleBubbles,
  "commands/windowPanels (BOOK)": commandesDepthHeat,
  "chart/niveauxOverlays": commandesNiveauxOverlays,
  "store/dom-ui": domCommandes,
  "commands/windowPanels (BT)": commandesBacktest,
  "commands/windowPanels (SIG)": commandesSignaux,
  "store/replay": replayCommandes,
  "store/globe-ui": globeCommandes,
  "store/tickerBand": tickerCommandes,
  "commands/windowPanels": windowPanelCommands,
  "store/onboarding": commandesOnboarding,
  "data/playbooks": commandesPlaybooks,
};

/**
 * Sources inline NON importables en environnement de test — miroir statique (id +
 * mnémonique seulement), à maintenir à la main si ces définitions inline changent :
 *  - `commandesGrille` : défini inline dans App.tsx (l'importer tirerait tout le rendu
 *    React et les fenêtres lazy) ;
 *  - `workspace:*` : défini inline dans Toolbar.tsx (importe chart/Chart → klinecharts
 *    et des composants React non évaluables hors navigateur).
 * Le miroir verrouille les sources IMPORTÉES contre une collision avec ces mnémoniques
 * connus. Une commande inline AJOUTÉE plus tard à App.tsx ou Toolbar.tsx est détectée
 * par le test « aucun mnémonique inline inconnu » (scan des sources) plus bas.
 */
const MIROIR_COMMANDES_INLINE: { id: string; mnemonique: string; source: string }[] = [
  { id: "vue:focus", mnemonique: "FOCUS", source: "App.tsx (inline)" },
  { id: "layout:1", mnemonique: "GRID1", source: "App.tsx (inline)" },
  { id: "layout:2h", mnemonique: "GRID2", source: "App.tsx (inline)" },
  { id: "layout:2v", mnemonique: "GRID2V", source: "App.tsx (inline)" },
  { id: "layout:2x2", mnemonique: "GRID4", source: "App.tsx (inline)" },
  { id: "workspace:enregistrer", mnemonique: "WS", source: "Toolbar.tsx (inline)" },
  { id: "workspace:exporter", mnemonique: "BACKUP", source: "Toolbar.tsx (inline)" },
  { id: "workspace:importer", mnemonique: "RESTORE", source: "Toolbar.tsx (inline)" },
];

describe("parseNavigation — symbole + timeframe + source, ordre libre", () => {
  it("reconnaît les actifs tradfi sans qualifier une source", () => {
    expect(parseNavigation("SPY 1D")).toEqual({ symbol: "SPY", timeframe: "1d" });
    expect(parseNavigation("AAPL")).toEqual({ symbol: "AAPL" });
    expect(parseNavigation("TOTAL")).toEqual({ symbol: "TOTAL" });
    expect(parseNavigation("IBM TD")).toEqual({ symbol: "IBM" });
    expect(parseNavigation("IBM")).toEqual({ symbol: "IBM" });
    expect(parseNavigation("PLTR")).toEqual({ symbol: "PLTR" });
    expect(parseNavigation("COIN")).toEqual({ symbol: "COIN" });
    expect(parseNavigation("BTC-PERP")).toEqual({ symbol: "BTC-PERP" });
  });

  it("complète une base crypto nue en …USDT", () => {
    // « BTC » → base sans cotation → complétée en BTCUSDT.
    expect(parseNavigation("BTC")).toEqual({ symbol: "BTCUSDT" });
  });

  it("parse « SOL 4H » = symbole SOLUSDT + timeframe 4h", () => {
    expect(parseNavigation("SOL 4H")).toEqual({ symbol: "SOLUSDT", timeframe: "4h" });
  });

  it("est insensible à l'ordre et à la casse (« 4h sol binance »)", () => {
    expect(parseNavigation("4h sol binance")).toEqual({
      symbol: "SOLUSDT",
      timeframe: "4h",
    });
  });

  it("conserve un symbole déjà suffixé d'une cotation connue (BTCUSDT)", () => {
    expect(parseNavigation("BTCUSDT")).toEqual({ symbol: "BTCUSDT" });
  });

  it("distingue minute (15M) et mois (1MO) via la convention M / MO", () => {
    // 15M = 15 minutes ; 1MO = 1 mois (identifiant Timeframe « 1M »).
    expect(parseNavigation("ETH 15M")).toEqual({ symbol: "ETHUSDT", timeframe: "15m" });
    expect(parseNavigation("ETH 1MO")).toEqual({ symbol: "ETHUSDT", timeframe: "1M" });
  });

  it("tolère les anciens qualificatifs sans imposer leur fournisseur", () => {
    expect(parseNavigation("SPY TRADFI")).toEqual({ symbol: "SPY" });
    expect(parseNavigation("BINANCE")).toBeNull();
  });

  it("conserve un symbole au format à slash (EUR/USD)", () => {
    expect(parseNavigation("EUR/USD TD")).toEqual({ symbol: "EUR/USD" });
  });

  it("gère un préfixe numérique (1000PEPE → 1000PEPEUSDT)", () => {
    expect(parseNavigation("1000PEPE")).toEqual({ symbol: "1000PEPEUSDT" });
  });

  it("renvoie null sur saisie vide", () => {
    expect(parseNavigation("   ")).toBeNull();
  });

  it("timeframe seul (sans symbole) est valide", () => {
    expect(parseNavigation("1d")).toEqual({ timeframe: "1d" });
  });
});

describe("commandeNavigation — libellé explicite quand la paire change", () => {
  it("un changement de paire s'annonce explicitement dans la palette", () => {
    const cmd = commandeNavigation({ symbol: "DERIVUSDT" });
    expect(cmd.libelle).toBe("Changer la paire → DERIVUSDT");
    const tf = commandeNavigation({ timeframe: "4h" });
    expect(tf.libelle).toBe("Aller à 4h");
  });
});

describe("appliquerNavigation — garde du toast de changement de paire", () => {
  it("ne pousse AUCUN toast si le symbole ne change pas", () => {
    const avant = marketStore.getState();
    const identiteAvant = { exchange: avant.exchange, symbol: avant.symbol, timeframe: avant.timeframe };
    const toastsAvant = toastsStore.getState().toasts;

    appliquerNavigation({ symbol: identiteAvant.symbol });

    // Aucun setState : références inchangées (marché ET toasts).
    expect(toastsStore.getState().toasts).toBe(toastsAvant);
    const apres = marketStore.getState();
    expect({ exchange: apres.exchange, symbol: apres.symbol, timeframe: apres.timeframe }).toEqual(
      identiteAvant,
    );
  });

  it("pousse un toast avec Annuler si la paire change, et Annuler restaure exchange+symbol+timeframe", () => {
    vi.useFakeTimers();
    try {
      const avant = marketStore.getState();
      const identiteAvant = { exchange: avant.exchange, symbol: avant.symbol, timeframe: avant.timeframe };
      const nav: NavCommande = { symbol: "ETHUSDT", timeframe: "4h" };

      appliquerNavigation(nav);

      // La paire a bien changé, et un toast Annuler a été poussé.
      const apresChangement = marketStore.getState();
      expect(apresChangement.symbol).toBe("ETHUSDT");
      const toasts = toastsStore.getState().toasts;
      const dernier = toasts[toasts.length - 1];
      expect(dernier?.action?.libelle).toBe("Annuler");

      dernier?.action?.executer();

      // Annuler restaure l'identité exacte d'avant (exchange + symbole + timeframe).
      const apresAnnuler = marketStore.getState();
      expect({
        exchange: apresAnnuler.exchange,
        symbol: apresAnnuler.symbol,
        timeframe: apresAnnuler.timeframe,
      }).toEqual(identiteAvant);
    } finally {
      // Nettoyage : purge tout toast résiduel et ses minuteurs avant de rendre la main.
      for (const t of toastsStore.getState().toasts) retirerToast(t.id);
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    }
  });
});

describe("scoreFuzzy — sous-séquence + ordonnancement", () => {
  it("renvoie null quand ce n'est pas une sous-séquence", () => {
    // « xyz » n'est pas une sous-séquence de « rsi ».
    expect(scoreFuzzy("xyz", "rsi")).toBeNull();
  });

  it("renvoie 0 pour une requête vide (tout correspond)", () => {
    expect(scoreFuzzy("", "n'importe quoi")).toBe(0);
  });

  it("accepte une sous-séquence non contiguë", () => {
    // « bb » est une sous-séquence de « bollinger bands ».
    expect(scoreFuzzy("bb", "bollinger bands")).not.toBeNull();
  });

  it("score une correspondance contiguë en début de mot mieux qu'éparse", () => {
    const contigu = scoreFuzzy("rsi", "rsi");
    const epars = scoreFuzzy("rsi", "relative strength index");
    expect(contigu).not.toBeNull();
    expect(epars).not.toBeNull();
    // Non-null garantis ci-dessus.
    expect((contigu as number) > (epars as number)).toBe(true);
  });
});

describe("rechercher — filtrage + tri par pertinence", () => {
  const registre: Commande[] = [
    { id: "a", mnemonique: "RSI", libelle: "RSI — activer", categorie: "indicateur", motsCles: ["momentum"], action: () => {} },
    { id: "b", mnemonique: "DES", libelle: "Produits dérivés", categorie: "panneau", motsCles: ["funding"], action: () => {} },
    { id: "c", libelle: "Timeframe 4h", categorie: "timeframe", motsCles: ["tf", "4h"], action: () => {} },
  ];

  it("renvoie le registre inchangé pour une requête vide", () => {
    expect(rechercher(registre, "").map((c) => c.id)).toEqual(["a", "b", "c"]);
  });

  it("exclut les commandes sans correspondance", () => {
    // « momentum » (mot-clé de a) n'est sous-séquence d'aucune autre commande.
    expect(rechercher(registre, "momentum").map((c) => c.id)).toEqual(["a"]);
  });

  it("classe en tête la commande dont le mnémonique commence par la requête", () => {
    // « des » démarre le mnémonique DES → bonus de tête.
    const res = rechercher(registre, "des");
    expect(res[0]?.id).toBe("b");
  });

  it("trouve via les mots-clés (funding → DES)", () => {
    expect(rechercher(registre, "funding").map((c) => c.id)).toEqual(["b"]);
  });
});

describe("scoreFuzzy / rechercher — diacritiques normalisés (normaliserTexte réutilisé)", () => {
  it("« saisonnalite » (frappe naturelle sans accent) matche « Saisonnalité »", () => {
    // Vérifié sur l'algorithme actuel : renvoyait null contre TOUTES les cibles de SEAG,
    // et la palette proposait alors « Changer la paire → SAISONNALITE » (symbole poubelle).
    expect(scoreFuzzy("saisonnalite", "Saisonnalité")).not.toBeNull();
    expect(scoreFuzzy("saisonnalité", "saisonnalite")).not.toBeNull(); // sens inverse aussi
  });

  it("rechercher retrouve une commande par ses mots-clés accentués", () => {
    const cmds: Commande[] = [
      {
        id: "seag",
        mnemonique: "SEAG",
        libelle: "Saisonnalité",
        categorie: "panneau",
        motsCles: ["saisonnalité", "heatmap", "mensuel"],
        action: () => {},
      },
    ];
    expect(rechercher(cmds, "saisonnalite").map((c) => c.id)).toEqual(["seag"]);
  });
});

describe("commandes tf:* et navigation — garde des TF supportés (parité avec le clavier)", () => {
  it("tf:6M sur Coinbase ne change pas le TF et pousse un toast explicite", () => {
    const marketAvant = marketStore.getState();
    const toastIdsAvant = new Set(toastsStore.getState().toasts.map((t) => t.id));
    marketStore.setState({ exchange: "coinbase", symbol: "BTCUSDT", timeframe: "1h" });
    try {
      const cmd = construireRegistre().find((c) => c.id === "tf:6M");
      expect(cmd).toBeDefined();

      cmd?.action();

      expect(marketStore.getState().timeframe).toBe("1h"); // pas de setTimeframe → pas de backfill 400
      expect(toastsStore.getState().toasts.at(-1)?.texte).toContain("non supporté");
    } finally {
      marketStore.setState(marketAvant, true);
      for (const t of toastsStore.getState().toasts) {
        if (!toastIdsAvant.has(t.id)) retirerToast(t.id);
      }
    }
  });

  it("appliquerNavigation applique symbole+source mais ignore (avec toast) un TF non supporté par la cible", () => {
    const marketAvant = marketStore.getState();
    const toastIdsAvant = new Set(toastsStore.getState().toasts.map((t) => t.id));
    try {
      // Kraken ne supporte pas 3d (adapters.ts) : « BTC 3D KRAKEN » via ⌘K.
      marketStore.setState({ exchange: "kraken" });
      appliquerNavigation({ symbol: "ETHUSD", timeframe: "3d" });

      expect(marketStore.getState().exchange).toBe("kraken");
      expect(marketStore.getState().symbol).toBe("ETHUSD");
      expect(marketStore.getState().timeframe).toBe(marketAvant.timeframe); // TF inchangé
      expect(
        toastsStore.getState().toasts.some((t) => t.texte.includes("non supporté")),
      ).toBe(true);
    } finally {
      marketStore.setState(marketAvant, true);
      for (const t of toastsStore.getState().toasts) {
        if (!toastIdsAvant.has(t.id)) retirerToast(t.id);
      }
    }
  });
});

describe("construireRegistre — commandes attendues présentes", () => {
  const registre = construireRegistre();
  const ids = new Set(registre.map((c) => c.id));
  const mnemos = new Set(registre.map((c) => c.mnemonique));

  it("contient les mnémoniques de panneaux Bloomberg", () => {
    for (const m of ["DES", "MON", "MACRO", "SANTE", "ALRT", "REGLAGES"]) {
      expect(mnemos.has(m)).toBe(true);
    }
  });

  it("expose une commande de bascule pour l'indicateur RSI", () => {
    expect(ids.has("ind:rsi")).toBe(true);
  });

  it("bloque un indicateur UNUSABLE avec un toast et conserve la bascule en contexte valide", () => {
    vi.useFakeTimers();
    const marketAvant = marketStore.getState();
    const toastIdsAvant = new Set(toastsStore.getState().toasts.map((toast) => toast.id));
    const toggle = vi.spyOn(indicatorsStore.getState(), "toggle");
    try {
      const cvd = registre.find((commande) => commande.id === "ind:cvd");
      expect(cvd).toBeDefined();

      marketStore.getState().setMarket({ exchange: "kraken", symbol: "BTCUSD", timeframe: "1h" });
      cvd?.action();

      expect(toggle).not.toHaveBeenCalled();
      expect(toastsStore.getState().toasts.at(-1)?.texte).toBe(
        "UNUSABLE — Volumes acheteur/vendeur historiques complets disponibles uniquement sur Binance",
      );

      marketStore.getState().setMarket({ exchange: "binance", symbol: "BTCUSDT", timeframe: "1h" });
      cvd?.action();
      expect(toggle).toHaveBeenCalledOnce();
      expect(toggle).toHaveBeenCalledWith("cvd");
    } finally {
      toggle.mockRestore();
      marketStore.setState(marketAvant, true);
      for (const toast of toastsStore.getState().toasts) {
        if (!toastIdsAvant.has(toast.id)) retirerToast(toast.id);
      }
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    }
  });

  it("expose les 11 timeframes et l’ensemble des thèmes dans l’ordre du sélecteur", () => {
    expect(registre.filter((c) => c.categorie === "timeframe")).toHaveLength(11);
    const themes = registre.filter((c) => c.categorie === "theme");
    expect(themes.map((c) => c.libelle)).toEqual(THEMES.map((id) => `Thème ${THEME_LABEL[id]}`));
  });

  it.each(THEMES)("trouve le thème %s par son nom, son identifiant et sa commande complète", (id) => {
    const libelle = THEME_LABEL[id];
    // Inclure les commandes greffées par l’application (ex. TICKER cite Bloomberg).
    const complet = [...registre, ...Object.values(SOURCES_GREFFEES).flat()];
    for (const q of [libelle, id, `THEME ${id}`, `Thème ${libelle}`]) {
      expect(rechercher(complet, q)[0]?.id, q).toBe(`theme:${id}`);
    }
  });

  it("MACRO demande le tableau économique même après une courbe de taux", async () => {
    const ouvrir = vi.spyOn(windowManagerStore.getState(), "openWindow");
    macroRatesViewStore.getState().demanderCourbe();
    registre.find((c) => c.id === "panneau:macro")?.action();
    // store/macroRatesView est chargé par import() : l'ouverture suit la demande d'indicateurs.
    await vi.waitFor(() => expect(ouvrir).toHaveBeenCalledWith("macroRates"));
    expect(macroRatesViewStore.getState().requeteIndicateurs).toBeGreaterThan(0);
    expect(macroRatesViewStore.getState().requete).toBe(0);
    ouvrir.mockRestore();
  });

  it("SIG choisit la vue Signaux AVANT d'ouvrir EQS (store chargé par import())", async () => {
    const { signauxStore } = await import("../store/signaux");
    signauxStore.getState().setVue("filtres");
    // Vue lue au moment de l'ouverture : EQS ne doit jamais s'afficher d'abord sur « filtres ».
    const vuesALOuverture: string[] = [];
    const ouvrir = vi.spyOn(windowManagerStore.getState(), "openWindow").mockImplementation((id) => {
      vuesALOuverture.push(`${id}:${signauxStore.getState().vue}`);
    });
    commandesSignaux.find((c) => c.id === "panneau:signaux")?.action();
    await vi.waitFor(() => expect(vuesALOuverture).toEqual(["screener:signaux"]));
    ouvrir.mockRestore();
    signauxStore.getState().setVue("filtres");
  });

  it("MONEY conserve l'accès aux indicateurs de masse monétaire", () => {
    indicatorMenuUiStore.getState().fermer();
    indicatorMenuUiStore.getState().setOnglet("techniques");

    const macro = registre.find((c) => c.id === "panneau:money");
    expect(macro?.mnemonique).toBe("MONEY");
    macro?.action();

    expect(indicatorMenuUiStore.getState().open).toBe(true);
    expect(indicatorMenuUiStore.getState().onglet).toBe("macro");
  });
});

describe("commande ⌘K « Dominance stablecoins (graphe) »", () => {
  const registre = construireRegistre();
  const commande = registre.find((c) => c.id === "nav:dominance-stablecoins");
  // Union réelle de la palette : registre statique + commandes greffées (STBL, CAP…).
  const palette = [...registre, ...Object.values(SOURCES_GREFFEES).flat()];

  it("porte ses mots-clés, sans mnémonique : la frappe « stable » ouvre toujours la même commande", () => {
    expect(commande).toMatchObject({
      libelle: "Dominance stablecoins (graphe)",
      categorie: "navigation",
      motsCles: ["stable.d", "usdt.d", "usdc.d", "dai.d", "usdt.d+usdc.d+dai.d", "dominance stablecoins", "usdt usdc dai"],
    });
    expect(commande?.mnemonique).toBeUndefined();
    for (const requete of ["stable.d", "usdt.d", "usdc.d", "dai.d", "usdt.d+usdc.d+dai.d", "dominance stablecoins"]) {
      expect(rechercher(palette, requete)[0]?.id, requete).toBe("nav:dominance-stablecoins");
    }
    // Un mnémonique « STABLE… » (bonus de préfixe +30) aurait détourné cette frappe.
    const sansElle = palette.filter((c) => c.id !== "nav:dominance-stablecoins");
    expect(rechercher(palette, "stable")[0]?.id).toBe(rechercher(sansElle, "stable")[0]?.id);
  });

  it("ouvre STABLE.D en 1d par la navigation existante, toast « Annuler » compris", () => {
    vi.useFakeTimers();
    const marketAvant = marketStore.getState();
    const toastIdsAvant = new Set(toastsStore.getState().toasts.map((toast) => toast.id));
    try {
      marketStore.getState().setMarket({ exchange: "binance", symbol: "BTCUSDT", timeframe: "4h" });
      commande?.action();
      const apres = marketStore.getState();
      expect({ exchange: apres.exchange, symbol: apres.symbol, timeframe: apres.timeframe }).toEqual({
        exchange: "synthetic",
        symbol: "STABLE.D",
        timeframe: "1d",
      });
      const toast = toastsStore.getState().toasts.at(-1);
      expect(toast?.texte).toBe("Paire changée → STABLE.D");
      toast?.action?.executer();
      const annule = marketStore.getState();
      expect({ exchange: annule.exchange, symbol: annule.symbol, timeframe: annule.timeframe }).toEqual({
        exchange: "binance",
        symbol: "BTCUSDT",
        timeframe: "4h",
      });
    } finally {
      marketStore.setState(marketAvant, true);
      for (const toast of toastsStore.getState().toasts) {
        if (!toastIdsAvant.has(toast.id)) retirerToast(toast.id);
      }
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    }
  });
});

describe("⌘K — alias pointés des séries autonomes tapés comme navigation", () => {
  it("USDT.D, USDC.D, DAI.D et la forme composite, avec ou sans unité, se lisent STABLE.D ; tout autre symbole reste tel quel", () => {
    expect(parseNavigation("usdt.d 4h")).toEqual({ symbol: "STABLE.D", timeframe: "4h" });
    expect(parseNavigation("USDT.D+USDC.D+DAI.D")).toEqual({ symbol: "STABLE.D" });
    expect(parseNavigation("1h usdt.d+usdc.d+dai.d")).toEqual({ symbol: "STABLE.D", timeframe: "1h" });
    expect(parseNavigation("usdc.d")).toEqual({ symbol: "STABLE.D" });
    expect(parseNavigation("DAI.D 1D")).toEqual({ symbol: "STABLE.D", timeframe: "1d" });
    // Un autre symbole pointé (action à classe) part toujours vers la source TradFi.
    expect(parseNavigation("brk.b 4h")).toEqual({ symbol: "BRK.B", timeframe: "4h" });
    // Seuls les alias POINTÉS sont détournés : « STABLES » pourrait devenir un ticker.
    expect(parseNavigation("stables")).toEqual({ symbol: "STABLES" });
  });

  it("équivalence avec le résolveur partagé (resoudreSerieAutonome) : navigation inchangée sur 24 jetons", () => {
    const attendus: Record<string, string> = {
      "USDT.D": "STABLE.D", "usdt.d": "STABLE.D", "USDC.D": "STABLE.D", "DAI.D": "STABLE.D",
      "USDT.D+USDC.D+DAI.D": "STABLE.D", "STABLE.D": "STABLE.D", "stable.d": "STABLE.D",
      TOTAL: "TOTAL", TOTAL2: "TOTAL2", TOTAL3: "TOTAL3", total3: "TOTAL3",
      "BRK.B": "BRK.B", "EUR/USD": "EUR/USD", BTCUSDT: "BTCUSDT", BTC: "BTCUSDT", SOL: "SOLUSDT", "1INCH": "1INCHUSDT",
      IBM: "IBM", USOIL: "USOIL", "XBT/USD": "XBT/USD", STABLES: "STABLES", DOMINANCE: "DOMINANCE", STABLE: "STABLE",
      "USDT.D+USDC.D": "USDT.D+USDC.D",
    };
    expect(Object.keys(attendus)).toHaveLength(24);
    for (const [jeton, symbol] of Object.entries(attendus)) expect(parseNavigation(jeton), jeton).toEqual({ symbol });
  });

  it("appliquée, la navigation ouvre STABLE.D en synthetic, à l'unité demandée sinon en 1d — jamais vers Twelve Data", () => {
    vi.useFakeTimers();
    const marketAvant = marketStore.getState();
    const toastIdsAvant = new Set(toastsStore.getState().toasts.map((toast) => toast.id));
    try {
      for (const [saisie, timeframe] of [["usdt.d 4h", "4h"], ["USDT.D+USDC.D+DAI.D", "1d"], ["dai.d", "1d"]] as const) {
        marketStore.getState().setMarket({ exchange: "binance", symbol: "BTCUSDT", timeframe: "15m" });
        const nav = parseNavigation(saisie);
        expect(nav, saisie).not.toBeNull();
        if (nav !== null) appliquerNavigation(nav);
        const apres = marketStore.getState();
        expect({ exchange: apres.exchange, symbol: apres.symbol, timeframe: apres.timeframe }, saisie).toEqual({
          exchange: "synthetic",
          symbol: "STABLE.D",
          timeframe,
        });
      }
    } finally {
      marketStore.setState(marketAvant, true);
      for (const toast of toastsStore.getState().toasts) {
        if (!toastIdsAvant.has(toast.id)) retirerToast(toast.id);
      }
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    }
  });
});

describe("unicité globale — ids et mnémoniques de TOUTES les sources", () => {
  // Union BRUTE : registre statique + sources greffées + miroir inline, chaque entrée
  // étiquetée de sa source pour le diagnostic. Volontairement AVANT tout passage par
  // `enregistrerCommandes` : son dédoublonnage par id masquerait une collision d'ids
  // entre deux sources. Aucun compte total figé : robuste à l'ajout de commandes.
  const union: { id: string; mnemonique: string | undefined; source: string }[] = [
    ...construireRegistre().map((c) => ({
      id: c.id,
      mnemonique: c.mnemonique,
      source: "registry (statique)",
    })),
    ...Object.entries(SOURCES_GREFFEES).flatMap(([source, cmds]) =>
      cmds.map((c) => ({ id: c.id, mnemonique: c.mnemonique, source })),
    ),
    ...MIROIR_COMMANDES_INLINE,
  ];

  it("chaque source greffée fournit au moins une commande", () => {
    // Garde contre une couverture silencieusement vidée (export cassé, mock trop large).
    for (const [source, cmds] of Object.entries(SOURCES_GREFFEES)) {
      expect(cmds.length, `source ${source} vide`).toBeGreaterThan(0);
    }
  });

  it("aucun id dupliqué entre toutes les sources", () => {
    // SENSIBLE à la casse, comme le dédoublonnage (===) d'`enregistrerCommandes` :
    // « tf:1m » (minute) et « tf:1M » (mois) coexistent par design.
    const vus = new Map<string, string>();
    for (const c of union) {
      expect(
        vus.get(c.id),
        `id « ${c.id} » dupliqué entre ${vus.get(c.id)} et ${c.source}`,
      ).toBeUndefined();
      vus.set(c.id, c.source);
    }
  });

  it("aucun mnémonique dupliqué entre toutes les sources (insensible à la casse)", () => {
    const vus = new Map<string, string>();
    for (const c of union) {
      if (c.mnemonique === undefined) continue;
      const cle = c.mnemonique.toLowerCase();
      expect(
        vus.get(cle),
        `« ${c.mnemonique} » dupliqué entre ${vus.get(cle)} et ${c.id} (${c.source})`,
      ).toBeUndefined();
      vus.set(cle, `${c.id} (${c.source})`);
    }
  });

  it("aucun mnémonique inline inconnu dans App.tsx / Toolbar.tsx (scan des sources)", async () => {
    // Ferme la limite du miroir statique : tout littéral `mnemonique: "X"` écrit dans
    // ces deux fichiers doit exister dans l'union (miroir inline, source greffée ou
    // registre statique — les entrées de MENU réutilisent le mnémonique de leur
    // commande, ex. TICKER). Une commande inline ajoutée avec un mnémonique NEUF fait
    // donc échouer ce test tant que MIROIR_COMMANDES_INLINE n'est pas mis à jour.
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const connus = new Set(
      union.filter((c) => c.mnemonique !== undefined).map((c) => c.mnemonique!.toLowerCase()),
    );
    const FICHIERS = ["../App.tsx", "../components/Toolbar.tsx"];
    const inconnus: string[] = [];
    for (const rel of FICHIERS) {
      const source = readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf-8");
      for (const m of source.matchAll(/\bmnemonique\s*:\s*"([^"]+)"/g)) {
        const mnemo = m[1] as string;
        if (!connus.has(mnemo.toLowerCase())) inconnus.push(`${rel} : « ${mnemo} »`);
      }
    }
    expect(inconnus, "mnémonique(s) inline hors miroir — mettre à jour MIROIR_COMMANDES_INLINE").toEqual([]);
  });
});
