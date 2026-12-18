/**
 * Persistance locale (localStorage) — restaure et sauvegarde l'état du terminal :
 *  - le `ChartState` (symbole, source, timeframe, indicateurs actifs + params) ;
 *  - la watchlist (GROUPES nommés, onglet actif, sources par symbole) ;
 *  - l'état de SESSION jusqu'ici volatil (comparaison, toggles orderflow / profil de
 *    volume / revenus / liquidations, overlays macro, sections repliées de la sidebar,
 *    échelle de l'axe).
 *
 * Wiring (cf. main.tsx) : `hydrateStores()` AVANT le rendu (les stores prennent la
 * valeur persistée), puis `enablePersistence()` qui sauvegarde sur changement.
 *
 * PERSISTANCE DURABLE (Phase 2.E2 — daemon axiomd, OPTIONNEL) : DUAL-WRITE. L'hydratation
 * reste 100 % synchrone depuis localStorage (comportement inchangé) ; en plus, chaque
 * écriture des clés gérées est DOUBLÉE d'un `kvPut` debouncé vers le daemon (namespace
 * « persist », `cle` = clé localStorage) SI le daemon est détecté. Au boot, après
 * l'hydratation locale, `enablePersistence()` déclenche une réconciliation asynchrone :
 * on lit le snapshot du daemon et, par comparaison d'horodatage (SQLite = source de
 * vérité quand le daemon est là), on ADOPTE ce qui est plus récent côté daemon (réappliqué
 * À CHAUD via les hydrateurs par SETTERS ci-dessous — même mécanisme sans reload que
 * `workspaces.applyContent`) et on POUSSE ce qui est plus récent côté local. Sans daemon :
 * aucun effet, repli localStorage intégral (zéro régression).
 *
 * Les six clés du terminal sont réconciliées ici. Le travail personnel est miroitée
 * par ses fonctions de sauvegarde dans le même namespace, pour restauration explicite
 * avec rechargement. Thème et credentials restent hors snapshots.
 *
 * Garde anti-écriture-en-boucle : on N'ÉCRIT PAS sur tick. Les souscriptions ne visent
 * que des stores BASSE fréquence ; celle du marketStore ne sauvegarde que si
 * symbole/source/timeframe changent (le buffer de bougies, lui, est ignoré).
 *
 * Note périmètre : le thème (`store/theme`) et les alertes (`store/alerts`) gèrent leur
 * propre persistance dans leur module respectif ; ils ne sont donc pas re-persistés ici,
 * mais leurs clés `axiom:*` sont bien couvertes par l'export/import de sauvegarde.
 * Tous les credentials fournisseurs sont exclus du fichier et préservés à l'import,
 * quel que soit leur préfixe — cf. `exporterSauvegarde`.
 */
import { EXCHANGE_IDS, type ChartState, type ExchangeId, type Timeframe } from "@axiom/types";
import {
  daemonPret,
  detectDaemon,
  kvPut,
  kvDelete,
  kvSnapshot,
  type SnapshotKv,
  initialiserMiroirPersonnel,
} from "../data/daemon";
import { SUPPORTED_TIMEFRAMES, supportedTimeframesFor, timeframeProche } from "../data/adapters";
import { defaultParams, migratePersistedIndicators, indicatorsStore } from "./indicators";
import { indicatorSetsStore, migrerJeuxPersistes } from "./indicatorSets";
import { exchangeForSymbol, marketStore } from "./market";
import {
  watchlistStore,
  DEFAULT_WATCHLIST,
  PRINCIPAL_GROUP_ID,
  symboleWatchlist,
  type WatchlistGroup,
  type WatchlistSource,
} from "./watchlist";
import { compareStore } from "./compare";
import { orderflowStore } from "./orderflow";
import { refSymbolStore } from "./refSymbol";
import { volumeProfileStore } from "./volumeProfile";
import { revenueStore } from "./revenue";
import { macroOverlayStore, MACRO_OVERLAYS, type MacroOverlayId } from "./macro-overlays";
import { denominateurStore } from "./denominateur";
import { DENOMINATEURS, type DenominateurId } from "../data/ratio";
import { uiSectionsStore } from "./ui-sections";
import { priceScaleStore, type PriceScaleType } from "../chart/Chart";
import { liqMarksStore, type LiqHeatMode, type LiqMarksState, type Granularite } from "../chart/liquidationMarkers";
import { liqEstStore, LEVIERS } from "../chart/liquidationEstimates";
import { hlLiqStore } from "../data/hyperliquidLiq";
import { distOverlayStore } from "../chart/distLignes";
import { niveauxOverlaysStore, type FamilleNiveauxCles } from "../chart/niveauxOverlays";
import { windowManagerStore, WINDOW_REGISTRY, type EtatFenetre } from "./windowManager";
import { syntheticsStore } from "./synthetics";
import { estSymboleCapitalisation, resoudreSerieAutonome } from "../data/mcap";
import { parseSyntheticSymbol } from "../data/synthetic";
import { CLES_SNAPSHOT, remplacerClesLocales } from "../data/sauvegardeLocale";
import { CLE_GENERATION_ABONNEMENT, CLE_REFUS_ABONNEMENT } from "../data/onchain/refusAbonnementBg";

const CHART_KEY = "axiom:chartState:v1";
const WINDOW_MANAGER_KEY = "axiom:windowManager:v1";
const WATCH_KEY = "axiom:watchlist:v1";
const SESSION_KEY = "axiom:sessionUi:v1";
const SYNTHETIC_RECENTS_KEY = "axiom:synthetic:recents:v1";
/** Jeux d'indicateurs nommés (rappelables depuis le menu et la palette). */
const INDICATOR_SETS_KEY = "axiom:indicatorSets:v1";

/** Préfixe commun de toutes les clés du terminal (export/import de sauvegarde). */
const AXIOM_PREFIX = "axiom:";

// ─────────────────────────── Dual-write daemon (Phase 2.E2) ───────────────────────────

/** Namespace KV du daemon où sont miroitées les clés gérées ici. */
const NS_PERSIST = "persist";
/** Clés localStorage réconciliées et hydratables à chaud par ce module. */
const MANAGED_KEYS: readonly string[] = [CHART_KEY, WATCH_KEY, SESSION_KEY, WINDOW_MANAGER_KEY, SYNTHETIC_RECENTS_KEY, INDICATOR_SETS_KEY];
/** Horodatages locaux (ms) par clé gérée — arbitre la réconciliation. NON miroité. */
const META_KEY = "axiom:persistMeta:v1";
/** Fenêtre de coalescence des kvPut par clé (ms). */
const DEBOUNCE_MIROIR_MS = 400;

/** Valeur sérialisée en attente d'envoi + minuteur de debounce, par clé. */
const enAttenteMiroir = new Map<string, string>();
const minuteursMiroir = new Map<string, ReturnType<typeof setTimeout>>();

/** Sources câblées : seules valeurs d'exchange restaurables (cf. data/adapters.ts).
 * Dérivé de la source de vérité unique `EXCHANGE_IDS` (@axiom/types) — plus de copie locale. */
const RESTORABLE_EXCHANGES: ExchangeId[] = [...EXCHANGE_IDS];

/** Échelles d'axe prix valides (miroir de PriceScaleType). */
const PRICE_SCALES: PriceScaleType[] = ["normal", "log", "percentage"];

/** Lecture JSON tolérante (localStorage indisponible / JSON corrompu => null). */
function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** setItem tolérant (quota / mode privé => silencieux). */
function setItemSafe(key: string, valeur: string): void {
  try {
    localStorage.setItem(key, valeur);
  } catch {
    /* ignore : la persistance est best-effort */
  }
}

/**
 * MULTI-FENÊTRES (BroadcastChannel, cf. store/sync.ts) : chaque fenêtre exécute son
 * propre enablePersistence, or les clés gérées ici sont des instantanés COMPLETS
 * (currentChartState re-sérialise aussi les indicateurs). Une fenêtre PASSIVE qui
 * applique un changement distant (setSymbol diffusé) réécrirait la clé avec SON état
 * en mémoire — et perdrait ce que la fenêtre active vient d'y mettre (le dual-write
 * daemon rendant la perte durable). Garde minimale : seule la fenêtre FOCALISÉE écrit
 * (toute mutation d'origine utilisateur s'y produit ; l'écriture est synchrone dans
 * l'action, le focus ne bouge pas entre-temps). `document` absent (tests Node,
 * mono-fenêtre de fait) → on écrit toujours.
 */
function fenetreDoitPersister(): boolean {
  if (typeof document === "undefined") return true;
  return document.hasFocus();
}

/**
 * Écriture JSON tolérante. DUAL-WRITE : pour les clés gérées, on note l'horodatage
 * local (arbitrage de réconciliation) et on DOUBLE l'écriture d'un `kvPut` debouncé
 * vers le daemon (si détecté). L'hydratation, elle, reste 100 % synchrone (localStorage).
 */
function writeJson(key: string, value: unknown): void {
  if (!fenetreDoitPersister()) return; // fenêtre passive : ne pas écraser la clé
  const serialise = JSON.stringify(value);
  setItemSafe(key, serialise);
  if (MANAGED_KEYS.includes(key)) {
    noterMetaLocale(key);
    programmerMiroir(key, serialise);
  }
}

/** Lecture de la table d'horodatages locale (clé gérée → ms). Tolérante. */
function lireMeta(): Record<string, number> {
  const m = readJson<Record<string, number>>(META_KEY);
  return m && typeof m === "object" && !Array.isArray(m) ? m : {};
}

/** Écrit la table d'horodatages (NON miroitée au daemon). */
function ecrireMeta(meta: Record<string, number>): void {
  setItemSafe(META_KEY, JSON.stringify(meta));
}

/**
 * Note l'instant d'écriture LOCALE d'une clé (horloge murale). Persisté même daemon
 * absent : c'est ce qui permet, au prochain démarrage avec daemon, de savoir qu'un
 * changement local est plus récent que la copie du daemon (et de le pousser).
 */
function noterMetaLocale(cle: string): void {
  const meta = lireMeta();
  meta[cle] = Date.now();
  ecrireMeta(meta);
}

/**
 * Programme (debounce) l'envoi d'une valeur au daemon. NE SONDE PAS le réseau :
 * si le daemon n'est pas déjà confirmé présent (`daemonPret`), on n'ordonnance rien
 * (garde les tests hors-réseau ; la réconciliation au boot pousse de toute façon les
 * changements locaux plus récents que le daemon).
 */
function programmerMiroir(cle: string, valeur: string): void {
  if (!daemonPret()) return;
  enAttenteMiroir.set(cle, valeur);
  const existant = minuteursMiroir.get(cle);
  if (existant !== undefined) clearTimeout(existant);
  minuteursMiroir.set(
    cle,
    setTimeout(() => void viderMiroir(cle), DEBOUNCE_MIROIR_MS),
  );
}

/** Envoie au daemon la dernière valeur en attente pour une clé ; met à jour la meta. */
async function viderMiroir(cle: string): Promise<void> {
  minuteursMiroir.delete(cle);
  const valeur = enAttenteMiroir.get(cle);
  enAttenteMiroir.delete(cle);
  if (valeur === undefined || !daemonPret()) return;
  // On envoie la CHAÎNE localStorage telle quelle : kvPut la re-sérialise (JSON string),
  // ce qui la restitue octet pour octet au snapshot → réécriture localStorage fidèle.
  const majA = await kvPut(NS_PERSIST, cle, valeur);
  if (majA !== null) {
    const meta = lireMeta();
    // Une réponse ancienne ne doit pas acquitter une édition locale plus récente.
    // Elle reste prioritaire jusqu'à l'acquittement de sa propre écriture.
    let toujoursActuelle = false;
    try { toujoursActuelle = localStorage.getItem(cle) === valeur; } catch { /* stockage indisponible */ }
    meta[cle] = toujoursActuelle ? majA : Math.max(meta[cle] ?? 0, majA + 1);
    ecrireMeta(meta);
  }
}

/** Chaîne non vide (garde de type réutilisée par les validateurs). */
function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

// ─────────────────────────── ChartState (symbole / source / TF / indicateurs) ───────────────────────────

/** Construit le ChartState courant depuis les stores. */
function currentChartState(): ChartState {
  const { exchange, symbol, timeframe } = marketStore.getState();
  return {
    symbol,
    exchange,
    timeframe,
    chartType: "candle_solid",
    indicators: indicatorsStore.getState().indicators,
  };
}

export function saveChartState(): void {
  writeJson(CHART_KEY, currentChartState());
}

/** Écrit les jeux d'indicateurs nommés (clé propre : ils survivent à un reset du chart). */
export function saveIndicatorSets(): void {
  writeJson(INDICATOR_SETS_KEY, indicatorSetsStore.getState().jeux);
}

/** Restaure les jeux nommés, en filtrant tout ce qui n'a pas la forme attendue. */
function hydrateJeuxIndicateurs(): void {
  indicatorSetsStore.getState().setAll(migrerJeuxPersistes(readJson<unknown>(INDICATOR_SETS_KEY)));
}

// ─────────────────────────── WindowManager (géométrie des fenêtres flottantes) ───────────────────────────

/** Construit l'état persistable du gestionnaire de fenêtres. */
function currentWindowManagerState(): Record<string, EtatFenetre> {
  return windowManagerStore.getState().windows;
}

export function saveWindowManagerState(): void {
  writeJson(WINDOW_MANAGER_KEY, currentWindowManagerState());
}

/** Validation légère d'une fenêtre persistée (repli sur des valeurs sûres si un champ
 * est corrompu/manquant — même esprit que `migratePersistedIndicators`). */
function validateEtatFenetre(id: string, raw: unknown): EtatFenetre | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Partial<EtatFenetre>;
  if (
    typeof r.x !== "number" ||
    typeof r.y !== "number" ||
    typeof r.width !== "number" ||
    typeof r.height !== "number" ||
    typeof r.z !== "number"
  ) {
    return null;
  }
  return {
    id,
    // Sémantique unique (revue v2, H15) : l'état ouvert/minimisé est restauré — le plan
    // de travail survit au reload.
    open: r.open === true,
    x: r.x,
    y: r.y,
    width: r.width,
    height: r.height,
    z: r.z,
    minimized: r.minimized === true,
    groupColor: typeof r.groupColor === "string" ? r.groupColor : null,
    // Jamais persisté (état éphémère de drag) : toujours null à la restauration, même
    // si un ancien enregistrement en contenait un d'une session précédente.
    preSnapGeometry: null,
  };
}

/** Restaure la géométrie des fenêtres depuis localStorage (position/taille/groupe —
 * l'état ouvert/minimisé est restauré — le plan de travail survit au reload, revue v2). */
function hydrateWindowManager(): void {
  const persisted = readJson<Record<string, unknown>>(WINDOW_MANAGER_KEY);
  if (!persisted) return;
  const windows: Record<string, EtatFenetre> = {};
  for (const entry of WINDOW_REGISTRY) {
    const validated = validateEtatFenetre(entry.id, persisted[entry.id]);
    if (validated) windows[entry.id] = validated;
  }
  windowManagerStore.getState().setAll(windows);
}

// ─────────────────────────── Watchlist (groupes + sources) ───────────────────────────

/** Forme persistée de la watchlist (nouveau format à groupes ; l'ancien = liste plate). */
interface PersistedWatchlist {
  groups: WatchlistGroup[];
  activeGroupId: string;
  sources: Record<string, WatchlistSource>;
}

export function saveWatchlist(): void {
  const { groups, activeGroupId, sources } = watchlistStore.getState();
  const payload: PersistedWatchlist = { groups, activeGroupId, sources };
  writeJson(WATCH_KEY, payload);
}

export function saveSyntheticRecents(): void {
  writeJson(SYNTHETIC_RECENTS_KEY, syntheticsStore.getState().recents);
}

/** Source de watchlist valide (sous-ensemble des exchanges câblés). */
function isWatchlistSource(v: unknown): v is WatchlistSource {
  return typeof v === "string" && (RESTORABLE_EXCHANGES as string[]).includes(v);
}

/** Symboles restaurés : un alias pointé d'avant le correctif (USDT.D) devient sa série, sans doublon. */
function symbolesRestaures(liste: unknown[]): string[] {
  return [...new Set(liste.filter(isNonEmptyString).map(symboleWatchlist))];
}

/**
 * Valide un objet watchlist persisté (nouveau format). Filtre les groupes/symboles
 * invalides, garantit au moins un groupe, corrige l'onglet actif et élague les sources
 * orphelines. Renvoie l'état à injecter (avec `symbols` = miroir du groupe actif), ou
 * null si rien d'exploitable.
 */
function validateWatchlist(raw: Record<string, unknown>): PersistedWatchlist & { symbols: string[] } | null {
  if (!Array.isArray(raw.groups)) return null;
  const groups: WatchlistGroup[] = [];
  const usedIds = new Set<string>();
  for (const g of raw.groups) {
    if (!g || typeof g !== "object") continue;
    const o = g as { id?: unknown; name?: unknown; symbols?: unknown };
    if (!isNonEmptyString(o.id) || !isNonEmptyString(o.name) || !Array.isArray(o.symbols)) continue;
    if (usedIds.has(o.id)) continue; // ids dupliqués : on garde le premier
    usedIds.add(o.id);
    // Avant les sources : celle d'un alias migré (clé USDT.D) devient orpheline et tombe.
    const symbols = symbolesRestaures(o.symbols);
    groups.push({ id: o.id, name: o.name, symbols });
  }
  if (groups.length === 0) return null;

  const activeGroupId =
    isNonEmptyString(raw.activeGroupId) && usedIds.has(raw.activeGroupId)
      ? raw.activeGroupId
      : (groups[0]?.id ?? PRINCIPAL_GROUP_ID);

  // Sources : seules les entrées valides ET présentes dans un groupe sont conservées.
  const allSymbols = new Set(groups.flatMap((g) => g.symbols));
  const sources: Record<string, WatchlistSource> = {};
  if (raw.sources && typeof raw.sources === "object") {
    for (const [sym, src] of Object.entries(raw.sources as Record<string, unknown>)) {
      if (allSymbols.has(sym) && isWatchlistSource(src)) sources[sym] = src;
    }
  }

  const symbols = groups.find((g) => g.id === activeGroupId)?.symbols ?? [];
  return { groups, activeGroupId, sources, symbols };
}

/** Restaure la watchlist : nouveau format (groupes) OU ancien (liste plate = migration douce). */
function hydrateWatchlist(): void {
  const raw = readJson<unknown>(WATCH_KEY);
  if (Array.isArray(raw)) {
    // Ancien format : liste plate de symboles -> repli sur un unique groupe « Principal ».
    const symbols = symbolesRestaures(raw);
    watchlistStore.getState().setAll(symbols.length > 0 ? symbols : [...DEFAULT_WATCHLIST]);
    return;
  }
  if (raw && typeof raw === "object") {
    const restored = validateWatchlist(raw as Record<string, unknown>);
    if (restored) {
      // setState direct : le store n'expose pas de restauration multi-groupes (watchlist.ts
      // hors périmètre) ; on injecte un état COHÉRENT (symbols = miroir du groupe actif).
      watchlistStore.setState({
        groups: restored.groups,
        activeGroupId: restored.activeGroupId,
        sources: restored.sources,
        symbols: restored.symbols,
      });
    }
  }
}

function hydrateSyntheticRecents(): void {
  const raw = readJson<unknown>(SYNTHETIC_RECENTS_KEY);
  if (Array.isArray(raw)) syntheticsStore.getState().setRecents(raw.filter(isNonEmptyString));
}

// ─────────────────────────── État de session (jusqu'ici volatil) ───────────────────────────

/** Forme persistée de l'état de session (toggles + comparaison + overlays + sections + échelle). */
interface PersistedSession {
  /** Symboles comparés (ordre = ordre d'ajout ; les couleurs sont ré-attribuées à l'identique). */
  compare: string[];
  orderflow: boolean;
  /** Symbole de référence des indicateurs croisés (refSymbolStore). */
  refSymbol: string;
  volumeProfile: boolean;
  revenue: boolean;
  /** Bascule heatmap liquidations exécutées (chart/liquidationMarkers). */
  liqHeatmap: boolean;
  /** Mode de coloration des cellules de la heatmap (intensité / dominance long-short). */
  liqHeatmapMode: LiqHeatMode;
  /** Granularité des buckets de prix de la heatmap (½× / 1× / 2× — facteur de tailleBucket). */
  liqGranularite: Granularite;
  /** Bascule des bulles de clusters de liquidations sur le graphe (rayon ∝ √notionnel). */
  liqBulles: boolean;
  liqDensite: LiqMarksState["densite"];
  /** Bascule niveaux de liquidation estimés (chart/liquidationEstimates). */
  liqEstimates: boolean;
  /** Leviers cochés du modèle de niveaux estimés (sous-ensemble NON VIDE de LEVIERS). */
  liqLeviers: number[];
  /** Bascule niveaux de liquidation RÉELS Hyperliquid + heatmap d'instantanés (LIQHL). */
  liqHl: boolean;
  /** Bascule de l'overlay des bandes VaR sur le chart maître (chart/distLignes). */
  distOverlay: boolean;
  /** Bascule des niveaux clés périodiques sur le chart maître (chart/niveauxOverlays). */
  niveauxCles: boolean;
  /** Familles affichées des niveaux clés (sous-ensemble NON VIDE de J, S, M, T). */
  niveauxClesFamilles: FamilleNiveauxCles[];
  /** Bascule des niveaux d'options Deribit sur le chart maître (chart/niveauxOverlays). */
  niveauxOptions: boolean;
  /** Bascule des bandes implicites DVOL sur le chart maître (chart/niveauxOverlays). */
  bandesImplicites: boolean;
  /** Bascule des bandes RV (HAR-RV, tout actif) sur le chart maître (chart/niveauxOverlays). */
  bandesRv: boolean;
  /** Bascule de la ligne « Coût Strategy » sur le chart maître (chart/niveauxOverlays). */
  prixRevientTresoreries: boolean;
  macroOverlays: MacroOverlayId[];
  /** Dénominateur choisi pour le bouton de ratio scindé du bandeau (÷ETH, ÷Or, en CHF…). */
  denominateur: DenominateurId;
  /** État replié des sections de la sidebar (clé = titre ; carte creuse). */
  sections: Record<string, boolean>;
  priceScale: PriceScaleType;
}

/** Construit l'instantané de session courant depuis les stores. */
function currentSession(): PersistedSession {
  return {
    compare: compareStore.getState().symbols.map((c) => c.symbol),
    orderflow: orderflowStore.getState().enabled,
    refSymbol: refSymbolStore.getState().refSymbol,
    volumeProfile: volumeProfileStore.getState().enabled,
    revenue: revenueStore.getState().enabled,
    liqHeatmap: liqMarksStore.getState().actif,
    liqHeatmapMode: liqMarksStore.getState().mode,
    liqGranularite: liqMarksStore.getState().granularite,
    liqBulles: liqMarksStore.getState().bulles,
    liqDensite: liqMarksStore.getState().densite,
    liqEstimates: liqEstStore.getState().actif,
    liqLeviers: liqEstStore.getState().leviers,
    liqHl: hlLiqStore.getState().actif,
    distOverlay: distOverlayStore.getState().actif,
    niveauxCles: niveauxOverlaysStore.getState().niveauxCles,
    niveauxClesFamilles: niveauxOverlaysStore.getState().familles,
    niveauxOptions: niveauxOverlaysStore.getState().niveauxOptions,
    bandesImplicites: niveauxOverlaysStore.getState().bandesImplicites,
    bandesRv: niveauxOverlaysStore.getState().bandesRv,
    prixRevientTresoreries: niveauxOverlaysStore.getState().prixRevient,
    macroOverlays: macroOverlayStore.getState().enabled,
    denominateur: denominateurStore.getState().denominateur,
    sections: uiSectionsStore.getState().open,
    priceScale: priceScaleStore.getState().type,
  };
}

export function saveSessionUi(): void {
  writeJson(SESSION_KEY, currentSession());
}

/** Restaure l'état de session (validation champ par champ, valeurs inconnues ignorées). */
function hydrateSession(): void {
  const p = readJson<Partial<PersistedSession>>(SESSION_KEY);
  if (!p) return;

  // Comparaison : on repart à vide puis on ré-ajoute (les couleurs stables sont
  // reconstituées dans l'ordre par le store — cf. firstFreeColor).
  if (Array.isArray(p.compare)) {
    compareStore.getState().clear();
    for (const sym of p.compare) {
      if (isNonEmptyString(sym)) compareStore.getState().add(sym);
    }
  }

  if (typeof p.orderflow === "boolean") orderflowStore.getState().setEnabled(p.orderflow);
  // refSymbol : passe par le setter → normalisation (une valeur éditée à la main en
  // minuscules est remise en MAJUSCULES, une chaîne vide est ignorée).
  if (isNonEmptyString(p.refSymbol)) refSymbolStore.getState().setRefSymbol(p.refSymbol);
  if (typeof p.volumeProfile === "boolean") volumeProfileStore.getState().setEnabled(p.volumeProfile);
  if (typeof p.revenue === "boolean") revenueStore.getState().setEnabled(p.revenue);
  // Liquidations : `setActif` fait passer la bascule via son subscribe → le singleton
  // (re)démarre l'abonnement WS / le fetch OI si `true` est restauré (cf. demarrer*).
  if (typeof p.liqHeatmap === "boolean") liqMarksStore.getState().setActif(p.liqHeatmap);
  // Mode de coloration : union de chaînes — la garde d'égalité filtre toute valeur inconnue.
  if (p.liqHeatmapMode === "intensite" || p.liqHeatmapMode === "dominance") {
    liqMarksStore.getState().setMode(p.liqHeatmapMode);
  }
  // Granularité : union 0.5|1|2 — la garde d'égalité filtre toute valeur inconnue.
  if (p.liqGranularite === 0.5 || p.liqGranularite === 1 || p.liqGranularite === 2) {
    liqMarksStore.getState().setGranularite(p.liqGranularite);
  }
  // Bulles de clusters : valeur non booléenne → ignorée (reste le défaut true).
  if (typeof p.liqBulles === "boolean") liqMarksStore.getState().setBulles(p.liqBulles);
  if (p.liqDensite === "pics" || p.liqDensite === "detail") liqMarksStore.getState().setDensite(p.liqDensite);
  if (typeof p.liqEstimates === "boolean") liqEstStore.getState().setActif(p.liqEstimates);
  // Leviers estimés : garder les nombres ∈ LEVIERS ; non vide (le setter réordonne
  // canoniquement et ignore une liste vide/invalide — garde : au moins un levier reste).
  if (Array.isArray(p.liqLeviers)) {
    const valides = p.liqLeviers.filter(
      (L): L is number => typeof L === "number" && (LEVIERS as readonly number[]).includes(L),
    );
    if (valides.length > 0) liqEstStore.getState().setLeviers(valides);
  }
  // LIQHL : même régime que LIQEST — `setActif` est relayé au singleton (fetch daemon).
  if (typeof p.liqHl === "boolean") hlLiqStore.getState().setActif(p.liqHl);
  if (typeof p.distOverlay === "boolean") distOverlayStore.getState().setActif(p.distOverlay);
  if (typeof p.niveauxCles === "boolean") niveauxOverlaysStore.getState().setActif("niveauxCles", p.niveauxCles);
  // Familles : le setter filtre les inconnues, réordonne et ignore une liste vide.
  if (Array.isArray(p.niveauxClesFamilles)) niveauxOverlaysStore.getState().setFamilles(p.niveauxClesFamilles);
  if (typeof p.niveauxOptions === "boolean") niveauxOverlaysStore.getState().setActif("niveauxOptions", p.niveauxOptions);
  if (typeof p.bandesImplicites === "boolean") niveauxOverlaysStore.getState().setActif("bandesImplicites", p.bandesImplicites);
  if (typeof p.bandesRv === "boolean") niveauxOverlaysStore.getState().setActif("bandesRv", p.bandesRv);
  if (typeof p.prixRevientTresoreries === "boolean") niveauxOverlaysStore.getState().setActif("prixRevient", p.prixRevientTresoreries);

  if (Array.isArray(p.macroOverlays)) {
    // setEnabled filtre lui-même les ids inconnus (unique()) — on borne malgré tout ici.
    const ids = p.macroOverlays.filter(
      (id): id is MacroOverlayId => (MACRO_OVERLAYS as readonly string[]).includes(id as string)
    );
    macroOverlayStore.getState().setEnabled(ids);
  }

  // Dénominateur du bouton de ratio : union fermée — toute valeur inconnue laisse le défaut.
  if (
    typeof p.denominateur === "string" &&
    (DENOMINATEURS as readonly string[]).includes(p.denominateur)
  ) {
    denominateurStore.getState().setDenominateur(p.denominateur as DenominateurId);
  }

  if (p.sections && typeof p.sections === "object" && !Array.isArray(p.sections)) {
    const clean: Record<string, boolean> = {};
    for (const [id, open] of Object.entries(p.sections)) {
      if (typeof open === "boolean") clean[id] = open;
    }
    uiSectionsStore.getState().setAll(clean);
  }

  if (typeof p.priceScale === "string" && (PRICE_SCALES as string[]).includes(p.priceScale)) {
    priceScaleStore.getState().setType(p.priceScale as PriceScaleType);
  }
}

// ─────────────────────────── Hydratation + activation ───────────────────────────

/**
 * Restaure le ChartState (marché + indicateurs) depuis localStorage.
 *
 * Si aucun ChartState n'est persisté (première visite), on amorce le Volume @axiom
 * (pane séparé) par défaut : il remplace l'ancien VOL natif et fait de @axiom/indicators
 * la source unique (cf. BUILD-CONTRACT). Applique via les SETTERS des stores → utilisable
 * aussi bien au boot (avant rendu) qu'À CHAUD lors de la réconciliation daemon.
 */
function hydrateChart(): void {
  const lu = readJson<Partial<ChartState>>(CHART_KEY);
  // Série désignée par un alias pointé d'avant le correctif ({twelvedata, USDT.D}) ou posée sur une
  // source réelle ({kraken, TOTAL}) : résolue en {synthetic, série}, comme dans sanitizeSlotConfig,
  // AVANT la validation de l'unité, qui se fait ainsi contre la série (1m → 1h pour STABLE.D).
  // setMarket résoudrait le couple Twelve Data, mais garderait l'unité persistée.
  const serie = typeof lu?.symbol === "string" ? resoudreSerieAutonome(lu.symbol) : null;
  const persisted = lu && serie ? { ...lu, ...serie } : lu;

  if (persisted) {
    // Un état `synthetic` exige un symbole encodé parsable ou un TOTAL* autonome ;
    // sinon (état corrompu), on ignore le couple exchange+symbol persisté
    // (chart bloqué à chaque reload autrement : adapter synthétique × ticker normal).
    const syntheticIncoherent =
      persisted.exchange === "synthetic" &&
      (typeof persisted.symbol !== "string" ||
        (!estSymboleCapitalisation(persisted.symbol) && parseSyntheticSymbol(persisted.symbol) === null));
    const courant = marketStore.getState();
    const symbolePersisté = persisted.symbol;
    const symboleRestaurable = !syntheticIncoherent && typeof symbolePersisté === "string" && symbolePersisté.length > 0;
    const symbol = symboleRestaurable ? symbolePersisté : courant.symbol;
    const exchange = !syntheticIncoherent && typeof persisted.exchange === "string" && RESTORABLE_EXCHANGES.includes(persisted.exchange)
      ? persisted.exchange : symboleRestaurable ? exchangeForSymbol(courant, symbol) : courant.exchange;
    // TF validé contre la capacité RÉELLE de la source restaurée (même garde que les
    // slots secondaires, cf. sanitizeSlotConfig) : un TF étranger (« 5x », ou retiré
    // d'une version future) ferait partir le backfill avec un interval invalide →
    // graphe maître en erreur à chaque boot. Hors référentiel → on garde le TF courant.
    const supportes = supportedTimeframesFor(exchange, symbol);
    // Ratio dont l'unité connue est retirée (÷SPY 4h) : la suivante proposée, pas la minute.
    const connue = typeof persisted.timeframe === "string" && (SUPPORTED_TIMEFRAMES.binance as readonly string[] | undefined)?.includes(persisted.timeframe);
    const timeframe = typeof persisted.timeframe === "string" && (supportes as readonly string[]).includes(persisted.timeframe)
      ? persisted.timeframe as Timeframe
      : exchange === "synthetic" && connue
        ? timeframeProche(supportes, persisted.timeframe as Timeframe) ?? courant.timeframe
        : courant.timeframe;
    // Une identité restaurée porte déjà sa source : ne pas la réinterpréter via setSymbol.
    courant.setMarket({ exchange, symbol, timeframe });
    // Migration/validation des indicateurs (filtre les defId disparus, backfille les params,
    // attribue des instanceId stables) — fonction PURE exportée par store/indicators.
    indicatorsStore.getState().setAll(migratePersistedIndicators(persisted.indicators));
  } else {
    indicatorsStore
      .getState()
      .setAll([{ defId: "volume", params: defaultParams("volume") }]);
  }
}

/**
 * Restaure les stores depuis localStorage. À appeler AVANT le premier rendu.
 */
export function hydrateStores(): void {
  hydrateChart();
  // Sans cet appel, les jeux d'indicateurs nommés ne survivaient PAS au rechargement :
  // l'hydrateur existait, la clé était gérée, l'écriture câblée — seul le boot manquait.
  // Pire, le premier ré-enregistrement écrasait alors les jeux de la session précédente
  // (l'abonnement persiste la liste COURANTE, repartie de zéro). Revue adversariale BCD.
  hydrateJeuxIndicateurs();
  hydrateWindowManager();
  hydrateWatchlist();
  hydrateSyntheticRecents();
  hydrateSession();
}

/**
 * Active la sauvegarde automatique. À appeler APRÈS `hydrateStores()`.
 *  - marketStore : sauvegarde uniquement si symbole/source/timeframe changent (pas sur tick) ;
 *  - autres stores : sauvegarde à tout changement (tous BASSE fréquence).
 */
export function enablePersistence(): void {
  marketStore.subscribe((state, prev) => {
    if (
      state.exchange !== prev.exchange ||
      state.symbol !== prev.symbol ||
      state.timeframe !== prev.timeframe
    ) {
      saveChartState();
    }
  });
  indicatorsStore.subscribe(() => saveChartState());
  indicatorSetsStore.subscribe(() => saveIndicatorSets());
  windowManagerStore.subscribe(() => saveWindowManagerState());
  watchlistStore.subscribe(() => saveWatchlist());
  syntheticsStore.subscribe(() => saveSyntheticRecents());

  // État de session : un seul enregistreur partagé, abonné à chaque store concerné.
  compareStore.subscribe(saveSessionUi);
  orderflowStore.subscribe(saveSessionUi);
  refSymbolStore.subscribe(saveSessionUi);
  volumeProfileStore.subscribe(saveSessionUi);
  revenueStore.subscribe(saveSessionUi);
  liqMarksStore.subscribe(saveSessionUi);
  liqEstStore.subscribe(saveSessionUi);
  hlLiqStore.subscribe(saveSessionUi);
  distOverlayStore.subscribe(saveSessionUi);
  niveauxOverlaysStore.subscribe(saveSessionUi);
  macroOverlayStore.subscribe(saveSessionUi);
  denominateurStore.subscribe(saveSessionUi);
  uiSectionsStore.subscribe(saveSessionUi);
  priceScaleStore.subscribe(saveSessionUi);

  // Persistance durable : réconciliation asynchrone avec le daemon (best-effort, silencieux
  // s'il est absent). Déclenchée APRÈS l'hydratation locale déjà faite (hydrateStores).
  void reconcilierDepuisDaemon();
  void initialiserMiroirPersonnel();
}

// ─────────────────────────── Réconciliation daemon (Phase 2.E2) ───────────────────────────

/** Hydrateur par clé gérée : réapplique À CHAUD (via setters) la valeur adoptée. */
const HYDRATE_PAR_CLE: Record<string, () => void> = {
  [INDICATOR_SETS_KEY]: hydrateJeuxIndicateurs,
  [CHART_KEY]: hydrateChart,
  [WATCH_KEY]: hydrateWatchlist,
  [SESSION_KEY]: hydrateSession,
  [WINDOW_MANAGER_KEY]: hydrateWindowManager,
};

/** Décision de réconciliation pour une clé (adopter le daemon, ou lui pousser le local). */
export type DecisionReconcile =
  | { cle: string; action: "adopter"; valeur: string; majA: number }
  | { cle: string; action: "pousser"; valeur: string }
  | { cle: string; action: "supprimer" };

/**
 * Décide, pour chaque clé gérée, quoi faire au boot en comparant le snapshot du daemon,
 * la présence/valeur LOCALE et la table d'horodatages `meta`. Last-write-wins :
 *  - local absent OU daemon strictement plus récent  → ADOPTER (le daemon fait foi) ;
 *  - daemon absent OU local strictement plus récent   → POUSSER (le local fait foi) ;
 *  - à égalité d'horodatage                           → rien.
 * Une clé locale présente mais SANS meta (utilisateur d'avant cette feature) est traitée
 * comme « très récente » (on préfère ne pas écraser la vue courante → on la pousse).
 * Fonction PURE (testée) : ne touche ni localStorage ni le réseau.
 */
export function decisionsReconcile(
  clesGerees: readonly string[],
  snapshot: SnapshotKv,
  localGet: (cle: string) => string | null,
  meta: Record<string, number>,
): DecisionReconcile[] {
  const decisions: DecisionReconcile[] = [];
  for (const cle of clesGerees) {
    const d = snapshot[cle];
    const localVal = localGet(cle);
    const localAbsent = localVal === null;

    if (d && typeof d.valeur === "string") {
      if (localAbsent) {
        if ((meta[cle] ?? 0) > d.majA) {
          decisions.push({ cle, action: "supprimer" });
          continue;
        }
        decisions.push({ cle, action: "adopter", valeur: d.valeur, majA: d.majA });
        continue;
      }
      const ref = meta[cle] ?? Number.POSITIVE_INFINITY; // présent mais non horodaté → très récent
      if (d.majA > ref) {
        decisions.push({ cle, action: "adopter", valeur: d.valeur, majA: d.majA });
      } else if (ref > d.majA) {
        decisions.push({ cle, action: "pousser", valeur: localVal });
      }
      // ref === d.majA : déjà en phase, rien à faire.
    } else if (!d && !localAbsent) {
      // Le daemon ignore cette clé mais on l'a en local → on l'y sème (durabilité).
      decisions.push({ cle, action: "pousser", valeur: localVal });
    }
  }
  return decisions;
}

/**
 * Réconcilie l'état persisté avec le daemon (si détecté). Adopte les valeurs plus
 * récentes côté daemon (réappliquées à chaud) et pousse les valeurs locales plus
 * récentes. Best-effort et TOTALEMENT silencieux si le daemon est absent (aucune
 * régression : le front a déjà été hydraté depuis localStorage).
 */
async function reconcilierDepuisDaemon(): Promise<void> {
  try {
    if (!(await detectDaemon("kv"))) return;
    const snapshot = await kvSnapshot(NS_PERSIST);
    if (!snapshot) return;

    const meta = lireMeta();
    const decisions = decisionsReconcile(
      MANAGED_KEYS,
      snapshot,
      (cle) => localStorage.getItem(cle),
      meta,
    );

    const aReappliquer = new Set<string>();
    for (const d of decisions) {
      if (d.action === "adopter") {
        setItemSafe(d.cle, d.valeur);
        meta[d.cle] = d.majA;
        aReappliquer.add(d.cle);
      } else if (d.action === "supprimer") {
        await kvDelete(NS_PERSIST, d.cle);
      } else {
        const majA = await kvPut(NS_PERSIST, d.cle, d.valeur);
        if (majA !== null) meta[d.cle] = majA;
      }
    }
    ecrireMeta(meta);

    // Réapplication À CHAUD des clés adoptées : réutilise les hydrateurs (setters des
    // stores → Chart/Toolbar/sidebar se reconfigurent en direct, sans reload).
    for (const cle of aReappliquer) HYDRATE_PAR_CLE[cle]?.();
  } catch {
    /* réconciliation best-effort : jamais bloquante */
  }
}

// ─────────────────────────── Sauvegarde complète (export / import JSON) ───────────────────────────

/** Onze credentials fournisseurs ; FRED conserve aussi un ancien emplacement encore lu. */
const CLES_CREDENTIALS_LOCALES: ReadonlySet<string> = new Set([
  "axiom:coinalyze:key",
  "axiom:twelvedata:key",
  "axiom:ccdata:key",
  "axiom:finnhub:key",
  "axiom:sosovalue:key",
  "axiom:bgeometrics:key",
  "axiom:etherscan:key",
  "axiom:fred:key",
  "axiom.fred.apiKey",
  "axiom.coingecko.demoApiKey",
  "axiom.defillama.proApiKey",
  // Littéral volontaire (= CLE_STOCKAGE_CRYPTOQUANT) : importer store/cryptoquant tirerait
  // ce store dans le chemin d'entrée, alors que seuls des modules paresseux le lisent
  // (Réglages, sections DES et CHAIN, client CryptoQuant).
  "axiom:cryptoquant:key",
]);

function estCredentialLocal(cle: string): boolean {
  return CLES_CREDENTIALS_LOCALES.has(cle);
}

/**
 * États d'un fournisseur propres à CE poste, traités comme les credentials : refus d'abonnement
 * BGeometrics mémorisé (lié à la clé du poste), et compteur de crédits CryptoQuant
 * (`axiom:cryptoquant:credits:v1`, spec 2026-09-16 §13) — il mesure la consommation de CE
 * navigateur, qui sert de plafond de sécurité : l'exporter ou l'importer ferait mentir le
 * plafond du poste receveur, dans un sens comme dans l'autre. Littéral volontaire : le client
 * CryptoQuant reste dans son chunk chargé à la demande.
 */
const ETATS_LOCAUX_NON_EXPORTES: ReadonlySet<string> = new Set([
  CLE_REFUS_ABONNEMENT,
  CLE_GENERATION_ABONNEMENT,
  "axiom:cryptoquant:credits:v1",
]);

/**
 * Archives CryptoQuant par série (`axiom:onchain:cq:<serie>:v1`, spec 2026-09-16 §4.4) :
 * données obtenues sous licence PERSONNELLE, jamais exportées ; un import ne doit ni les
 * remplacer ni les purger (une sauvegarde ancienne raccourcirait l'archive). Littéral
 * volontaire : le client CryptoQuant reste dans son chunk chargé à la demande.
 */
const PREFIXE_ARCHIVE_CRYPTOQUANT = "axiom:onchain:cq:";

/**
 * Instantanés quotidiens d'options d'OMON (chantier du 7 novembre 2026) : archive de la surface à
 * maturité constante (`axiom:surfaceOptions:<devise>:v1`) et OI par strike J-0…J-7
 * (`axiom:oiStrikes:<devise>:<jour>`). Données Deribit dérivées (usage personnel), doublées dans
 * le KV du daemon (namespaces `surface-options` et `oi-strikes`) : jamais exportées, ni remplacées
 * ni purgées par un import (une sauvegarde ancienne raccourcirait l'historique). Littéraux
 * volontaires : data/surfaceConstante et data/deltaOiStrikes restent dans le chunk d'OMON.
 */
const PREFIXES_INSTANTANES_OPTIONS = ["axiom:surfaceOptions:", "axiom:oiStrikes:"] as const;

/** Clé jamais exportée ni importée, et préservée localement lors d'un import. */
function resteSurLePoste(cle: string): boolean {
  return (
    estCredentialLocal(cle) ||
    ETATS_LOCAUX_NON_EXPORTES.has(cle) ||
    cle.startsWith(PREFIXE_ARCHIVE_CRYPTOQUANT) ||
    PREFIXES_INSTANTANES_OPTIONS.some((prefixe) => cle.startsWith(prefixe))
  );
}

/** Recense les clés `axiom:*` présentes dans localStorage. */
function axiomKeys(): string[] {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k !== null && k.startsWith(AXIOM_PREFIX)) keys.push(k);
  }
  return keys;
}

/**
 * Exporte l'état `axiom:*` de localStorage en un fichier JSON horodaté (téléchargement
 * navigateur) : chart, watchlist, session, workspaces, thème, alertes et dessins.
 * Tous les emplacements de credentials fournisseurs sont exclus, y compris ceux qui
 * utilisent historiquement le préfixe `axiom:`. Ils restent locaux et doivent être
 * ressaisis sur un autre poste. La mémoire BGeometrics du refus d'abonnement, liée à la clé
 * du poste, est exclue de la même façon, ainsi que les archives CryptoQuant
 * (`axiom:onchain:cq:*`, licence personnelle) : leur durabilité vient du KV daemon. Le compteur
 * de crédits CryptoQuant est exclu aussi : il ne mesure que CE navigateur (spec §13).
 */
export function exporterSauvegarde(): void {
  const dump: Record<string, string> = {};
  for (const k of axiomKeys().filter((cle) => !resteSurLePoste(cle))) {
    const v = localStorage.getItem(k);
    if (v !== null) dump[k] = v;
  }
  const blob = new Blob([JSON.stringify(dump, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  // Horodatage AAAA-MM-JJ-HH-mm (sans « : » ni « T », valides en nom de fichier).
  const date = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const a = document.createElement("a");
  a.href = url;
  a.download = `axiom-sauvegarde-${date}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Importe une sauvegarde JSON : valide la forme (objet clé→string, uniquement `axiom:*`),
 * ignore les credentials d'anciens fichiers et préserve toujours leurs valeurs locales.
 * Écrit les nouvelles valeurs avant de retirer les autres clés absentes, avec rollback en
 * cas de quota. Renvoie true si le
 * remplacement a eu lieu (l'appelant recharge alors la page pour ré-hydrater proprement),
 * false si le contenu est invalide ou le stockage refuse le remplacement. Fonction pure des
 * effets d'UI : la confirmation utilisateur est gérée par l'appelant.
 */
export function importerSauvegarde(json: string): boolean {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return false;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;

  const valides: [string, string][] = [];
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (k.startsWith(AXIOM_PREFIX) && !resteSurLePoste(k) && typeof v === "string") valides.push([k, v]);
  }
  if (valides.length === 0) return false;

  try {
    const valeurs = new Map(valides);
    // L'import est une nouvelle décision locale, pas une édition datée du fichier.
    const maintenant = Date.now();
    valeurs.set(META_KEY, JSON.stringify(Object.fromEntries(CLES_SNAPSHOT.map((cle) => [cle, maintenant]))));
    return remplacerClesLocales(valeurs, axiomKeys().filter((cle) => !resteSurLePoste(cle)));
  } catch {
    return false;
  }
}
