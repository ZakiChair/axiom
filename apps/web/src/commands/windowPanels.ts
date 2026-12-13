/**
 * Commandes palette des fenêtres dont le store UI vit dans le fichier composant
 * (CORR, MAP, TERM, OMON, RATE, COT, SEAG, VOL, FUND, BRIEF, STBL, SQZ, CBPREM).
 *
 * Pilotage via `windowManagerStore` uniquement — **aucune** import des composants
 * lourds — pour permettre le code-splitting (React.lazy) des fenêtres dans App.tsx
 * sans tirer le graphe de dépendances chart/canvas au démarrage.
 *
 * Les fenêtres dont le store est déjà dans `store/*.ts` (ECO, NEWS, DOM…) gardent
 * leurs commandes exportées depuis ces modules — sauf BT (`commandesBacktest`), EQS
 * (`commandesScreener`) et SIG (`commandesSignaux`), en fin de fichier, dont le store ne
 * sert qu'une fois la fenêtre montée ; même logique pour les couches du chart chargées au
 * premier usage (MARKS, WHALE, BOOK).
 */
import type { Commande } from "./registry";
import { cryptoquantUiStore, ENTREES_CQ, type CibleCq } from "../store/cryptoquantUi";
import { windowManagerStore } from "../store/windowManager";
import { marketMapUiStore } from "../store/marketmap-ui";
import { ENTREE_FUT } from "../store/futuresHlUi";

/** Bascule d’ouverture d’une fenêtre du registre Launchpad. */
function basculer(id: string): () => void {
  return () => windowManagerStore.getState().toggleWindow(id);
}

/**
 * NAVIGATION vers une section CryptoQuant déjà livrée (décision du propriétaire du
 * 2026-09-18) : la fenêtre hôte est ouverte par le magasin d'intention, qui demande à la
 * section de se déplier et de défiler à l'écran. Ce n'est PAS une bascule de fenêtre : DES
 * et CHAIN gardent leurs propres commandes (`panneau:derives`, `panneau:onchain`).
 */
function naviguerCq(cible: CibleCq): () => void {
  return () => cryptoquantUiStore.getState().demander(cible);
}

/** Commandes panneau pilotées par le gestionnaire de fenêtres. */
export const windowPanelCommands: Commande[] = [
  {
    id: "panneau:corr",
    mnemonique: "CORR",
    libelle: "Corrélations",
    categorie: "panneau",
    motsCles: ["correlation", "corr", "pearson", "spearman", "matrice", "diversification", "hedge"],
    apercu: "Ouvre / ferme la matrice de corrélation",
    action: basculer("corr"),
  },
  {
    id: "panneau:vue-marche",
    mnemonique: "MAP",
    libelle: "Vue marché (treemap)",
    categorie: "panneau",
    motsCles: ["vue marche", "market map", "treemap", "heatmap", "carte", "secteurs", "capitalisation", "imap"],
    apercu: "Ouvre / ferme la treemap de capitalisation du marché",
    action: () => marketMapUiStore.getState().toggleMarketMap(),
  },
  {
    id: "panneau:vue-marche-imap",
    mnemonique: "IMAP",
    libelle: "Vue marché (treemap)",
    categorie: "panneau",
    motsCles: ["vue marche", "market map", "treemap", "heatmap", "alias map"],
    apercu: "Alias de MAP — ouvre / ferme la treemap de capitalisation du marché",
    action: () => marketMapUiStore.getState().toggleMarketMap(),
  },
  {
    id: "panneau:classement-performances",
    mnemonique: "TOP",
    libelle: "Classement des performances (hausses / baisses)",
    categorie: "panneau",
    motsCles: ["classement", "top", "gainers", "losers", "movers", "hausses", "baisses", "performances", "coinglass"],
    apercu: "Ouvre la vue marché sur les actifs les plus performants (1 h, 24 h, 7 j, 30 j)",
    action: () => marketMapUiStore.getState().ouvrirClassement(),
  },
  {
    id: "panneau:term-structure",
    mnemonique: "TERM",
    libelle: "Structure par terme (basis)",
    categorie: "panneau",
    motsCles: [
      "term structure",
      "structure par terme",
      "basis",
      "contango",
      "backwardation",
      "courbe",
      "futures",
      "deribit",
      "coin-m",
    ],
    apercu: "Ouvre / ferme la courbe de basis annualisé BTC + ETH",
    action: basculer("termStructure"),
  },
  {
    id: "panneau:options",
    mnemonique: "OMON",
    libelle: "Options (smile IV, max pain, GEX/DEX)",
    categorie: "panneau",
    motsCles: [
      "options",
      "omon",
      "smile",
      "iv",
      "volatilite implicite",
      "max pain",
      "put call ratio",
      "dvol",
      "deribit",
      "gex",
      "dex",
      "gamma exposure",
      "delta exposure",
      "cboe",
      "spx",
      "ndx",
      "vix",
      "ibit",
      "etha",
      "maturite constante",
      "butterfly",
      "delta oi",
    ],
    apercu: "Ouvre / ferme le moniteur d'options (smile, GEX/DEX crypto & actions)",
    action: basculer("options"),
  },
  {
    id: "panneau:macroRates",
    mnemonique: "RATE",
    libelle: "Taux & Réserves souveraines",
    categorie: "panneau",
    motsCles: [
      "taux",
      "rendements",
      "obligations",
      "souverain",
      "treasury",
      "bund",
      "banque centrale",
      "fed",
      "bce",
      "ecb",
      "or",
      "gold",
      "reserves",
      "2s10s",
    ],
    apercu: "Ouvre / ferme les taux souverains, directeurs et réserves d'or",
    action: basculer("macroRates"),
  },
  {
    id: "panneau:cot",
    mnemonique: "COT",
    libelle: "Rapport COT (CFTC)",
    categorie: "panneau",
    motsCles: [
      "cot",
      "commitments of traders",
      "cftc",
      "positionnement",
      "net speculatif",
      "non commercial",
      "futures",
      "sentiment",
    ],
    apercu: "Ouvre / ferme le résumé du rapport COT (CFTC)",
    action: basculer("cot"),
  },
  {
    id: "panneau:seasonality",
    mnemonique: "SEAG",
    libelle: "Saisonnalité",
    categorie: "panneau",
    motsCles: ["saisonnalité", "seasonality", "heatmap", "mensuel", "seag"],
    apercu: "Ouvre / ferme la heatmap de saisonnalité du symbole courant",
    action: basculer("seasonality"),
  },
  {
    id: "panneau:vol",
    mnemonique: "VOL",
    libelle: "Volatilité (cône RV, VRP)",
    categorie: "panneau",
    motsCles: ["volatilité", "volatility", "cône", "cone", "rv", "dvol", "vrp", "vol"],
    apercu: "Ouvre / ferme le cône de volatilité réalisée et la comparaison RV/DVOL",
    action: basculer("vol"),
  },
  {
    id: "panneau:fund",
    mnemonique: "FUND",
    libelle: "Fiche société (FUND)",
    categorie: "panneau",
    motsCles: [
      "fondamentaux",
      "societe",
      "action",
      "equity",
      "profil",
      "earnings",
      "resultats",
      "sec",
      "edgar",
      "finnhub",
      "insider",
      "ticker",
    ],
    apercu: "Ouvre / ferme la fiche société (SEC EDGAR + Finnhub)",
    action: basculer("fund"),
  },
  {
    id: "panneau:brief",
    mnemonique: "BRIEF",
    libelle: "Point marché (BRIEF)",
    categorie: "panneau",
    motsCles: ["brief", "point marché", "snapshot", "matin", "morning", "overnight", "résumé", "ouverture"],
    apercu: "Ouvre / ferme le snapshot marché matinal",
    action: basculer("brief"),
  },
  {
    id: "panneau:stablecoins",
    mnemonique: "STBL",
    libelle: "Stablecoins (supply, dominance, pegs)",
    categorie: "panneau",
    motsCles: [
      "stablecoins",
      "stable",
      "usdt",
      "usdc",
      "dai",
      "tether",
      "circle",
      "impression",
      "mint",
      "burn",
      "dominance",
      "peg",
      "depeg",
      "supply",
    ],
    apercu: "Ouvre / ferme l'analyse des stablecoins (DefiLlama)",
    action: basculer("stablecoins"),
  },
  {
    id: "panneau:squeeze",
    mnemonique: "SQZ",
    libelle: "Radar squeeze",
    categorie: "panneau",
    motsCles: [
      "squeeze",
      "radar",
      "funding",
      "oi",
      "open interest",
      "delta oi",
      "quadrant",
      "long squeeze",
      "short squeeze",
      "crowded",
      "sqz",
    ],
    apercu: "Ouvre / ferme le radar de squeeze (funding × ΔOI par quadrant)",
    action: basculer("squeeze"),
  },
  {
    id: "panneau:cbprem",
    mnemonique: "CBPREM",
    libelle: "Coinbase premium",
    categorie: "panneau",
    motsCles: [
      "cbprem",
      "coinbase premium",
      "premium",
      "coinbase",
      "binance",
      "spot",
      "gap",
      "demande institutionnelle",
      "arbitrage",
    ],
    apercu: "Ouvre / ferme le premium spot Coinbase vs Binance (demande institutionnelle US)",
    action: basculer("cbprem"),
  },
  {
    id: "panneau:netliq",
    mnemonique: "NETLIQ",
    libelle: "Liquidité nette Fed",
    categorie: "panneau",
    motsCles: [
      "netliq",
      "liquidite nette",
      "liquidity",
      "fed",
      "walcl",
      "tga",
      "rrp",
      "reverse repo",
      "bilan fed",
      "reserves",
      "macro",
    ],
    apercu: "Ouvre / ferme la liquidité nette de la Fed (WALCL − TGA − RRP sur 2 ans)",
    action: basculer("netliq"),
  },
  {
    id: "panneau:data",
    mnemonique: "DATA",
    libelle: "Sources de données (santé)",
    categorie: "panneau",
    motsCles: [
      "data",
      "sources",
      "santé",
      "health",
      "observabilité",
      "diagnostic",
      "quota",
      "fraicheur",
      "erreur",
      "flux",
      "connexion",
      "statut",
    ],
    apercu: "Ouvre / ferme l'observabilité des sources (états, quotas, fraîcheur, erreurs)",
    action: basculer("data"),
  },
  {
    id: "panneau:dist",
    mnemonique: "DIST",
    libelle: "Distribution des rendements (VaR)",
    categorie: "panneau",
    motsCles: [
      "distribution",
      "dist",
      "var",
      "value at risk",
      "cvar",
      "expected shortfall",
      "quantile",
      "percentile",
      "rendements",
      "risque",
      "queue",
      "tail",
    ],
    apercu: "Ouvre / ferme la distribution empirique des rendements du chart en niveaux de prix (VaR/CVaR)",
    action: basculer("dist"),
  },
  {
    id: "panneau:expy",
    mnemonique: "EXPY",
    libelle: "Journal de trading",
    categorie: "panneau",
    motsCles: [
      "expy",
      "journal",
      "trades",
      "expectancy",
      "esperance",
      "r multiple",
      "risque",
      "win rate",
      "profit factor",
      "equity",
      "backtest manuel",
    ],
    apercu: "Ouvre / ferme le journal de trading (expectancy en R, équité, histogramme)",
    action: basculer("expy"),
  },
  {
    id: "panneau:paper",
    mnemonique: "PAPER",
    libelle: "Paper trading",
    categorie: "panneau",
    motsCles: [
      "paper",
      "papier",
      "simulation",
      "ordre",
      "ordres",
      "market",
      "limit",
      "stop",
      "tp",
      "sl",
      "position",
      "trading",
    ],
    apercu: "Ouvre / ferme le paper trading (ordres simulés, TP/SL, journalisation EXPY)",
    action: basculer("paper"),
  },
  {
    id: "panneau:mine",
    mnemonique: "MINE",
    libelle: "Coût de production (minage)",
    categorie: "panneau",
    motsCles: [
      "mine",
      "minage",
      "mining",
      "cout de production",
      "production cost",
      "hashprice",
      "hashrate",
      "difficulte",
      "difficulty",
      "electricite",
      "kwh",
      "plancher",
      "capriole",
    ],
    apercu: "Ouvre / ferme le coût de production du minage BTC (plancher électrique, all-in, hashprice)",
    action: basculer("mine"),
  },
  {
    id: "panneau:whales",
    mnemonique: "WHALES",
    libelle: "Mouvements de baleines",
    categorie: "panneau",
    motsCles: [
      "baleines",
      "whales",
      "whale",
      "transferts",
      "on-chain",
      "onchain",
      "depot",
      "retrait",
      "exchange flow",
      "hyperliquid",
      "positions",
      "smart money",
    ],
    apercu: "Ouvre / ferme les gros transferts on-chain et les positions des top comptes Hyperliquid",
    action: basculer("whales"),
  },
  {
    id: "panneau:cycle",
    mnemonique: "CYCLE",
    libelle: "Cycle 4 ans (halving)",
    categorie: "panneau",
    motsCles: [
      "cycle",
      "halving",
      "4 ans",
      "four year",
      "bull",
      "bear",
      "top",
      "bottom",
      "drawdown",
      "mayer",
      "mvrv",
      "saison",
      "post-halving",
    ],
    apercu: "Ouvre / ferme la position dans le cycle de 4 ans BTC (4 cycles alignés jour-0, Mayer, MVRV)",
    action: basculer("cycle"),
  },
  {
    id: "panneau:btc-power-law",
    mnemonique: "BPL",
    libelle: "Bitcoin Power Law",
    categorie: "panneau",
    motsCles: [
      "bitcoin",
      "btc",
      "power law",
      "loi de puissance",
      "regression",
      "log-log",
      "quantile",
      "percentile",
      "bandes",
    ],
    apercu: "Ouvre / ferme le modèle de puissance BTC et ses bandes de présence historiques",
    action: basculer("btcPowerLaw"),
  },
  {
    id: "panneau:evts",
    mnemonique: "EVTS",
    libelle: "Étude d'évènements",
    categorie: "panneau",
    motsCles: [
      "evts",
      "évènement",
      "evenement",
      "event study",
      "cpi",
      "nfp",
      "fomc",
      "macro",
      "alignement",
      "réaction",
    ],
    apercu: "Ouvre / ferme l'étude d'évènements (perf alignée autour des CPI/NFP/FOMC)",
    action: basculer("evts"),
  },
  {
    id: "panneau:scen",
    mnemonique: "SCEN",
    libelle: "Stress-test",
    categorie: "panneau",
    motsCles: [
      "stress",
      "stress-test",
      "scénario",
      "scenario",
      "choc",
      "chocs",
      "risque",
      "beta",
      "bêta",
      "var",
      "krach",
      "scen",
    ],
    apercu: "Ouvre / ferme le stress-test scénarios (sliders facteurs, P&L estimé, jauge VaR)",
    action: basculer("scen"),
  },
  {
    id: "panneau:cap",
    mnemonique: "CAP",
    libelle: "Capitalisation & dominance",
    categorie: "panneau",
    motsCles: [
      "capitalisation",
      "market cap",
      "mcap",
      "total",
      "total2",
      "total3",
      "dominance",
      "btc.d",
      "btcd",
      "eth.d",
      "altseason",
      "alts",
      "cap",
    ],
    apercu: "Ouvre / ferme TOTAL, TOTAL3 et les dominances (BTC, ETH, alts, top 100)",
    action: basculer("mcap"),
  },
  {
    id: "panneau:sect",
    mnemonique: "SECT",
    libelle: "Secteurs crypto",
    categorie: "panneau",
    motsCles: [
      "secteurs",
      "sectors",
      "groupes",
      "narratives",
      "rotation",
      "l1",
      "defi",
      "memes",
      "ia",
      "rwa",
      "gaming",
      "privacy",
      "sect",
    ],
    apercu: "Ouvre / ferme la performance par secteur crypto (mapping curé, perf pondérée par cap)",
    action: basculer("sect"),
  },
  {
    id: "panneau:funding-matrix",
    mnemonique: "FUNDX",
    libelle: "Funding cross-exchange",
    categorie: "panneau",
    motsCles: [
      "funding",
      "cross-exchange",
      "cross exchange",
      "apr",
      "annualise",
      "perp",
      "binance",
      "bybit",
      "okx",
      "hyperliquid",
      "dex",
      "arbitrage",
      "fundx",
    ],
    apercu: "Ouvre / ferme la comparaison de funding perp (Binance/Bybit/OKX/Hyperliquid)",
    action: basculer("fundingMatrix"),
  },
  {
    id: "panneau:liquidations",
    mnemonique: "LIQ",
    libelle: "Liquidations",
    categorie: "panneau",
    motsCles: [
      "liquidations",
      "liquidation",
      "liq",
      "forceorder",
      "force order",
      "long liq",
      "short liq",
      "cascade",
      "squeeze",
      "perp",
      "bybit",
      "okx",
      "hyperliquid",
    ],
    apercu: "Ouvre les liquidations et les contrats perpétuels Hyperliquid",
    action: basculer("liquidations"),
  },
  {
    id: "panneau:futures-hl",
    mnemonique: ENTREE_FUT.mnemonique,
    libelle: ENTREE_FUT.libelle,
    categorie: "panneau",
    motsCles: ["perp", "long", "short", "liquidations", "positions", "fermetures", "funding", "adresse"],
    apercu: "Analyse par actif les positions et les exécutions observées sur Hyperliquid",
    action: ENTREE_FUT.ouvrir,
  },

  // ─── Sections CryptoQuant (navigation intra-fenêtre, aucune fenêtre nouvelle) ───
  {
    id: "panneau:cq-takers",
    mnemonique: ENTREES_CQ.takers.mnemonique,
    libelle: ENTREES_CQ.takers.libelle,
    categorie: "panneau",
    motsCles: ["takers", "taker", "flux", "cryptoquant", "acheteur", "vendeur", "vwap"],
    apercu: "Ouvre DES et déplie les flux takers",
    action: naviguerCq("takers"),
  },
  {
    id: "panneau:cq-mineurs",
    mnemonique: ENTREES_CQ.mineurs.mnemonique,
    libelle: ENTREES_CQ.mineurs.libelle,
    categorie: "panneau",
    motsCles: ["mineurs", "mineur", "cotes", "production", "mara", "riot", "cryptoquant"],
    apercu: "Ouvre CHAIN et déplie les mineurs cotés",
    action: naviguerCq("mineurs"),
  },

  // ─── Gestion globale des fenêtres (agit sur toutes les fenêtres à la fois) ───
  {
    id: "panneau:wmin",
    mnemonique: "WMIN",
    libelle: "Réduire toutes les fenêtres",
    categorie: "panneau",
    motsCles: ["fenetres", "windows", "reduire", "minimiser", "minimize", "tout reduire", "wmin"],
    apercu: "Réduit d'un coup toutes les fenêtres ouvertes dans la barre de tâches",
    action: () => windowManagerStore.getState().minimizeAll(),
  },
  {
    id: "panneau:wall",
    mnemonique: "WALL",
    libelle: "Restaurer toutes les fenêtres",
    categorie: "panneau",
    motsCles: ["fenetres", "windows", "restaurer", "restore", "tout restaurer", "afficher", "wall"],
    apercu: "Restaure d'un coup toutes les fenêtres réduites",
    action: () => windowManagerStore.getState().restoreAll(),
  },
  {
    id: "panneau:wtile",
    mnemonique: "WTILE",
    libelle: "Mosaïque des fenêtres",
    categorie: "panneau",
    motsCles: ["fenetres", "windows", "mosaique", "tile", "grille", "tuiles", "disposer", "wtile"],
    apercu: "Dispose les fenêtres ouvertes en mosaïque plein écran",
    action: () => windowManagerStore.getState().tileOpenWindows(),
  },
  {
    id: "panneau:wcasc",
    mnemonique: "WCASC",
    libelle: "Cascade des fenêtres",
    categorie: "panneau",
    motsCles: ["fenetres", "windows", "cascade", "empiler", "escalier", "wcasc"],
    apercu: "Réempile les fenêtres ouvertes en cascade",
    action: () => windowManagerStore.getState().cascadeAll(),
  },
  {
    id: "panneau:wclose",
    mnemonique: "WCLOSE",
    libelle: "Fermer TOUTES les fenêtres",
    categorie: "panneau",
    motsCles: ["fenetres", "windows", "fermer", "close", "tout fermer", "fermer toutes", "wclose"],
    apercu: "Ferme d'un coup toutes les fenêtres ouvertes (géométrie conservée)",
    action: () => windowManagerStore.getState().closeAll(),
  },
];

/**
 * BT — commande rapatriée de `store/backtest.ts` : ce store (≈ 6,7 Ko gzip avec ses
 * dépendances) ne sert qu'une fois BacktestWindow montée (React.lazy) et reste hors du
 * chargement initial (garde-fou : chargementInitial.test.ts). La bascule est exactement
 * celle de `backtestStore.toggle()` ; l'état `open` du store se recale à son chargement
 * (`mirrorOpenState`). Tableau à part pour garder sa place dans la palette (App.tsx).
 */
export const commandesBacktest: Commande[] = [
  {
    id: "panneau:backtest",
    mnemonique: "BT",
    libelle: "Backtest de stratégie",
    categorie: "panneau",
    motsCles: ["backtest", "bt", "strategie", "test", "equity", "backtesting", "regles", "strategy lab", "sensibilité"],
    apercu: "Lancez un backtest puis comparez les scénarios de Strategy Lab.",
    action: basculer("backtest"),
  },
];

/**
 * EQS — commande rapatriée de `store/screener.ts` : ce store n'est tiré que par des modules
 * chargés à la demande (fenêtres EQS, SQZ et BRIEF, store SIG) et reste hors du chargement
 * initial (garde-fou : chargementInitial.test.ts). La bascule est exactement celle de
 * `screenerStore.toggle()` ; l'état `open` du store se recale à son chargement
 * (`mirrorOpenState`). Tableau à part pour garder sa place dans la palette (App.tsx).
 */
export const commandesScreener: Commande[] = [
  {
    id: "panneau:screener",
    mnemonique: "EQS",
    libelle: "Screener d'actifs",
    categorie: "panneau",
    motsCles: [
      "screener",
      "eqs",
      "scan",
      "filtre",
      "rsi",
      "funding",
      "volume",
      "survendu",
      "crowded",
      "squeeze",
      "oi",
      "positionnement",
    ],
    apercu: "Ouvre / ferme le screener d'actifs",
    action: basculer("screener"),
  },
];

/**
 * MARKS — commande rapatriée de `chart/tradeMarkers.ts` : le contrôleur (overlay KLineChart
 * des trades et notes, démarré à l'import) ne sert qu'une fois les marqueurs activés et
 * reste hors du chargement initial (garde-fou : chargementInitial.test.ts), comme les
 * marqueurs éco (chart/ecoMarkers, chargés avec EcoWindow qui seule les active). Le premier
 * appel charge le module puis bascule, les suivants ne font que basculer.
 */
export const commandesTradeMarkers: Commande[] = [
  {
    id: "action:marks",
    mnemonique: "MARKS",
    libelle: "Trades & notes (chart) — activer / désactiver",
    categorie: "action",
    motsCles: ["marks", "trades", "notes", "portefeuille", "positions", "pnl", "annotations", "chart"],
    apercu: "Épingle les entrées/sorties et notes ancrées sur le graphe",
    action: () => {
      void import("../chart/tradeMarkers")
        .then(({ tradeMarksStore }) => tradeMarksStore.getState().basculer())
        .catch((erreur: unknown) => console.warn("[AXIOM] MARKS : marqueurs non chargés", erreur));
    },
  },
];

/**
 * WHALE — commande rapatriée de `chart/whaleBubbles.ts` : son contrôleur (overlay
 * KLineChart, flux aggTrades spot + perp, ≈ 5 Ko gzip) ne sert qu'une fois les bulles
 * activées et reste hors du chargement initial (garde-fou : chargementInitial.test.ts).
 * Le module démarre son contrôleur à l'import ; le premier appel le charge puis bascule,
 * les suivants ne font que basculer (module déjà évalué).
 */
export const commandesWhaleBubbles: Commande[] = [
  {
    id: "action:whale-bubbles",
    mnemonique: "WHALE",
    libelle: "Bulles de prints baleines — activer / désactiver",
    categorie: "action",
    motsCles: ["whale", "baleines", "prints", "bulles", "trades", "notionnel", "agressif"],
    apercu: "Épingle les gros trades agressifs sur le chart, en bulles proportionnelles au notionnel",
    action: () => {
      void import("../chart/whaleBubbles")
        .then(({ whaleBubblesStore }) => whaleBubblesStore.getState().basculer())
        .catch((erreur: unknown) => console.warn("[AXIOM] WHALE : bulles de prints non chargées", erreur));
    },
  },
];

/**
 * BOOK — commande rapatriée de `chart/depthHeat.ts` : ce module (échantillonnage du carnet
 * via `data/depth`, contrôleur canvas, `rampesHeat`) ne sert qu'une fois la heatmap activée
 * et reste hors du chargement initial (garde-fou : chargementInitial.test.ts) ; seul son
 * store de bascule (`chart/depthHeatBascule`) y demeure, écouté par ChartInstance. Le module
 * démarre son contrôleur de souscription à l'import ; le premier appel le charge puis
 * bascule, les suivants ne font que basculer (module déjà évalué).
 */
export const commandesDepthHeat: Commande[] = [
  {
    id: "action:depth-heat",
    mnemonique: "BOOK",
    libelle: "Heatmap de liquidité du carnet (chart) — activer / désactiver",
    categorie: "action",
    motsCles: ["book", "carnet", "orderbook", "liquidite", "depth", "heatmap", "bookmap", "chart"],
    apercu: "Superpose la trace temps × prix de la liquidité du carnet d'ordres (style Bookmap)",
    action: () => {
      void import("../chart/depthHeat")
        .then(({ depthHeatStore }) => depthHeatStore.getState().basculer())
        .catch((erreur: unknown) => console.warn("[AXIOM] BOOK : heatmap du carnet non chargée", erreur));
    },
  },
];

/**
 * SIG — commande rapatriée de `store/signaux.ts` : ce store (avec `data/signaux` et
 * `data/validationSignaux`, ≈ 3,8 Ko gzip) ne sert qu'à ScreenerWindow (React.lazy) et reste
 * hors du chargement initial (garde-fou : chargementInitial.test.ts). L'action charge le
 * store — le même code que la fenêtre chargera — puis choisit la vue AVANT d'ouvrir la
 * fenêtre, qui ne s'affiche donc jamais d'abord sur la vue « filtres ».
 */
export const commandesSignaux: Commande[] = [
  {
    id: "panneau:signaux",
    mnemonique: "SIG",
    libelle: "Signaux — scan de setups",
    categorie: "panneau",
    motsCles: ["signaux", "setup", "confluence", "inbox", "divergence", "squeeze", "build-up", "crowded", "quadrant"],
    apercu: "Ouvre le screener en vue Signaux (détection de setups)",
    action: () => {
      // Chunk introuvable (déploiement, réseau) : EQS s'ouvre quand même, sur sa vue courante.
      void import("../store/signaux")
        .then(({ signauxStore }) => signauxStore.getState().setVue("signaux"))
        .catch((erreur: unknown) => console.warn("[AXIOM] SIG : vue Signaux non chargée", erreur))
        .finally(() => windowManagerStore.getState().openWindow("screener"));
    },
  },
];
