/**
 * Outils de dessin — pont impératif entre la barre d'outils (React) et les instances
 * KLineChart (hors render-loop, comme le reste du Chart).
 *
 * MULTI-CHART (Phase 4) : plusieurs graphes coexistent (grille 1/2h/2v/2×2). Le
 * singleton `activeChart` d'origine devient un REGISTRE `chart → état de dessin`
 * (overlays vivants + méta actif/symbole propres à CHAQUE instance). Les outils
 * (tracer, supprimer, effacer, export PNG) s'appliquent au chart FOCUS ; un clic dans
 * un slot le met au focus (`setFocusChart`). Chaque instance persiste ses propres
 * dessins sous « slot:exchange:symbole » — les slots ne se marchent pas dessus, même
 * sur un actif identique.
 *
 * KLineChart fournit nativement la plupart des overlays requis (vérifié sur la
 * v9.8.12 via `getSupportedOverlays` / `index.d.ts` + docs context7 v9) :
 *  - 'segment'                -> droite de tendance (2 points) ;
 *  - 'horizontalStraightLine' -> ligne horizontale (1 point).
 * Le rectangle, en revanche, n'existe QUE comme FIGURE (primitive de dessin), pas
 * comme template d'overlay : `createOverlay({name:"rect"})` renvoie null en
 * silence. Comme fibCustom/fibTrend/VPFR, « rect » est donc un `registerOverlay`
 * CUSTOM (cf. `registerRectOverlay` ci-dessous) — le nom est conservé pour ne pas
 * changer TOOL_OVERLAY ni la persistance des dessins existants.
 *
 * Cycle de vie : chaque ChartInstance (re)crée son instance à chaque changement
 * symbole/TF et appelle `bindChart` / `unbindChart`. La barre d'outils lit l'outil
 * courant via le `drawingStore` (Zustand vanilla) pour la surbrillance et déclenche
 * `createOverlay` sur l'instance FOCUS.
 */
import { createStore } from "zustand/vanilla";
import { miroiterTravailPersonnel } from "../data/daemon";
import { registerOverlay, TooltipShowRule } from "klinecharts";
import type { Chart as KLineChartInstance, OverlayEvent } from "klinecharts";
// Effet de bord : enregistre les overlays Fibonacci custom (fibCustom / fibTrend).
import { FIB_RETRACEMENT, FIB_TREND } from "./fibonacci";
// Effet de bord : enregistre l'overlay VPFR (volumeRange).
import { VPFR_NAME } from "./volumeRangeOverlay";
// Effet de bord : enregistre l'overlay « position » (entrée/stop/cible + R:R).
import { POSITION_NAME, redrawPositionOverlays } from "./position";
import { risqueStore } from "../store/risque";
// Store des indicateurs : le picker d'ancrage AVWAP y ajoute une instance.
import { indicatorsStore } from "../store/indicators";
import { lireTokenCanvas, rgbaTokenCanvas } from "../lib/canvasTokens";

/** Identifiants d'outils exposés par la barre (cursor = aucun overlay). */
export type DrawingToolId =
  | "cursor"
  | "measure"
  | "trendLine"
  | "ray"
  | "extended"
  | "horizontalLine"
  | "horizontalRay"
  | "verticalLine"
  | "priceLine"
  | "parallelChannel"
  | "priceChannel"
  | "rect"
  | "fib"
  | "fibTrend"
  | "volumeRange"
  | "position"
  | "avwapAnchor";

/**
 * Outil -> nom du template d'overlay KLineChart à dessiner (null pour le curseur).
 * « rect », « fib », « fibTrend » et « volumeRange » sont des templates CUSTOM
 * (`registerOverlay`, cf. `registerRectOverlay` / fibonacci.ts / volumeRangeOverlay.ts) ;
 * les autres sont natifs de klinecharts 9.8.12 (vérifié dans le bundle).
 */
const TOOL_OVERLAY: Record<DrawingToolId, string | null> = {
  cursor: null,
  measure: null, // règle transitoire (MeasureTool) : pas d'overlay createOverlay, cf. chart/measureTool.ts
  trendLine: "segment", // droite de tendance (2 points)
  ray: "rayLine", // demi-droite (rayon) depuis un point
  extended: "straightLine", // droite infinie (2 points)
  horizontalLine: "horizontalStraightLine", // horizontale (1 point)
  horizontalRay: "horizontalRayLine", // rayon horizontal (support/résistance directionnel)
  verticalLine: "verticalStraightLine", // verticale (marqueur temporel)
  priceLine: "priceLine", // ligne de prix annotée
  parallelChannel: "parallelStraightLine", // canal parallèle (3 points)
  priceChannel: "priceChannelLine", // canal de prix
  rect: "rect", // rectangle (zone)
  fib: FIB_RETRACEMENT, // retracement de Fibonacci (custom thémé + paramétrable)
  fibTrend: FIB_TREND, // retracement + projection selon la tendance
  volumeRange: VPFR_NAME, // profil de volume à plage fixe (overlay custom)
  position: POSITION_NAME, // setup entrée/stop/cible + R:R (overlay custom, 3 points)
  avwapAnchor: null, // picker (pas un dessin) : géré à part dans selectTool, cf. startAvwapAnchor
};

// ───────────────────────── Overlay rectangle (custom) ─────────────────────────
//
// klinecharts 9.8.12 n'a PAS de template d'overlay intégré « rect » (seulement la
// FIGURE `rect`, une primitive de dessin) : sans cet enregistrement, `createOverlay`
// renvoie null en silence et l'outil Rectangle ne trace rien (vérifié au runtime :
// rectId null vs segmentId OK, et dans le bundle : templates = fibonacciLine,
// segment, rayLine, priceLine, … mais pas rect). On GARDE le nom « rect » : TOOL_OVERLAY
// et la persistance des dessins par nom restent inchangés.

/** Coins du rectangle défini par 2 points diagonaux (null si < 2 points) — pur, testé. */
export function coinsRectangle(
  coordinates: ReadonlyArray<{ x: number; y: number }>
): Array<{ x: number; y: number }> | null {
  const a = coordinates[0];
  const b = coordinates[1];
  if (a === undefined || b === undefined) return null;
  return [
    { x: a.x, y: a.y },
    { x: b.x, y: a.y },
    { x: b.x, y: b.y },
    { x: a.x, y: b.y },
  ];
}

let rectOverlayRegistered = false;

/**
 * Enregistre le template custom « rect » (idempotent, même pattern que
 * `registerAvwapPicker`). Couleurs lues AU RENDU (`createPointFigures` est rappelé
 * à chaque frame) : thème-aware, convention canvasTokens du lot A.
 */
function registerRectOverlay(): void {
  if (rectOverlayRegistered) return;
  rectOverlayRegistered = true;
  registerOverlay({
    name: "rect",
    totalStep: 3, // 2 points à poser
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates }) => {
      const coins = coinsRectangle(coordinates);
      if (coins === null) return [];
      return [
        {
          type: "polygon",
          // Comme les zones du fib (fibonacci.ts) : un fill qui capte le mouseMove
          // casserait le crosshair/pan fluides sous le rectangle.
          ignoreEvent: ["mouseMoveEvent", "touchMoveEvent"],
          attrs: { coordinates: coins },
          styles: {
            style: "stroke_fill",
            color: rgbaTokenCanvas("--accent", 0.12, "#38bdf8"),
            borderColor: lireTokenCanvas("--accent", "#38bdf8"),
            borderSize: 1,
          },
        },
      ];
    },
  });
}
registerRectOverlay();

// ───────────────────────── Picker d'ancrage AVWAP ─────────────────────────
//
// L'outil « ancrage VWAP » n'est PAS un dessin persistant : c'est un PICKER. On
// pose un overlay INVISIBLE à 1 point (`totalStep: 2`) juste pour capter le clic
// sur une bougie ; à la fin du tracé, on convertit son timestamp en une NOUVELLE
// instance d'indicateur `anchoredVwap` (ancrée par temps) puis on retire l'overlay.
// Seule l'instance d'indicateur persiste (store des indicateurs) — aucun dessin.

const AVWAP_PICK = "avwapAnchorPick";
let avwapPickerRegistered = false;

/** Enregistre l'overlay picker invisible (idempotent). */
function registerAvwapPicker(): void {
  if (avwapPickerRegistered) return;
  avwapPickerRegistered = true;
  registerOverlay({
    name: AVWAP_PICK,
    totalStep: 2, // 1 seul point à poser
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: () => [], // invisible : simple capteur de clic
  });
}
registerAvwapPicker();

/**
 * Lance le picker d'ancrage AVWAP sur `chart`. Au clic (fin de tracé), lit le
 * timestamp de la bougie visée, ajoute une instance `anchoredVwap` ancrée à ce temps
 * (via `setAll`, l'API du store ne mutant que la sélection), puis retire l'overlay.
 *
 * Le retrait est DIFFÉRÉ (`queueMicrotask`) : klinecharts poursuit la chaîne du clic
 * (sélection de la figure) juste après `onDrawEnd`, sur le même overlay — le retirer
 * de façon synchrone laisserait ce traitement opérer sur un overlay déjà supprimé.
 */
function startAvwapAnchor(chart: KLineChartInstance): void {
  chart.createOverlay({
    name: AVWAP_PICK,
    onDrawEnd: (event: OverlayEvent) => {
      const anchorTime = event.overlay.points[0]?.timestamp;
      if (typeof anchorTime === "number" && Number.isFinite(anchorTime)) {
        const store = indicatorsStore.getState();
        store.setAll([...store.indicators, { defId: "anchoredVwap", params: { anchorTime } }]);
      }
      const { id } = event.overlay;
      queueMicrotask(() => chart.removeOverlay({ id }));
      drawingStore.getState().setTool("cursor"); // picker éphémère : retour au curseur
      return true; // clic consommé
    },
  });
}

export interface DrawingState {
  /** Outil courant (sert à la surbrillance du bouton actif). */
  tool: DrawingToolId;
  setTool: (tool: DrawingToolId) => void;
}

export const drawingStore = createStore<DrawingState>((set) => ({
  tool: "cursor",
  setTool: (tool) => set({ tool }),
}));

// ───────────────────────── Registre multi-chart ─────────────────────────

/** Point d'un overlay, ancré dans le temps (stable d'un TF à l'autre) + prix. */
interface SavedPoint {
  timestamp?: number;
  value?: number;
}
/** Point tel que klinecharts le manipule : instant OU indice de bougie. */
interface PointGraphe extends SavedPoint {
  dataIndex?: number;
}
type Bougies = ReadonlyArray<{ timestamp: number }>;

/** Pas d'extrapolation : mois calendaires UTC (1M, 3M…) ou durée fixe. */
type Pas = { mois: number } | { ms: number };
const UNITES: Record<string, number> = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 };

/**
 * Pas des bougies. 1M et plus ouvertes le 1er : mois UTC (février ne raccourcit pas les suivants).
 * Sinon plus petit écart positif des 20 dernières (un week-end ne le fausse pas), ou la durée
 * de l'unité de temps s'il y a moins de deux bougies. Limite assumée : en TradFi, nuits et
 * week-ends restent comptés comme des bougies de même durée (instant calendaire approché).
 */
function pasDe(data: Bougies, timeframe?: string): Pas | null {
  const mois = /^(\d+)M$/.exec(timeframe ?? "");
  // Mois civils seulement si TOUTES les bougies mesurées s'ouvrent le 1er à 00:00 UTC : le « 1M »
  // d'Hyperliquid est un paquet de 30 j aligné sur l'époque (qui tombe parfois le 1er, ex. 2027-02-01),
  // que le pas mesuré ci-dessous suit exactement.
  const fenetre = data.slice(-20);
  const auPremier = fenetre.every(({ timestamp: t }) => new Date(t).getUTCDate() === 1 && t % 86_400_000 === 0);
  if (mois && auPremier) return { mois: Number(mois[1]) };
  let pas = Infinity;
  for (let i = Math.max(1, data.length - 20); i < data.length; i++) {
    const ecart = data[i]!.timestamp - data[i - 1]!.timestamp;
    if (ecart > 0 && ecart < pas) pas = ecart;
  }
  if (Number.isFinite(pas)) return { ms: pas };
  const tf = /^(\d+)([smhdw])$/.exec(timeframe ?? "");
  return tf ? { ms: Number(tf[1]) * UNITES[tf[2]!]! } : null;
}

/** Instant situé `k` pas après `t` (avant si `k` < 0). */
function decaler(t: number, k: number, pas: Pas): number {
  if ("ms" in pas) return t + k * pas.ms;
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k * pas.mois, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes());
}

/** Nombre de pas, arrondi, de `depuis` à `t`. */
function nbPas(depuis: number, t: number, pas: Pas): number {
  if ("ms" in pas) return Math.round((t - depuis) / pas.ms);
  const a = new Date(depuis);
  const b = new Date(t);
  const mois = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() + (b.getUTCDate() - a.getUTCDate()) / 30;
  return Math.round(mois / pas.mois);
}

/**
 * Point klinecharts → point sauvegardé. Posé à droite de la dernière bougie (ou avant la
 * première), klinecharts ne lui donne qu'un `dataIndex` : son instant est extrapolé au pas des
 * bougies. Sans cela il était sauvegardé sans abscisse et revenait au bord gauche au rejeu
 * (rectangle « déplacé » en passant d'un graphe à un autre).
 */
export function versPointSauve(p: PointGraphe, data: Bougies, timeframe?: string): SavedPoint {
  const out: SavedPoint = {};
  let t = p.timestamp;
  const i = p.dataIndex;
  if (typeof t !== "number" && typeof i === "number" && data.length > 0) {
    const pas = pasDe(data, timeframe);
    const bord = i < 0 ? 0 : Math.min(i, data.length - 1);
    if (bord === i || pas !== null) t = pas === null ? data[bord]!.timestamp : decaler(data[bord]!.timestamp, i - bord, pas);
  }
  if (typeof t === "number") out.timestamp = t;
  if (typeof p.value === "number") out.value = p.value;
  return out;
}

/**
 * Point sauvegardé → point klinecharts. Dans la plage des bougies : par instant (klinecharts
 * cherche la plus proche à chaque rendu, d'une unité de temps à l'autre). Hors plage : par
 * indice extrapolé, car klinecharts rabattrait l'instant sur la première ou la dernière bougie.
 */
export function versPointGraphe(p: SavedPoint, data: Bougies, timeframe?: string): PointGraphe {
  const pas = pasDe(data, timeframe);
  const t = p.timestamp;
  if (typeof t !== "number" || pas === null || data.length === 0) return { ...p };
  const premier = data[0]!.timestamp;
  const dernier = data[data.length - 1]!.timestamp;
  if (t >= premier && t <= dernier) return { ...p };
  const out: PointGraphe = { dataIndex: t > dernier ? data.length - 1 + nbPas(dernier, t, pas) : nbPas(premier, t, pas) };
  if (typeof p.value === "number") out.value = p.value;
  return out;
}

/** Bougies de l'instance (le double de test peut ne pas les exposer). */
function bougiesDe(chart: KLineChartInstance): Bougies {
  return (chart as { getDataList?: () => Bougies }).getDataList?.() ?? [];
}
/** Dessin persistable : nom d'overlay klinecharts + ses points. */
interface SavedOverlay {
  name: string;
  points: SavedPoint[];
}

/**
 * État de dessin d'UNE instance KLineChart. Volontairement HORS du store React :
 * aucune donnée du moteur de rendu ne doit transiter par le state.
 */
interface ChartEntry {
  chart: KLineChartInstance;
  slot: number;
  exchange: string;
  symbol: string;
  /** Overlays vivants par id (source de vérité de la session pour cette instance). */
  liveOverlays: Map<string, SavedOverlay>;
  /** Id de l'overlay SÉLECTIONNÉ (clic gauche) — cible de la touche Suppr. */
  selectedOverlayId: string | null;
  /**
   * Garde de teardown : `dispose()` déclenche `onRemoved` sur chaque overlay. Sans
   * garde, on persisterait une liste VIDE et on effacerait les dessins sauvegardés.
   * Posé à true à `unbindChart`, false à `bindChart`.
   */
  suppressPersist: boolean;
  /** Unité de temps affichée (extrapolation calendaire des points hors bougies). */
  timeframe?: string;
  /** Première bougie vue : si elle change (historique préfixé), les dessins sont réancrés. */
  premiere?: number;
  /** Abonnement klinecharts `onDataReady`, retiré à `unbindChart`. */
  surDonnees?: () => void;
}

/** Registre chart → état de dessin (une entrée par slot monté). */
const registry = new Map<KLineChartInstance, ChartEntry>();

/**
 * Instance FOCUS (cible des outils). Reste HORS du store React. `null` si aucune
 * instance liée. Mise à jour par `setFocusChart` (clic dans un slot) et par bind/unbind.
 */
let activeChart: KLineChartInstance | null = null;

/** Lie une instance (appelé par ChartInstance juste après `init`), avec sa méta actif + slot. */
export function bindChart(
  chart: KLineChartInstance,
  meta: { exchange: string; symbol: string; timeframe?: string },
  slot: number,
): void {
  // Re-bind (changement d'actif, d'unité de temps, de source) : l'abonnement précédent part.
  const ancien = registry.get(chart)?.surDonnees;
  if (ancien) actionsDe(chart).unsubscribeAction?.("onDataReady", ancien);
  const entry: ChartEntry = {
    chart,
    slot,
    exchange: meta.exchange,
    symbol: meta.symbol,
    ...(meta.timeframe ? { timeframe: meta.timeframe } : {}),
    liveOverlays: new Map(),
    selectedOverlayId: null,
    suppressPersist: false,
  };
  // Historique préfixé par `applyNewData` (extension de session, resync) : klinecharts ne
  // décale pas les points posés par indice ; les dessins sont réancrés sur leurs instants.
  entry.surDonnees = () => reancrerSurPrefixe(entry);
  actionsDe(chart).subscribeAction?.("onDataReady", entry.surDonnees);
  registry.set(chart, entry);
  // Première instance liée → devient le focus par défaut (typiquement le slot maître).
  if (activeChart === null) activeChart = chart;
}

/** Abonnements klinecharts, sans importer l'enum `ActionType` (absent du double de test). */
function actionsDe(chart: KLineChartInstance) {
  return chart as unknown as {
    subscribeAction?: (type: string, cb: () => void) => void;
    unsubscribeAction?: (type: string, cb: () => void) => void;
  };
}

/**
 * Quand la première bougie change, TOUS les dessins sont rejoués depuis leurs instants : un
 * point rejoué en indice qui rentre dans la plage (ou y reste) serait sinon décalé de la
 * longueur du préfixe. Même chemin (`setPoints`) que la création d'un dessin restauré.
 */
function reancrerSurPrefixe(entry: ChartEntry): void {
  const data = bougiesDe(entry.chart);
  const premiere = data[0]?.timestamp;
  if (premiere === entry.premiere) return; // simple tick ou bougie ajoutée : rien à faire
  entry.premiere = premiere;
  for (const [id, ov] of entry.liveOverlays) {
    entry.chart.overrideOverlay({ id, points: ov.points.map((p) => versPointGraphe(p, data, entry.timeframe)) });
  }
}

/**
 * Renvoie l'instance KLineChart FOCUS (liée par ChartInstance), ou null si aucune.
 * Utilisée par les marqueurs éco (chart/ecoMarkers.ts) pour poser leurs overlays sur
 * l'instance active SANS que ChartInstance ait à les connaître.
 */
export function getActiveChart(): KLineChartInstance | null {
  return activeChart;
}

/**
 * Met une instance au focus par son SLOT (clic utilisateur, via ChartGrid). Si aucun
 * chart lié n'occupe ce slot (montage en cours), l'ancien focus est conservé.
 */
export function setFocusChart(slot: number): void {
  for (const entry of registry.values()) {
    if (entry.slot === slot) {
      activeChart = entry.chart;
      return;
    }
  }
}

/**
 * Délie une instance. Pose `suppressPersist` : le `dispose()` qui suit ne doit pas
 * vider le stockage. L'entrée est retirée du registre. Si c'était le focus, on
 * bascule sur une autre instance liée (best-effort) ou null.
 */
export function unbindChart(chart: KLineChartInstance): void {
  const entry = registry.get(chart);
  if (entry) {
    entry.suppressPersist = true;
    if (entry.surDonnees) actionsDe(chart).unsubscribeAction?.("onDataReady", entry.surDonnees);
  }
  registry.delete(chart);
  if (activeChart === chart) {
    const next = registry.values().next();
    activeChart = next.done ? null : next.value.chart;
  }
}

// ───────────────────────── Persistance des dessins ─────────────────────────
//
// PROBLÈME : ChartInstance recrée l'instance (donc détruit les overlays) à chaque
// changement de symbole/TF, et klinecharts n'expose pas d'énumération globale des
// overlays. On TRACE donc nous-mêmes chaque dessin (id → {name, points}) et on le
// REJOUE après le backfill via `restoreDrawings`. Stockage par « SLOT:EXCHANGE:SYMBOLE »
// (scellé au slot) (localStorage) → les dessins survivent au changement de TF, au
// changement d'actif et au rechargement, SANS collision entre sources NI entre slots.

const DRAWINGS_KEY = "axiom:drawings:v1";

/** Clé de stockage d'un SLOT : « slot:exchange:symbole ». Le préfixe numérique scelle
 * les dessins au slot (BUILD-CONTRACT / plan 2026-08-24 Lot 3) : deux slots affichant
 * le MÊME actif (grille liée ⛓) ne s'écrasent plus mutuellement. Aucun id d'exchange
 * n'étant numérique, pas d'ambiguïté avec l'ancienne clé partagée. */
function storageKey(slot: number, exchange: string, symbol: string): string {
  return `${slot}:${exchange}:${symbol}`;
}

/** Ancienne clé PARTAGÉE entre slots (« exchange:symbole ») : source de migration à la
 * lecture. Conservée après copie (les autres slots doivent pouvoir en hériter aussi) ;
 * plus jamais réécrite. */
function legacyKey(exchange: string, symbol: string): string {
  return `${exchange}:${symbol}`;
}

/** Lecture tolérante de la map symbole → dessins. */
function readAll(): Record<string, SavedOverlay[]> {
  try {
    const raw = localStorage.getItem(DRAWINGS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, SavedOverlay[]>) : {};
  } catch {
    return {};
  }
}

/** Écriture brute de la map complète (best-effort géré par l'appelant). */
function writeAll(all: Record<string, SavedOverlay[]>): void {
  const valeur = JSON.stringify(all);
  localStorage.setItem(DRAWINGS_KEY, valeur);
  miroiterTravailPersonnel(DRAWINGS_KEY, valeur);
}

/** Persiste les overlays vivants d'UNE instance sous sa clé « slot:exchange:symbole ». */
function persistEntry(entry: ChartEntry): void {
  if (entry.suppressPersist) return; // teardown en cours : ne pas écraser le stockage.
  try {
    const all = readAll();
    all[storageKey(entry.slot, entry.exchange, entry.symbol)] = Array.from(entry.liveOverlays.values());
    writeAll(all);
  } catch {
    /* best-effort : la persistance des dessins n'est pas bloquante */
  }
}

/** Ne garde que {timestamp, value} (ancrage stable, stockage léger), instant extrapolé hors bougies. */
function normalizePoints(chart: KLineChartInstance, points: ReadonlyArray<PointGraphe>): SavedPoint[] {
  const data = bougiesDe(chart);
  const timeframe = registry.get(chart)?.timeframe;
  return points.map((p) => versPointSauve(p, data, timeframe));
}

/**
 * Crée un overlay TRACÉ sur `chart` : mêmes callbacks pour tous (dessin interactif ET
 * dessins restaurés). Les callbacks sont clos sur `chart` → ils retrouvent la bonne
 * entrée du registre (multi-chart). `points` fourni => overlay rejoué (pas de tracé
 * interactif, `onDrawEnd` ne se déclenche pas).
 */
function createTrackedOverlay(chart: KLineChartInstance, name: string, points?: SavedPoint[]): string | null {
  const capture = (id: string, ovPoints: ReadonlyArray<PointGraphe>): void => {
    const entry = registry.get(chart);
    if (!entry) return;
    entry.liveOverlays.set(id, { name, points: normalizePoints(chart, ovPoints) });
    persistEntry(entry);
  };
  const data = points ? bougiesDe(chart) : [];
  const timeframe = registry.get(chart)?.timeframe;
  const created = chart.createOverlay({
    name,
    ...(points ? { points: points.map((p) => versPointGraphe(p, data, timeframe)) } : {}),
    // L'overlay VPFR a besoin des bougies + de l'échelle prix du chart hôte :
    // le chart est passé par extendData (par overlay → sûr en multi-chart).
    ...(name === VPFR_NAME ? { extendData: chart } : {}),
    onDrawEnd: (event: OverlayEvent) => {
      capture(event.overlay.id, event.overlay.points);
      drawingStore.getState().setTool("cursor"); // revient au curseur en fin de tracé.
      return false;
    },
    onPressedMoveEnd: (event: OverlayEvent) => {
      capture(event.overlay.id, event.overlay.points); // points édités (drag).
      return false;
    },
    onRemoved: (event: OverlayEvent) => {
      const entry = registry.get(chart);
      if (entry) {
        entry.liveOverlays.delete(event.overlay.id);
        if (entry.selectedOverlayId === event.overlay.id) entry.selectedOverlayId = null;
        persistEntry(entry);
      }
      return false;
    },
    onSelected: (event: OverlayEvent) => {
      const entry = registry.get(chart);
      if (entry) entry.selectedOverlayId = event.overlay.id; // cible de la touche Suppr.
      return false;
    },
    onDeselected: (event: OverlayEvent) => {
      const entry = registry.get(chart);
      if (entry && entry.selectedOverlayId === event.overlay.id) entry.selectedOverlayId = null;
      return false;
    },
    onRightClick: (event: OverlayEvent) => {
      // Clic droit sur un dessin = le supprimer (déclenche onRemoved → stockage).
      chart.removeOverlay({ id: event.overlay.id });
      return true; // consomme l'événement (pas de menu contextuel natif).
    },
  });
  return typeof created === "string" ? created : null;
}

/**
 * Supprime le dessin SÉLECTIONNÉ sur l'instance FOCUS. Renvoie true si une suppression
 * a eu lieu. Appelé par l'écouteur clavier (Suppr/Backspace) de la barre d'outils.
 */
export function deleteSelectedDrawing(): boolean {
  if (activeChart === null) return false;
  const entry = registry.get(activeChart);
  if (!entry || entry.selectedOverlayId === null) return false;
  activeChart.removeOverlay({ id: entry.selectedOverlayId });
  return true;
}

/**
 * Rejoue les dessins sauvegardés de `symbol` (sous `exchange`) sur l'instance `chart`.
 * Appelé par ChartInstance APRÈS le backfill (les bougies sont posées : l'ancrage
 * temporel est valide). Met à jour la méta actif de l'entrée (source de la persistance).
 */
export function restoreDrawings(chart: KLineChartInstance, exchange: string, symbol: string): void {
  const entry = registry.get(chart);
  if (!entry) return;
  entry.exchange = exchange;
  entry.symbol = symbol;
  entry.liveOverlays.clear();
  entry.premiere = bougiesDe(chart)[0]?.timestamp; // points rejoués ci-dessous sur ces bougies

  const all = readAll();
  const key = storageKey(entry.slot, exchange, symbol);
  let list = all[key];

  // Migration douce v2 : l'ancien stockage PARTAGEAIT « exchange:symbole » entre slots.
  // À la première lecture d'un slot, on COPIE ces dessins vers sa clé scellée — sans
  // retirer l'entrée héritée (les autres slots affichant le même actif en héritent au
  // même titre ; elle n'est plus jamais réécrite).
  if (list === undefined) {
    const partages = all[legacyKey(exchange, symbol)];
    if (partages !== undefined) {
      list = partages;
      all[key] = partages;
      try {
        writeAll(all);
      } catch {
        /* best-effort : si l'écriture de reprise échoue, on rejoue quand même les dessins */
      }
    }
  }

  // Migration douce v1 (héritage « symbole » nu, implicitement Binance) : reprise vers
  // la clé partagée (pour que les autres slots héritent) ET la clé du slot courant,
  // puis retrait de l'entrée plate (comportement historique conservé).
  if (list === undefined && exchange === "binance") {
    const legacy = all[symbol];
    if (legacy !== undefined) {
      list = legacy;
      all[key] = legacy;
      all[legacyKey(exchange, symbol)] = legacy;
      delete all[symbol];
      try {
        writeAll(all);
      } catch {
        /* best-effort */
      }
    }
  }

  for (const ov of list ?? []) {
    const id = createTrackedOverlay(chart, ov.name, ov.points);
    if (id) entry.liveOverlays.set(id, ov);
  }
}

/**
 * Sélectionne un outil : met à jour la surbrillance puis, pour un outil de dessin,
 * lance `createOverlay` sur l'instance FOCUS. KLineChart prend alors la main sur
 * l'interaction (placement des points). À la fin du tracé (`onDrawEnd`), on repasse
 * au curseur pour que la surbrillance reflète l'action réellement active.
 */
export function selectTool(tool: DrawingToolId): void {
  drawingStore.getState().setTool(tool);
  // Picker AVWAP : convertit un clic en instance d'indicateur (pas un dessin persistant).
  if (tool === "avwapAnchor") {
    if (activeChart !== null) startAvwapAnchor(activeChart);
    return;
  }
  const name = TOOL_OVERLAY[tool];
  if (name === null || activeChart === null) return;
  // Overlay TRACÉ : persisté par symbole (survit aux changements de TF/actif) et
  // supprimable au clic droit (cf. createTrackedOverlay).
  createTrackedOverlay(activeChart, name);
}

/**
 * Force le re-rendu des overlays Fibonacci déjà tracés sur TOUTES les instances liées
 * (appelé quand la config `fibStore` change : niveaux/zones). `overrideOverlay` par nom
 * retouche les instances existantes ; `createPointFigures` relit alors le store et le
 * thème. Le `rev` (qui change) garantit une modification effective déclenchant le redraw.
 */
/**
 * Rejoue les overlays « position » de TOUTES les instances quand le capital ou le
 * risque toléré change : la taille affichée dans l'étiquette dépend du store risque,
 * or `createPointFigures` ne se rappelle pas tout seul sur un changement de store.
 * `rev` croissant garantit une modification effective (cf. redrawFibOverlays).
 */
let revPosition = 0;
risqueStore.subscribe(() => {
  revPosition += 1;
  redrawPositionOverlays(
    [...registry.values()].map((e) => e.chart),
    revPosition,
  );
});

export function redrawFibOverlays(rev: number): void {
  for (const entry of registry.values()) {
    entry.chart.overrideOverlay({ name: FIB_RETRACEMENT, extendData: rev });
    entry.chart.overrideOverlay({ name: FIB_TREND, extendData: rev });
  }
}

/**
 * Exporte l'instance FOCUS en PNG et déclenche son téléchargement (`getConvertPictureUrl`,
 * API v9.8 : includeOverlay/type/backgroundColor). Le canvas KLineChart étant transparent,
 * on passe la couleur de fond du thème (--bg). Nom : « SYMBOLE-TF-AAAA-MM-JJ.png ».
 * Renvoie `false` (sans rien télécharger) s'il n'y a pas de graphe actif, `true` sinon —
 * l'appelant conditionne son toast de feedback à ce retour.
 */
export function exportChartImage(symbol: string, tf: string): boolean {
  if (activeChart === null) return false;
  // Les arguments de la barre d'outils décrivent le maître, même quand un autre slot a le focus.
  const vue = registry.get(activeChart);
  const bg = lireTokenCanvas("--bg", "#000000");
  // La légende OHLCV native est coupée à l'écran (le bandeau de symbole et le readout la
  // rendent déjà, cf. applyChartTheme) — mais ces deux-là sont du DOM, et
  // `getConvertPictureUrl` ne composite QUE les canvases : sans ce rétablissement
  // temporaire, l'image exportée ne porterait plus aucun O/H/L/C. `setStyles` redessine
  // de façon synchrone (`adjustPaneViewport`, bundle 9.8.12 :13281), la capture voit donc
  // bien la légende, et l'état d'écran est restauré juste après.
  activeChart.setStyles({ candle: { tooltip: { showRule: TooltipShowRule.Always } } });
  const url = activeChart.getConvertPictureUrl(true, "png", bg);
  activeChart.setStyles({ candle: { tooltip: { showRule: TooltipShowRule.None } } });
  const date = new Date().toISOString().slice(0, 10); // AAAA-MM-JJ
  const a = document.createElement("a");
  a.href = url;
  a.download = `${vue?.symbol ?? symbol}-${vue?.timeframe ?? tf}-${date}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  return true;
}

/**
 * Purge les dessins TRACÉS d'UNE instance RÉUTILISÉE au changement de symbole/TF (Lot D1 :
 * l'instance KLineChart survit désormais à ces changements, cf. ChartInstance — elle n'est
 * plus recréée). Retire UNIQUEMENT les overlays suivis du registre (par id) : les marqueurs
 * éco, le CVD orderflow et les indicateurs @axiom (système `createIndicator` distinct) sont
 * PRÉSERVÉS. À la DIFFÉRENCE de `clearAllOverlays` (action utilisateur « Effacer tout »),
 * NE touche PAS au stockage : les dessins de l'ancien symbole doivent survivre pour être
 * rejoués si on y revient (`restoreDrawings`). `suppressPersist` empêche les `onRemoved`
 * déclenchés ici d'écraser à vide la clé « exchange:symbole » de l'ancien actif.
 */
export function purgeChartDrawings(chart: KLineChartInstance): void {
  const entry = registry.get(chart);
  if (!entry) return;
  entry.suppressPersist = true;
  // Instantané des ids : `onRemoved` mute `liveOverlays` pendant l'itération.
  for (const id of [...entry.liveOverlays.keys()]) chart.removeOverlay({ id });
  entry.liveOverlays.clear();
  entry.selectedOverlayId = null;
  entry.suppressPersist = false;
}

/** « Effacer tout » : retire TOUS les overlays de dessin de l'instance FOCUS. */
export function clearAllOverlays(): void {
  if (activeChart === null) return;
  // Sans argument, removeOverlay supprime tous les overlays. Les SÉRIES des
  // indicateurs @axiom et le CVD orderflow passent par `createIndicator` (système
  // distinct) — elles ne sont pas affectées. En revanche, depuis le lot v2.1, les
  // ANNOTATIONS cible "prix" des defs à pane séparé (segments/labels de divergence,
  // cf. annotationsPrix.ts) sont bien des overlays : « Effacer tout » les balaie
  // aussi. Comportement ASSUMÉ — elles se rejouent au prochain recompute (~1,5 s),
  // et leur suivi par ids se resynchronise seul au rejeu suivant.
  activeChart.removeOverlay();
  // Vide aussi la map vivante + le stockage de l'instance (au cas où des overlays
  // n'auraient pas déclenché onRemoved).
  const entry = registry.get(activeChart);
  if (entry) {
    entry.liveOverlays.clear();
    persistEntry(entry);
  }
  drawingStore.getState().setTool("cursor");
}
