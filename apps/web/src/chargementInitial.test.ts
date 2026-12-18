/**
 * Garde-fou du chemin de chargement initial (budget d'entrée vérifié au build par
 * scripts/verifier-budget-build.mjs, plafond 360 000 o gzip niveau 9).
 *
 * Certains modules ne servent qu'une fois leur fenêtre montée ou leur action lancée : leur
 * fenêtre les tire par React.lazy, un calcul par `import()`. Un seul import statique depuis
 * un module du chemin initial (main.tsx et ses imports statiques transitifs) les ferait
 * revenir dans le chunk d'entrée — `store/backtest.ts` y pesait 6,7 Ko gzip pour la seule
 * commande BT de la palette, désormais une bascule du gestionnaire de fenêtres.
 *
 * Ce test reconstruit ce chemin depuis les sources : imports relatifs de VALEUR (un import de
 * types est effacé à la compilation ; un import mixte `{ a, type B }` reste de valeur), effets
 * de bord `import "x"` et ré-exports compris ; `import()` reste différé. Les lignes de
 * commentaire sont ignorées. Le graphe obtenu peut compter une arête de trop (un import de
 * valeur utilisé seulement comme type), jamais une de moins : le garde-fou penche vers le refus.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = dirname(fileURLToPath(import.meta.url)); // apps/web/src

/** Modules différés : jamais sur le chemin initial (chemins src-relatifs, sans extension). */
const MODULES_DIFFERES: Record<string, string> = {
  "data/macro/publicationArchive": "archives/import macro — chargés avec EVTS ; seule la capture de consensus appartient au démarrage",
  "store/backtest": "store du backtest — chargé avec BacktestWindow (React.lazy)",
  "data/backtestFunding": "funding réel du backtest — import() au lancement d'un run",
  "data/brief": "overnight de la watchlist — import() depuis rafraichirRegime (commit 7784984)",
  "store/signaux": "store des signaux — import() par la commande SIG (commands/windowPanels), chargé avec ScreenerWindow",
  "data/screenerRun": "pipeline d'un run du screener — import() par le premier scan d'une alerte de preset (alerts/runtime) et avec store/screener",
  "data/screener": "filtres, presets et constantes du screener — chargés avec data/screenerRun, les fenêtres EQS / SQZ / SIG et le worker",
  "store/screener": "store du screener — chargé à la demande (fenêtres EQS, SQZ, BRIEF ; store SIG) ; EQS bascule par commands/windowPanels",
  "store/macroRatesView": "vue macro — import() par la commande MACRO (commands/registry), chargée avec MacroRatesWindow",
  "data/macro/catalogueMacro": "catalogue macro — chart/macro importe fred et stablecoins sans passer par le baril data/macro",
  "chart/whaleBubbles": "bulles de prints baleines — import() par la commande WHALE (commands/windowPanels), contrôleur démarré au premier usage",
  "chart/tradeMarkers": "marqueurs trades & notes — import() par la commande MARKS (commands/windowPanels), aussi chargé avec EcoWindow et BacktestWindow",
  "chart/ecoMarkers": "marqueurs éco — chargés avec EcoWindow (React.lazy), seule à les activer",
  "chart/depthHeat": "heatmap du carnet — import() par la commande BOOK (commands/windowPanels) et par ChartInstance à la première activation ; seul chart/depthHeatBascule reste au démarrage",
  "chart/orderflow": "contrôleur orderflow/footprint/CVD — import() par ChartInstance à la première activation",
  "data/intrabar": "sous-bougies Binance du VPVR, de la VPFR et du footprint — import() à la première activation (volumeProfile, volumeRangeOverlay) et via chart/orderflow",
  // Chantier « outils d'analyse et sources » du 7 novembre 2026 (modules nouveaux, tous différés).
  "data/screenerRegles": "règles, amorce et évaluation d'EQS — chargées avec ScreenerWindow (React.lazy) et le worker du screener",
  "data/screenerOperandes": "catalogue d'opérandes d'EQS — chargé avec ScreenerWindowConditions",
  "data/screenerEtage": "boucle de l'étage indicateurs d'EQS — dans le worker du screener seulement",
  "data/harRv": "prévision HAR-RV — import() par la règle (chart/measureTool) et avec les bandes RV",
  "chart/niveaux/bandesRv": "source « Bandes RV » — composite paresseux des niveaux (chart/niveaux/composite) et DistWindow (React.lazy)",
  "data/saisonAlts": "largeur historisée et saison des alts — chargée avec BREADTH / le BRIEF (data/breadth)",
  "data/rotationRelative": "rotation contre BTC — chargée avec CorrWindow (React.lazy)",
  "data/regimeTransversal": "régime transversal — chargé avec CorrWindow et la section du BRIEF (React.lazy)",
  "data/surfaceConstante": "surface à maturité constante — chunk d'OMON (OptionsWindow, React.lazy)",
  "data/deltaOiStrikes": "ΔOI par strike — chunk d'OMON (OptionsWindow, React.lazy)",
  "data/attentionWiki": "pages vues Wikipédia — chargées avec CycleWindow (React.lazy)",
  "data/cbprem": "prime Coinbase — chargée avec CbpremWindow (React.lazy) et store/cbprem",
  "data/eco": "calendrier économique (ForexFactory / FRED / FOMC) — import() par store/eco à la demande",
  "chart/rampesHeat": "rampes des heatmaps — partagées par chart/depthHeat et chart/liquidationHeat, tous deux différés",
  "data/depth": "carnet Binance (WS + agrégation) — chargé avec DomWindow (React.lazy) et chart/depthHeat",
  "chart/bougiesUnite": "indicateurs sur unité supérieure (chargement, calcul, projection) — import() par chart/indicators à la première instance qui porte `params.unite`",
  "chart/uniteSuperieure": "éligibilité de l'unité supérieure — chargée avec chart/bougiesUnite et l'éditeur de paramètres (menu Indicateurs)",
  "data/dominanceStablecoins": "dominance des stablecoins STABLE.D (requêtes CMC, cache, calcul, repoll) — import() mémorisé par data/mcapCandles à l'ouverture de la série",
  // Constat WEB-3 de la revue du 6 novembre 2026 : runtime des alertes et ce qu'il entraînait (≈ 7,8 Ko gzip de moins au chargement initial).
  "alerts/runtime": "runtime des alertes — import() par alerts/demarrageDiffere au montage d'App (échec signalé et retenté), aussi chargé avec AlertsPanel (React.lazy)",
  "store/presetAlerts": "alertes de preset d'EQS — chargées avec alerts/runtime, AlertsPanel et ScreenerWindow (React.lazy)",
  "store/fluxCapitaux": "store des flux de capitaux — chargé avec alerts/runtime et les sections CHAIN / STBL / BRIEF (React.lazy)",
  "components/CloturesHl": "relevé des clôtures hors liquidation à la demande",
  "data/cloturesHl": "calcul des clôtures sur une heure à l’ouverture du relevé",
  "components/liquidationsWindow.util": "calculs de la fenêtre LIQ (minute glissante de liq-cascade) — chargés avec alerts/runtime et LiquidationsWindow (React.lazy)",
  "WindowLayer": "cadre des fenêtres à leur première ouverture",
  "components/FloatingWindow": "cadre individuel chargé avec WindowLayer",
  "components/DrawingToolbar": "barre de dessin chargée séparément au montage des outils",
  "components/FocusControls": "outils du mode Focus",
  "components/WorkspacePanel": "édition des espaces de travail",
  "components/ThemeSwitcher": "personnalisation des couleurs",
  "data/positioning": "ratios des comptes, positions et volumes à la demande",
  "data/onchain/coinmetrics": "séries MVRV et capitalisation à la demande",
  "data/onchain/blockchainNvt": "série NVT à la demande",
  // Ratios ÷ autre actif (demande du 22 novembre 2026) : seule l'entrée du menu ÷ ▾ est au démarrage.
  "components/ChoixDiviseur": "sélecteur « Autre actif… » du menu ÷ ▾ — React.lazy depuis SymbolBanner",
  "data/choixDiviseur": "composition d'un diviseur libre et options du sélecteur — chargées avec ChoixDiviseur",
};

/** `import type { A } from "x"`, `import type * as M from "x"`, `export type { A } from "x"`, multi-lignes compris. */
const IMPORT_TYPE =
  /\b(?:import\s+type\s+(?:\{[^}]*\}|\*\s+as\s+\w+|\w+)|export\s+type\s*\{[^}]*\})\s*from\s*["'][^"']*["']/g;
/** Spécificateurs statiques : `from "x"` (import ou ré-export) et `import "x"` (effet de bord). */
const SPECIFIANT_STATIQUE = /\bfrom\s*["']([^"']+)["']|\bimport\s*["']([^"']+)["']/g;
/** Ligne de commentaire (`//`, ouverture ou corps d'un bloc `/* … *\/`). */
const LIGNE_COMMENTAIRE = /^\s*(?:\/\/|\/\*|\*).*$/gm;

/** Spécificateurs relatifs importés statiquement par `texte`. */
function specifiantsStatiques(texte: string): string[] {
  const code = texte.replace(LIGNE_COMMENTAIRE, "").replace(IMPORT_TYPE, "");
  const resultat: string[] = [];
  for (const m of code.matchAll(SPECIFIANT_STATIQUE)) {
    const specifiant = m[1] ?? m[2];
    if (specifiant !== undefined && specifiant.startsWith(".")) resultat.push(specifiant);
  }
  return resultat;
}

/** Fichier source (src-relatif, séparateurs « / ») d'un spécificateur relatif, ou null (CSS, asset…). */
function resoudre(fichier: string, specifiant: string): string | null {
  const base = posix.join(posix.dirname(fichier), specifiant.replace(/\?.*$/, "")).replace(/\.js$/, "");
  for (const candidat of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
    if (!/\.(ts|tsx)$/.test(candidat)) continue;
    const absolu = join(SRC, candidat);
    if (existsSync(absolu) && statSync(absolu).isFile()) return candidat;
  }
  return null;
}

/** Modules atteints depuis main.tsx par imports statiques (src-relatifs, sans extension). */
function cheminInitial(): Map<string, string> {
  const parent = new Map<string, string>([["main.tsx", ""]]);
  const pile = ["main.tsx"];
  while (pile.length > 0) {
    const fichier = pile.pop() as string;
    for (const specifiant of specifiantsStatiques(readFileSync(join(SRC, fichier), "utf8"))) {
      const cible = resoudre(fichier, specifiant);
      if (cible === null || parent.has(cible)) continue;
      parent.set(cible, fichier);
      pile.push(cible);
    }
  }
  return new Map([...parent].map(([f, p]) => [f.replace(/\.(ts|tsx)$/, ""), p]));
}

/** Chaîne d'imports main.tsx → … → module, pour le diagnostic. */
function chaine(parents: Map<string, string>, module: string): string {
  const etapes = [module];
  let courant = parents.get(module);
  while (courant !== undefined && courant !== "") {
    etapes.unshift(courant);
    courant = parents.get(courant.replace(/\.(ts|tsx)$/, ""));
  }
  return etapes.join(" → ");
}

describe("chemin de chargement initial", () => {
  it("lit les imports de valeur et laisse passer types, import() et commentaires", () => {
    expect(specifiantsStatiques('import { a } from "./a";\nexport { b } from "../b";\nimport "./effet";')).toEqual([
      "./a",
      "../b",
      "./effet",
    ]);
    expect(specifiantsStatiques('import { a, type B } from "./mixte";')).toEqual(["./mixte"]);
    expect(specifiantsStatiques('import type {\n  A,\n  B,\n} from "./types";\nexport type { C } from "./c";')).toEqual([]);
    expect(specifiantsStatiques('const m = await import("./differe");')).toEqual([]);
    expect(specifiantsStatiques('/**\n * import { x } from "./doc";\n */\n// import "./ligne";')).toEqual([]);
    expect(specifiantsStatiques('import { createStore } from "zustand/vanilla";')).toEqual([]);
  });

  it("reconstruit le vrai chemin initial (témoins présents)", () => {
    const chemin = cheminInitial();
    // Témoins : sans eux, un garde-fou vide passerait au vert sans rien vérifier.
    for (const temoin of ["App", "commands/windowPanels", "store/windowManager", "chart/ChartInstance"]) {
      expect(chemin.has(temoin), `témoin absent du chemin initial : ${temoin}`).toBe(true);
    }
  });

  it("aucun module différé n'est importé statiquement depuis le chemin initial", () => {
    const chemin = cheminInitial();
    const fautes = Object.keys(MODULES_DIFFERES)
      .filter((module) => chemin.has(module))
      .map((module) => `${chaine(chemin, module)} (${MODULES_DIFFERES[module]})`);
    expect(fautes).toEqual([]);
  });
});
