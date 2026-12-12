/**
 * Disposition multi-chart — Zustand VANILLA (hors render-loop React).
 *
 * Décrit la grille de graphes (Phase 4) : mode de disposition, configuration
 * (symbole/TF/source) des slots SECONDAIRES, slot focus et liaison des symboles.
 *
 * Modèle des slots :
 *  - Slot 0 = MAÎTRE : sa config est le `marketStore` GLOBAL (piloté par la toolbar,
 *    la palette, la watchlist…). Ce store NE le stocke donc PAS — il n'y a pas de
 *    double source de vérité pour le slot maître.
 *  - Slots 1..3 = SECONDAIRES : leur config vit ici (`slots[0..2]` ↔ positions 1..3),
 *    persistée. Chaque slot secondaire a son propre `createMarketStore()` monté par
 *    ChartGrid ; ce store-ci n'en garde que la config déclarative.
 *
 * Persistance : localStorage dédié (`axiom:chartLayout:v1`), auto-sauvegarde sur
 * changement — même patron que `store/theme` / `store/workspaces`, sans toucher à
 * `store/persist.ts` (hors périmètre). Pas de flux haute fréquence ici (BASSE fréq.).
 */
import { vueCourbe } from "../lib/vueCourbe";
import { createStore } from "zustand/vanilla";
import { EXCHANGE_IDS, type ExchangeId, type Timeframe } from "@axiom/types";
import { SUPPORTED_TIMEFRAMES, supportedTimeframesFor, timeframeProche } from "../data/adapters";
import { exchangeForSymbol, marketStore, normalizeMarketSymbol } from "./market";
import { parseSyntheticSymbol } from "../data/synthetic";
import { estSymboleCapitalisation, resoudreSerieAutonome } from "../data/mcap";

/** Modes de disposition : 1 seul, 2 côte-à-côte, 2 empilés, 2×2. */
export type ChartLayoutMode = "1" | "2h" | "2v" | "2x2";

export type ChartSyncOption = "syncTimeframe" | "syncViewport" | "syncCrosshair";

/** Nombre de slots VISIBLES par mode (slot 0 inclus). */
export const VISIBLE_SLOTS: Record<ChartLayoutMode, number> = {
  "1": 1,
  "2h": 2,
  "2v": 2,
  "2x2": 4,
};

/** Nombre de slots visibles pour un mode (fonction pure, testée). */
export function visibleSlotCount(mode: ChartLayoutMode): number {
  return VISIBLE_SLOTS[mode];
}

/**
 * Autres slots VISIBLES que `source` (cibles d'une propagation de symbole quand la
 * liaison est active). Fonction PURE (testée) : ChartGrid l'utilise pour router le
 * changement de symbole vers le marketStore global (slot 0) ou vers ce store (1..3).
 */
export function linkedTargets(source: number, mode: ChartLayoutMode): number[] {
  const count = visibleSlotCount(mode);
  const out: number[] = [];
  for (let i = 0; i < count; i++) if (i !== source) out.push(i);
  return out;
}

/** Configuration déclarative d'un slot secondaire. */
export interface SlotConfig {
  exchange: ExchangeId;
  symbol: string;
  timeframe: Timeframe;
}

/** Config par défaut des 3 slots secondaires (positions 1,2,3) — symboles distincts. */
const DEFAULT_SLOTS: [SlotConfig, SlotConfig, SlotConfig] = [
  { exchange: "binance", symbol: "ETHUSDT", timeframe: "1m" },
  { exchange: "binance", symbol: "SOLUSDT", timeframe: "1m" },
  { exchange: "binance", symbol: "BNBUSDT", timeframe: "1m" },
];

export interface ChartLayoutState {
  layout: ChartLayoutMode;
  /** Config des slots SECONDAIRES : index 0..2 ↔ positions de grille 1..3. */
  slots: [SlotConfig, SlotConfig, SlotConfig];
  /** Slot focus (0 = maître). Toujours borné aux slots visibles du mode courant. */
  focus: number;
  /** Liaison des symboles : changer un symbole propage aux autres slots visibles. */
  linked: boolean;
  /** Préférences indépendantes : comparaison d'actifs sans lier leurs symboles. */
  syncTimeframe: boolean;
  syncViewport: boolean;
  syncCrosshair: boolean;

  setLayout: (mode: ChartLayoutMode) => void;
  setFocus: (slot: number) => void;
  toggleLinked: () => void;
  setSyncOption: (option: ChartSyncOption, enabled: boolean) => void;
  /** Modifie la config d'un slot SECONDAIRE (index de grille 1..3). */
  setSlotMarket: (slot: number, config: SlotConfig) => void;
  setSlotSymbol: (slot: number, symbol: string) => void;
  setSlotTimeframe: (slot: number, timeframe: Timeframe) => void;
  setSlotExchange: (slot: number, exchange: ExchangeId) => void;
}

const STORAGE_KEY = "axiom:chartLayout:v1";

/** Forme persistée (sous-ensemble sérialisable de l'état). */
export interface ChartLayoutSnapshot {
  focus: number;
  layout: ChartLayoutMode;
  slots: [SlotConfig, SlotConfig, SlotConfig];
  linked: boolean;
  syncTimeframe: boolean;
  syncViewport: boolean;
  syncCrosshair: boolean;
}

const LAYOUT_MODES: readonly ChartLayoutMode[] = ["1", "2h", "2v", "2x2"];
/** Sources restaurables. Dérivé de la source de vérité unique `EXCHANGE_IDS` (@axiom/types) — plus de copie locale. */
const RESTORABLE_EXCHANGES: readonly ExchangeId[] = [...EXCHANGE_IDS];

/**
 * Valide intégralement une configuration issue du stockage. Une valeur TypeScript
 * castée depuis JSON n'est pas une preuve runtime : une source inconnue faisait lever
 * `getAdapter()` au montage et pouvait faire tomber toute la grille.
 */
export function sanitizeSlotConfig(raw: unknown, fallback: SlotConfig): SlotConfig {
  if (!raw || typeof raw !== "object") return fallback;
  const o = raw as Record<string, unknown>;
  if (
    typeof o.exchange === "string" &&
    !(RESTORABLE_EXCHANGES as readonly string[]).includes(o.exchange)
  ) {
    return fallback;
  }
  const exchangeBrute =
    typeof o.exchange === "string" && (RESTORABLE_EXCHANGES as readonly string[]).includes(o.exchange)
      ? (o.exchange as ExchangeId)
      : fallback.exchange;
  const rawSymbol = typeof o.symbol === "string" ? o.symbol.trim() : "";
  // Alias pointé (USDT.D…) tapé, lié ou persisté : la série, jamais Twelve Data.
  const symbol =
    rawSymbol.length > 0 && rawSymbol.length <= 200
      ? resoudreSerieAutonome(rawSymbol)?.symbol ?? normalizeMarketSymbol(rawSymbol)
      : fallback.symbol;
  // Répare uniquement les anciens couples source réelle / symbole synthétique.
  // Toute autre identité persistée garde sa source, notamment les perps HL historiques
  // encore nommés BTCUSDT ; le chargeur les migrera ensuite vers BTC-PERP.
  const exchange = estSymboleCapitalisation(symbol) || parseSyntheticSymbol(symbol) !== null
    ? "synthetic" : exchangeBrute;
  const supported = supportedTimeframesFor(exchange, symbol);
  // Un synthétique illisible (ou toute combinaison sans capacité) est rejeté en bloc.
  if (supported.length === 0) return fallback;
  const fallbackTimeframe = supported.includes(fallback.timeframe)
    ? fallback.timeframe
    : (supported[0] ?? "1m");
  // Ratio dont l'unité connue n'est pas offerte (ex. 1h d'un ratio ÷ETF, séance à :30) : la
  // suivante proposée plutôt que la minute ; les autres sources gardent leur repli.
  const connue = typeof o.timeframe === "string"
    && (SUPPORTED_TIMEFRAMES.binance as readonly string[] | undefined)?.includes(o.timeframe);
  const timeframe = !connue ? fallbackTimeframe
    : supported.includes(o.timeframe as Timeframe) ? (o.timeframe as Timeframe)
    : exchange === "synthetic" ? timeframeProche(supported, o.timeframe as Timeframe) ?? fallbackTimeframe
    : fallbackTimeframe;
  return { exchange, symbol, timeframe };
}

/** Même validation pour la grille locale et les espaces importés. Une grille
 * absente ou d'une version inconnue ne remplace pas celle de la session. */
export function readLayout(raw: unknown, fallback?: ChartLayoutMode): ChartLayoutSnapshot | undefined {
  const p = (raw ?? {}) as Partial<ChartLayoutSnapshot>;
  const layout = p.layout && LAYOUT_MODES.includes(p.layout) ? p.layout : fallback;
  if (!layout) return;
  const slots = Array.isArray(p.slots) ? p.slots : [];
  return {
    layout,
    focus: typeof p.focus === "number" && Number.isInteger(p.focus) ? clampFocus(p.focus, layout) : 0,
    slots: [
      sanitizeSlotConfig(slots[0], DEFAULT_SLOTS[0]),
      sanitizeSlotConfig(slots[1], DEFAULT_SLOTS[1]),
      sanitizeSlotConfig(slots[2], DEFAULT_SLOTS[2]),
    ],
    linked: p.linked === true,
    syncTimeframe: p.syncTimeframe === true,
    syncViewport: p.syncViewport === true,
    syncCrosshair: p.syncCrosshair !== false,
  };
}

/** Les slots sont remplacés immuablement par patchSlot. Le focus appartient à
 * l'espace nommé, la session ordinaire redémarre toujours sur le maître. */
export function snapshotLayout(state: ChartLayoutState): ChartLayoutSnapshot {
  const { layout, slots, linked, syncTimeframe, syncViewport, syncCrosshair, focus } = state;
  return { layout, slots, linked, syncTimeframe, syncViewport, syncCrosshair, focus };
}

function hydrate(): ChartLayoutSnapshot {
  const base: ChartLayoutSnapshot = {
    layout: "1", slots: DEFAULT_SLOTS, focus: 0, linked: false,
    syncTimeframe: false, syncViewport: false, syncCrosshair: true,
  };
  if (vueCourbe) return base;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    // Comme auparavant, conserver les options locales valides même si le mode est illisible.
    return (raw && readLayout(JSON.parse(raw), "1")) || base;
  } catch {
    return base;
  }
}

/** Écriture tolérante (quota / mode privé → silencieux). */
function persist(state: ChartLayoutState): void {
  try {
    const { focus: _focus, ...payload } = snapshotLayout(state);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    /* best-effort : la persistance de la disposition n'est pas bloquante */
  }
}

/** Borne un index de focus aux slots visibles du mode. */
function clampFocus(focus: number, mode: ChartLayoutMode): number {
  const count = visibleSlotCount(mode);
  if (focus < 0) return 0;
  if (focus >= count) return count - 1;
  return focus;
}

/** Remplace la config d'un slot SECONDAIRE (grille 1..3) ; index invalide → inchangé. */
function patchSlot(
  slots: [SlotConfig, SlotConfig, SlotConfig],
  gridSlot: number,
  patch: Partial<SlotConfig>
): [SlotConfig, SlotConfig, SlotConfig] {
  const i = gridSlot - 1; // 1..3 → 0..2
  if (i < 0 || i > 2) return slots;
  const cur = slots[i];
  if (cur === undefined) return slots;
  const next = slots.slice() as [SlotConfig, SlotConfig, SlotConfig];
  const symbol = patch.symbol !== undefined ? normalizeMarketSymbol(patch.symbol) : cur.symbol;
  // setSlotSymbol = choix utilisateur automatique ; setSlotMarket = identité connue
  // (restauration, liaison, source effective). Une source inchangée reste explicite.
  const exchange =
    patch.exchange === undefined && patch.symbol !== undefined
      ? exchangeForSymbol({ exchange: cur.exchange, symbol: cur.symbol }, symbol)
      : (patch.exchange ?? cur.exchange);
  next[i] = sanitizeSlotConfig(
    { exchange, symbol, timeframe: patch.timeframe ?? cur.timeframe },
    cur,
  );
  return next;
}

const initial = hydrate();

export const chartLayoutStore = createStore<ChartLayoutState>((set, get) => ({
  ...initial,
  focus: 0,

  setLayout: (mode) =>
    set((s) => ({ layout: mode, focus: clampFocus(s.focus, mode) })),

  setFocus: (slot) => set((s) => ({ focus: clampFocus(slot, s.layout) })),

  toggleLinked: () => set((s) => ({ linked: !s.linked })),

  setSyncOption: (option, enabled) =>
    set((s) => s[option] === enabled ? s : { [option]: enabled }),

  setSlotMarket: (slot, config) =>
    set((s) => ({ slots: patchSlot(s.slots, slot, config) })),

  setSlotSymbol: (slot, symbol) => {
    const s = get();
    if (symbol.trim().length === 0) return;
    set({ slots: patchSlot(s.slots, slot, { symbol: symbol.trim() }) });
  },

  setSlotTimeframe: (slot, timeframe) =>
    set((s) => ({ slots: patchSlot(s.slots, slot, { timeframe }) })),

  setSlotExchange: (slot, exchange) =>
    set((s) => ({ slots: patchSlot(s.slots, slot, { exchange }) })),
}));

// Auto-sauvegarde (BASSE fréquence) — même patron que store/theme / store/workspaces.
if (!vueCourbe) chartLayoutStore.subscribe((state) => persist(state));

/** Une restauration fournit toutes les identités. La traiter comme une saisie
 * écraserait les unités qui diffèrent car non proposées par un autre marché. */
export let restaurationGrille = false;
let dernierEtatRestaure: ChartLayoutState | undefined;

export function restaurerGrille(maitre: SlotConfig, grille: ChartLayoutSnapshot) {
  restaurationGrille = true;
  try {
    marketStore.getState().setMarket(maitre);
    chartLayoutStore.setState(grille);
    dernierEtatRestaure = chartLayoutStore.getState();
  } finally {
    restaurationGrille = false;
  }
}

/** Le module de synchronisation peut arriver après la restauration. */
export function grilleDejaRestauree(etat: ChartLayoutState) {
  return etat === dernierEtatRestaure;
}
