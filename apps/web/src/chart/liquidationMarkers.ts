/**
 * Heatmap de LIQUIDATIONS sur le chart — profil des liquidations RÉELLEMENT exécutées
 * (flux `allLiquidation` Bybit, cf. data/liquidations.ts), peintes par NIVEAU DE PRIX
 * en bandes horizontales d'intensité viridis proportionnelle au notionnel liquidé à ce
 * niveau (façon CoinGlass, mais données réelles — pas le modèle de levier propriétaire).
 *
 * MODÈLE de données : ÉVÉNEMENTS BRUTS bornés (buffer FIFO de `LiqEvent`) plutôt qu'un
 * accumulateur agrégé. Chaque liquidation (live, seed daemon ou repli Coinalyze) est
 * conservée telle quelle ; l'agrégation par bucket se fait à la volée au rendu. Ce modèle
 * autorise le zoom/pan sur la densité et alimentera le contrôleur canvas (Tâche 6).
 *
 * MODÈLE de câblage : contrôleur singleton (données uniquement) → NE touche PAS
 * ChartInstance. Il gère l'abonnement WS (ouvert si la bascule est ON OU si un
 * consommateur UI retient le flux via `retenirFluxLiq` — fenêtre LIQ, source UNIQUE,
 * refermé/rouvert au changement de symbole), le seed daemon/Coinalyze, le dual-write vers
 * le daemon et la persistance ; il PUBLIE les événements bruts dans `liqEventsStore`. Le
 * RENDU (heatmap 2D canvas) est assuré par `LiquidationHeatController` (liquidationHeat.ts),
 * câblé dans ChartInstance et abonné à ce store.
 *
 * HYPERLIQUID : pas de flux public de liquidations — le daemon les mine à froid (fills
 * des makers + vault HLP Liquidator, source PARTIELLE, cf. apps/daemon/src/hlLiqFeed.ts).
 * Le front les récupère par POLL toutes les 30 s (`GET /liquidations/:symbole?venue=
 * hyperliquid`, marge de recouvrement 60 s — la déduplication de fusion fait le reste),
 * différé ≤ ~30 s. Ces événements ne passent JAMAIS par `enAttentePush` (ils viennent
 * déjà du daemon — pas de dual-write en boucle).
 *
 * Fonctions PURES (taille de bucket, index, colormap viridis, sérialisation v3, fusion,
 * borne FIFO, seed Coinalyze) exportées et testées ; couplage KLineChart non testé.
 */
import { createStore } from "zustand/vanilla";
import type { StoreApi } from "zustand/vanilla";
import type { Commande } from "../commands/registry";
import { grapheSansPerp, marketStore } from "../store/market";
import { subscribeLiquidations, type Liquidation } from "../data/liquidations";
import { fetchLiquidationHistory, type LiquidationHistPoint } from "../data/coinalyze";
import {
  collecteurLiqMuet,
  daemonSupporte,
  liquidationsGet,
  liquidationsPush,
  santeLiquidationsDaemon,
  type LiqDaemon,
} from "../data/daemon";
import type { Candle, Unsubscribe } from "@axiom/types";

const STORAGE_PREFIX = "axiom:liqheat:";

/** Événement de liquidation normalisé côté chart. */
export interface LiqEvent {
  time: number;
  side: "long" | "short";
  price: number;
  qty: number;
  usd: number;
  venue: string;
  /** true si issu du seed Coinalyze (prix approximé low/high de bougie) — exclu du tooltip de détail. */
  approx?: boolean;
}

/** FIFO : au-delà de cette borne, on écarte les événements les plus anciens du buffer. */
export const MAX_EVENTS = 20_000;
/** localStorage v3 : on ne persiste que les N derniers événements (limite la taille). */
export const PERSIST_EVENTS = 3_000;

// ─────────────────────────── Fonctions PURES (testées) ───────────────────────────

/**
 * Taille « jolie » d'un bucket de prix (~0,1 % du prix, arrondi à 1/2/5 × 10ⁿ).
 * Ex. BTC 65 000 → 50 ; ETH 1 900 → 2 ; token 0,001 → 1e-6. PURE.
 */
export function tailleBucket(prix: number): number {
  const brut = prix * 0.001;
  if (!(brut > 0) || !Number.isFinite(brut)) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(brut)));
  const norm = brut / mag;
  const nice = norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10;
  return nice * mag;
}

/** Index de bucket contenant `prix` pour une `taille` donnée (bande = [idx·t, (idx+1)·t]). PURE. */
export function bucketIndex(prix: number, taille: number): number {
  return Math.floor(prix / taille);
}

/** Arrêts de la colormap viridis (violet → bleu → teal → vert → jaune). Exporté : les rampes
 *  theme-aware de la heatmap (dark/aurora = viridis direct, fond clair = viridis inversé) s'en servent. */
export const VIRIDIS: ReadonlyArray<readonly [number, number, number]> = [
  [68, 1, 84],
  [59, 82, 139],
  [33, 145, 140],
  [94, 201, 98],
  [253, 231, 37],
];

/** Couleur viridis pour une intensité t ∈ [0,1] → [r,g,b] (interpolation linéaire). PURE. */
export function couleurViridis(t: number): [number, number, number] {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const seg = c * (VIRIDIS.length - 1);
  const i = Math.min(Math.floor(seg), VIRIDIS.length - 2);
  const f = seg - i;
  const a = VIRIDIS[i] as readonly [number, number, number];
  const b = VIRIDIS[i + 1] as readonly [number, number, number];
  return [
    Math.round(a[0] + (b[0] - a[0]) * f),
    Math.round(a[1] + (b[1] - a[1]) * f),
    Math.round(a[2] + (b[2] - a[2]) * f),
  ];
}

// ─────────────────────────── Persistance des événements v3 (localStorage, par symbole) ───────────────────────────

/**
 * Sérialise les `PERSIST_EVENTS` derniers événements RÉELS au format compact v3 :
 * `{v:3, e:[[t, side01, price, qty, usd, venue], ...]}` où side01 = 0 (long) / 1 (short).
 * Les événements `approx` (seed Coinalyze) sont EXCLUS : le tuple à 6 champs (figé) ne
 * porte pas `approx`, donc les persister les ferait réapparaître au reload comme des
 * événements réels (avec `qty:NaN` → null en JSON), et un buffer non vide bloquerait le
 * re-seed. PURE.
 */
export function serialiserEvenements(events: LiqEvent[]): string {
  const derniers = events.filter((ev) => ev.approx !== true).slice(-PERSIST_EVENTS);
  const e = derniers.map((ev) => [
    ev.time,
    ev.side === "long" ? 0 : 1,
    ev.price,
    ev.qty,
    ev.usd,
    ev.venue,
  ]);
  return JSON.stringify({ v: 3, e });
}

/**
 * Désérialise des événements persistés. TOLÉRANT : raw absent/corrompu/version hors 2/3 → [] ;
 * l'ancien format v1 `{t,b}` (buckets agrégés) n'a pas de champ `v:2 + e[]` → [] (jeté).
 * Chaque tuple invalide (longueur ≠ 6, side hors 0-1, prix ≤ 0, venue non-string…) est
 * ignoré. PURE.
 */
export function deserialiserEvenements(raw: string | null): LiqEvent[] {
  if (!raw) return [];
  try {
    const o = JSON.parse(raw) as { v?: unknown; e?: unknown };
    if ((o.v !== 2 && o.v !== 3) || !Array.isArray(o.e)) return [];
    const out: LiqEvent[] = [];
    for (const t of o.e) {
      if (!Array.isArray(t) || t.length !== 6) continue;
      const time = Number(t[0]);
      const side01 = Number(t[1]);
      const price = Number(t[2]);
      const qty = Number(t[3]);
      const usd = Number(t[4]);
      const venue = t[5];
      if (!Number.isFinite(time) || (side01 !== 0 && side01 !== 1)) continue;
      if (!Number.isFinite(price) || price <= 0) continue;
      if (!Number.isFinite(qty) || !Number.isFinite(usd)) continue;
      if (typeof venue !== "string") continue;
      // En v2, Buy et Sell étaient interprétés à l’envers pour Bybit uniquement.
      const long = o.v === 2 && venue === "bybit" ? side01 === 1 : side01 === 0;
      out.push({ time, side: long ? "long" : "short", price, qty, usd, venue });
    }
    return out;
  } catch {
    return [];
  }
}

/** Clé d'unicité d'un événement pour le dédoublonnage de fusion. PURE. */
function cleEvenement(ev: LiqEvent): string {
  return `${ev.time}|${ev.venue}|${ev.side}|${ev.price}|${ev.qty}`;
}

/**
 * Fusionne plusieurs listes d'événements en dédoublonnant par clé `t|venue|side|price|qty`
 * (1er vu conservé) et en triant par temps croissant. Sert à fusionner le buffer persisté
 * avec le seed daemon sans recompter des événements identiques. PURE.
 */
export function fusionnerEvenements(...listes: LiqEvent[][]): LiqEvent[] {
  const parCle = new Map<string, LiqEvent>();
  for (const liste of listes) {
    for (const ev of liste) {
      const cle = cleEvenement(ev);
      if (!parCle.has(cle)) parCle.set(cle, ev);
    }
  }
  return [...parCle.values()].sort((a, b) => a.time - b.time);
}

/** Borne un buffer d'événements à `max` (FIFO : on écarte les plus anciens). PURE. */
export function bornerEvenements(events: LiqEvent[], max: number): LiqEvent[] {
  return events.length <= max ? events : events.slice(events.length - max);
}

/** Dernier `time` d'un événement de `venue` dans le buffer, ou null. PURE (poll HL). */
export function dernierTempsVenue(events: readonly LiqEvent[], venue: string): number | null {
  let max: number | null = null;
  for (const ev of events) {
    if (ev.venue === venue && (max === null || ev.time > max)) max = ev.time;
  }
  return max;
}

// ─────────────────────────── Amorçage historique (Coinalyze) — fonctions pures ───────────────────────────

/** Bougie CONTENANT `time` (plus grand temps de bougie ≤ time), ou undefined. PURE. */
export function candleContenant(candles: Candle[], time: number): Candle | undefined {
  const n = candles.length;
  const first = candles[0];
  if (n === 0 || first === undefined || time < first.time) return undefined;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const c = candles[mid];
    if (c !== undefined && c.time <= time) lo = mid;
    else hi = mid - 1;
  }
  return candles[lo];
}

/**
 * Construit des événements de seed APPROCHÉS depuis l'historique Coinalyze : chaque
 * intervalle est mappé à la bougie qui le contient ; le volume LONG liquidé est placé au
 * BAS de la bougie (ventes forcées → mèches basses), le SHORT au HAUT (rachats forcés →
 * mèches hautes). Événements marqués `approx:true`, venue `coinalyze`, `qty` inconnue
 * (NaN — Coinalyze donne le volume USD par temps, pas la quantité ni le prix). PURE.
 */
export function seedDepuisCoinalyze(
  history: LiquidationHistPoint[],
  candles: Candle[],
): LiqEvent[] {
  const out: LiqEvent[] = [];
  if (candles.length === 0) return out;
  for (const pt of history) {
    const c = candleContenant(candles, pt.time);
    if (c === undefined) continue;
    if (pt.longUsd > 0) {
      out.push({ time: pt.time, side: "long", price: c.low, qty: NaN, usd: pt.longUsd, venue: "coinalyze", approx: true });
    }
    if (pt.shortUsd > 0) {
      out.push({ time: pt.time, side: "short", price: c.high, qty: NaN, usd: pt.shortUsd, venue: "coinalyze", approx: true });
    }
  }
  return out;
}

const JOUR_MS = 86_400_000;
/** Numéro de jour UTC, sans créer de Date par ligne sur un historique volumineux. */
function numeroJour(t: number): number {
  return Math.floor(t / JOUR_MS);
}

/** Jour UTC `YYYY-MM-DD` d'un timestamp. PURE (locale). */
function jourUtc(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

/**
 * Jours UTC (`YYYY-MM-DD`) de la fenêtre [depuis, jusqua] SANS AUCUN événement d'une
 * venue autre que « coinalyze » — les seeds approx ne comptent pas comme couverture
 * réelle : ce sont précisément ces jours-là que le repli Coinalyze ciblé vient combler
 * (jours où le collecteur du daemon n'a rien vu, ex. daemon éteint). PURE.
 */
export function joursSansEvenements(
  events: readonly LiqEvent[],
  depuis: number,
  jusqua: number,
  now: number,
): Set<string> {
  const couverts = new Set<number>();
  for (const ev of events) {
    if (ev.venue === "coinalyze") continue;
    if (ev.time >= depuis && ev.time <= jusqua) couverts.add(numeroJour(ev.time));
  }
  // Le jour UTC COURANT est exclu : il est partiel — des événements réels arriveront
  // encore, et un seed approx y ferait doublon avec le flux en direct.
  const jourCourant = numeroJour(now);
  const jours = new Set<string>();
  for (let j = numeroJour(depuis); j <= numeroJour(jusqua); j++) {
    if (j !== jourCourant && !couverts.has(j)) jours.add(jourUtc(j * JOUR_MS));
  }
  return jours;
}

/** Ne garde que les événements seed tombant un jour UTC de `jours`. PURE. */
export function filtrerSeedSurJours(
  seed: LiqEvent[],
  jours: ReadonlySet<string>,
): LiqEvent[] {
  return seed.filter((ev) => jours.has(jourUtc(ev.time)));
}

/**
 * Nombre de jours UTC DISTINCTS couverts par des événements `approx` (seed Coinalyze)
 * du buffer — affiché en légende « Coinalyze ≈ sur N j » (honnêteté du repli). PURE.
 */
export function joursApproxDansEvenements(events: readonly LiqEvent[]): number {
  const jours = new Set<string>();
  for (const ev of events) {
    if (ev.approx === true) jours.add(jourUtc(ev.time));
  }
  return jours.size;
}

// ─────────────────────────── Bascule (store vanilla local) ───────────────────────────

/** Mode de coloration des CELLULES de la heatmap : intensité totale (viridis) ou
 *  dominance long/short (teintes --down/--up — le profil latéral montre déjà le split). */
export type LiqHeatMode = "intensite" | "dominance";

/** Granularité des buckets de prix : facteur multiplicatif de `tailleBucket` (½× / 1× / 2×).
 *  Applique à la heatmap RÉELLE (construireGrille) ET au regroupement des niveaux ESTIMÉS. */
export type Granularite = 0.5 | 1 | 2;

export interface LiqMarksState {
  actif: boolean;
  /** Mode de coloration des cellules (cf. LiqHeatMode) — persisté (store/persist.ts). */
  mode: LiqHeatMode;
  /** Granularité des buckets de prix (multiplie `tailleBucket`) — persistée (store/persist.ts). */
  granularite: Granularite;
  /** Bulles de clusters sur le graphe (rayon ∝ √notionnel) — persistée (store/persist.ts). */
  bulles: boolean;
  /** Filtre visuel du graphique, sans effet sur les événements retenus. */
  densite: "pics" | "detail";
  setDensite: (densite: "pics" | "detail") => void;
  basculer: () => void;
  /** Force l'état ON/OFF (idempotent) — hydratation persistée (cf. store/persist.ts). */
  setActif: (actif: boolean) => void;
  /** Force le mode (idempotent) — hydratation persistée (cf. store/persist.ts). */
  setMode: (mode: LiqHeatMode) => void;
  /** Alterne intensité ↔ dominance (commande ⌘K LIQMODE). */
  basculerMode: () => void;
  /** Force la granularité (idempotent) — hydratation persistée (cf. store/persist.ts). */
  setGranularite: (granularite: Granularite) => void;
  /** Force la bascule des bulles (idempotent) — hydratation persistée (cf. store/persist.ts). */
  setBulles: (bulles: boolean) => void;
  /** Alterne bulles on/off (commande ⌘K LIQBUL). */
  basculerBulles: () => void;
}

export const liqMarksStore = createStore<LiqMarksState>((set, get) => ({
  actif: false,
  mode: "intensite",
  granularite: 1,
  bulles: true,
  densite: "pics",
  setDensite: (densite) => set({ densite }),
  basculer: () => set({ actif: !get().actif }),
  setActif: (actif) => set({ actif }),
  setMode: (mode) => set({ mode }),
  basculerMode: () => set({ mode: get().mode === "intensite" ? "dominance" : "intensite" }),
  setGranularite: (granularite) => set({ granularite }),
  setBulles: (bulles) => set({ bulles }),
  basculerBulles: () => set({ bulles: !get().bulles }),
}));

// ─────────────────────────── Store des événements (buffer borné, vanilla) ───────────────────────────

/** État du buffer d'événements du symbole abonné (données HF → store vanilla, hors React). */
export interface LiqEventsState {
  events: LiqEvent[];
  /** Compteur de révision (bumpé à chaque mutation) — les consommateurs comparent `rev`. */
  rev: number;
  /** Vrai quand le heatmap est actif mais le buffer encore vide (« en attente du flux »). */
  enAttente: boolean;
  /** Vrai pendant la lecture initiale, y compris si les données récentes sont déjà visibles. */
  chargement: boolean;
  /** La lecture de l’heure récente a réussi, mais la suite de l’archive a échoué. */
  historiqueIncomplet: boolean;
}

export const liqEventsStore: StoreApi<LiqEventsState> = createStore<LiqEventsState>(() => ({
  events: [],
  rev: 0,
  enAttente: false,
  chargement: false,
  historiqueIncomplet: false,
}));

// ─────────────────────────── Contrôleur singleton (données uniquement) ───────────────────────────

/** Buffer FIFO des événements bruts du symbole abonné (mirroité dans liqEventsStore). */
let evenements: LiqEvent[] = [];
/** Une nouvelle session par souscription, même après un aller-retour sur la même paire. */
interface Session {
  symbol: string;
  arret: AbortController;
  fermer: Unsubscribe;
  cles: Set<string>;
  archiveLue: number | null;
  repli: LiquidationHistPoint[];
  joursApprox: Set<number>;
}
let session: Session | null = null;

/** Conserve les dernières paires en mémoire pendant une navigation rapide même si
 * localStorage est indisponible. Une archive incomplète n'est jamais mise en cache. */
interface Archive {
  instant: number;
  reels: LiqEvent[];
  cles: Set<string>;
  repli: LiquidationHistPoint[];
}
const archives = new Map<string, Archive>();
const HEURE_MS = 3_600_000;
const TTL_ARCHIVE_MS = 60_000;
/** Fenêtre d'historique demandée au daemon / à Coinalyze pour l'amorçage (7 j). */
const SEED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** Throttle de persistance localStorage : au plus 1 écriture / 5 s (les liq rafalent). */
const SAVE_THROTTLE_MS = 5_000;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let savePending = false;

/**
 * File d'attente du dual-write daemon : les liquidations LIVE (jamais les seeds) sont
 * accumulées ici puis POUSSÉES EN LOT sur le même rythme throttlé que la persistance (timer
 * jumeau 5 s), au lieu d'un POST par liquidation — une cascade génère alors 1 seul POST par
 * fenêtre au lieu d'une rafale (et un seul ECONNREFUSED si le daemon est absent).
 */
let enAttentePush: LiqEvent[] = [];
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let pushPending = false;

/**
 * Poll des liquidations Hyperliquid et des instantanés Binance du daemon
 * (sources partielles) : cadence 30 s, marge de recouvrement 60 s (la fusion
 * dédoublonne). Inerte si le daemon n'annonce pas la capability `liquidations`.
 */
export const PERIODE_POLL_HL_MS = 30_000;
export const MARGE_POLL_HL_MS = 60_000;
let minuteurHl: ReturnType<typeof setInterval> | null = null;

async function pollVenue(flux: Session, venue: "hyperliquid" | "binance"): Promise<void> {
  if (!daemonSupporte("liquidations")) return;
  const depuis =
    (dernierTempsVenue(evenements, venue) ?? Date.now() - PERIODE_POLL_HL_MS) -
    MARGE_POLL_HL_MS;
  const rows = await liquidationsGet(flux.symbol, { depuis, venue, signal: signalLecture(flux) });
  if (session === flux && rows?.length) integrer(flux, rows.map(depuisDaemon));
}

function demarrerPollHl(): void {
  if (minuteurHl !== null) return;
  minuteurHl = setInterval(() => {
    if (!session) return;
    void pollVenue(session, "hyperliquid");
    if (santeLiquidationsDaemon()?.venues.binance?.actif) void pollVenue(session, "binance");
  }, PERIODE_POLL_HL_MS);
}

function arreterPollHl(): void {
  if (minuteurHl !== null) {
    clearInterval(minuteurHl);
    minuteurHl = null;
  }
}

/**
 * Pousse l'état courant du buffer dans le store vanilla (bump `rev`, calcule `enAttente`). Sans
 * marché perp (STABLE.D, SPY, composite…), aucun flux à attendre ; `sync()` passe son verdict.
 */
function publier(
  sansPerp = grapheSansPerp(marketStore.getState()),
  initial?: Pick<LiqEventsState, "chargement" | "historiqueIncomplet">,
): void {
  const enAttente = liqMarksStore.getState().actif && evenements.length === 0 && !sansPerp;
  liqEventsStore.setState((s) => ({ events: evenements, rev: s.rev + 1, enAttente, ...initial }));
}

/** Restaure les événements persistés v2 du symbole (best-effort → [] si absent/corrompu). */
function chargerProfil(symbol: string): LiqEvent[] {
  try {
    return deserialiserEvenements(localStorage.getItem(STORAGE_PREFIX + symbol.toUpperCase()));
  } catch {
    return [];
  }
}

/** Persiste immédiatement le buffer courant du symbole (best-effort ; borné à PERSIST_EVENTS). */
function sauverProfil(symbol: string): void {
  try {
    localStorage.setItem(STORAGE_PREFIX + symbol.toUpperCase(), serialiserEvenements(evenements));
  } catch {
    /* quota / mode privé : ignoré */
  }
}

/**
 * Planifie une persistance THROTTLÉE (leading-edge) : écrit tout de suite si aucun timer
 * en cours, puis bloque 5 s ; toute demande pendant le blocage est repoussée à une seule
 * écriture en fin de fenêtre. Évite de marteler localStorage sur une cascade de liq.
 */
function planifierSauvegarde(): void {
  if (!session) return;
  if (saveTimer !== null) {
    savePending = true;
    return;
  }
  sauverProfil(session.symbol);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (savePending) {
      savePending = false;
      planifierSauvegarde();
    }
  }, SAVE_THROTTLE_MS);
}

/** Vide le throttle et persiste l'état courant (flush au changement de symbole / arrêt). */
function flushSauvegarde(symbol: string): void {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (savePending) sauverProfil(symbol);
  savePending = false;
}

/** Pousse le lot accumulé en UN seul POST daemon (best-effort) et vide le timer/la file. */
function flushPush(symbol: string): void {
  if (pushTimer !== null) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
  pushPending = false;
  if (enAttentePush.length === 0) return;
  const lot = enAttentePush.map((ev) => ({
    t: ev.time,
    venue: ev.venue,
    side: ev.side,
    price: ev.price,
    qty: ev.qty,
    usd: ev.usd,
  }));
  enAttentePush = [];
  void liquidationsPush(symbol, lot);
}

/**
 * Planifie un push THROTTLÉ (leading-edge, même rythme que la persistance) : pousse tout de
 * suite le lot courant si aucun timer en cours, puis bloque 5 s ; toute liq arrivée pendant le
 * blocage est repoussée à un unique POST en fin de fenêtre. Collapse les cascades en 1 lot.
 */
function planifierPush(): void {
  if (!session) return;
  if (pushTimer !== null) {
    pushPending = true;
    return;
  }
  flushPush(session.symbol);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    if (pushPending) {
      pushPending = false;
      planifierPush();
    }
  }, SAVE_THROTTLE_MS);
}

/** Traduit une liquidation persistée du daemon en événement chart. PURE (locale). */
function depuisDaemon(d: LiqDaemon): LiqEvent {
  return { time: d.t, side: d.side, price: d.price, qty: d.qty, usd: d.usd, venue: d.venue };
}

/** Le repli peut arriver avant les bougies. On conserve ses montants, et on replace
 * les prix approximatifs aux nouvelles mèches après un changement d'unité de temps. */
function projeterRepli(flux: Session): void {
  const reels = evenements.filter(e => !e.approx);
  const joursReels = new Set(reels.map(e => numeroJour(e.time)));
  flux.joursApprox.clear();
  const seed = seedDepuisCoinalyze(flux.repli, marketStore.getState().candles).filter(e => {
    const jour = numeroJour(e.time);
    if (joursReels.has(jour)) return false;
    flux.joursApprox.add(jour);
    return true;
  });
  evenements = bornerEvenements(fusionnerEvenements(reels, seed), MAX_EVENTS);
  flux.cles = new Set(evenements.filter(e => !e.approx).map(cleEvenement));
}

/** Même identité que l’index SQLite. Un chevauchement WS / archive / poll n’occasionne
 * ni double montant ni reconstruction de la grille si tous les relevés sont déjà connus. */
function integrer(flux: Session, lot: LiqEvent[]): boolean {
  let modifie = false, trier = false, remplacerApprox = false;
  for (const e of lot) {
    const cle = cleEvenement(e);
    if (flux.cles.has(cle)) continue;
    flux.cles.add(cle);
    modifie = true;
    if (e.time < (evenements.at(-1)?.time ?? 0)) trier = true;
    if (flux.joursApprox.has(numeroJour(e.time))) remplacerApprox = true;
    evenements.push(e);
  }
  if (!modifie) return false;
  if (remplacerApprox) projeterRepli(flux);
  else {
    if (trier) evenements.sort((a, b) => a.time - b.time);
    if (evenements.length > MAX_EVENTS) {
      for (const e of evenements.splice(0, evenements.length - MAX_EVENTS)) flux.cles.delete(cleEvenement(e));
    }
  }
  publier();
  planifierSauvegarde();
  return true;
}

function signalLecture(flux: Session): AbortSignal {
  return AbortSignal.any([flux.arret.signal, AbortSignal.timeout(8_000)]);
}

/** Le daemon renvoie les PREMIERS points par ordre croissant. Si la page est pleine,
 * reprendre à son dernier instant inclus (plusieurs lignes peuvent partager la même ms).
 * Une page pleine sur une seule ms ne doit jamais provoquer de boucle sans progrès. */
async function lirePeriode(flux: Session, depuis: number, jusqua: number): Promise<boolean> {
  while (depuis <= jusqua) {
    const lignes = await liquidationsGet(flux.symbol, {
      depuis, jusqua, limite: MAX_EVENTS, signal: signalLecture(flux),
    });
    if (session !== flux || !lignes) return false;
    integrer(flux, lignes.map(depuisDaemon));
    if (lignes.length < MAX_EVENTS) return true;
    const dernier = lignes.at(-1)!.t;
    if (!Number.isFinite(dernier) || dernier < depuis) return false;
    if (dernier >= jusqua) break;
    depuis = Math.max(depuis + 1, dernier);
  }
  return true;
}

/** Publie les points récents avant de demander l’archive. Sur retour rapide au même
 * marché, ne lit que les nouveautés avec une marge pour les arrivées tardives. */
async function amorcerSeed(flux: Session): Promise<void> {
  const maintenant = Date.now();
  const debut = maintenant - SEED_WINDOW_MS;
  const limite = flux.archiveLue === null ? maintenant - HEURE_MS : flux.archiveLue - MARGE_POLL_HL_MS;
  let lu = await lirePeriode(flux, limite, maintenant);
  if (session !== flux) return;
  if (lu && flux.archiveLue === null && evenements.length < MAX_EVENTS) {
    lu = await lirePeriode(flux, debut, limite - 1);
    if (session !== flux) return;
    if (!lu) liqEventsStore.setState({ historiqueIncomplet: true });
  }
  if (lu) flux.archiveLue ??= maintenant;
  if (evenements.length >= MAX_EVENTS || flux.repli.length) return;
  const cible = lu && !collecteurLiqMuet(santeLiquidationsDaemon(), maintenant);
  if (!cible && evenements.length) return;
  const jours = cible ? joursSansEvenements(evenements, debut, maintenant, maintenant) : null;
  if (jours?.size === 0) return;
  const historique = await fetchLiquidationHistory(flux.symbol, debut);
  if (session !== flux || historique.length === 0) return;
  flux.repli = jours ? historique.filter(p => jours.has(jourUtc(p.time))) : historique;
  if (flux.repli.length && marketStore.getState().candles.length) {
    projeterRepli(flux);
    publier();
  }
}

/** Seuls les relevés directs inédits sont poussés vers le daemon. */
function ajouterLive(flux: Session, l: Liquidation): void {
  if (session !== flux) return;
  const ev: LiqEvent = {
    time: l.time, side: l.side, price: l.price, qty: l.qty, usd: l.notionalUsd, venue: l.venue,
  };
  if (!integrer(flux, [ev])) return;
  enAttentePush.push(ev);
  planifierPush();
}

/**
 * Compteur d'abonnés UI (fenêtre LIQ) : tant qu'il est > 0, le flux reste actif même
 * heatmap OFF — le contrôleur canvas, lui, reste gaté sur `liqMarksStore.actif` et ne
 * dessine rien (cf. liquidationHeat.ts).
 */
let retenteursUi = 0;

/**
 * Retient le flux de liquidations pour un consommateur UI : incrémente le refcount et
 * aligne l'abonnement (`sync`). Renvoie la fonction de relâche, IDEMPOTENTE (un double
 * appel ne décrémente qu'une fois). La fenêtre LIQ l'appelle dans un useEffect.
 */
export function retenirFluxLiq(): () => void {
  retenteursUi += 1;
  sync();
  let relache = false;
  return () => {
    if (relache) return;
    relache = true;
    retenteursUi -= 1;
    sync();
  };
}

/**
 * Vrai si le flux liq est actuellement RETENU (heatmap ON ou consommateur UI, ex.
 * fenêtre LIQ ouverte) sur un graphe à marché perp : le buffer `liqEventsStore` est alors
 * alimenté en live. Lecture seule — utilisée par le runtime des alertes pour gater
 * `liq-cascade` (hors perp : non évaluable, jamais un faux 0). `sansPerp` : verdict déjà évalué
 * par `sync()`.
 */
export function fluxLiqRetenu(sansPerp = grapheSansPerp(marketStore.getState())): boolean {
  return (liqMarksStore.getState().actif || retenteursUi > 0) && !sansPerp;
}

/**
 * Aligne l'abonnement WS sur l'état (bascule OU reteneur UI, + symbole). Réinitialise le
 * buffer au changement de symbole. Sans marché perp, traité comme inactif (aucun WS Bybit ni
 * OKX, aucune amorce) : la bascule persistée redevient effective au retour sur un perp.
 */
function sync(): void {
  const etat = marketStore.getState();
  const sansPerp = grapheSansPerp(etat); // une seule évaluation par passage
  const actif = fluxLiqRetenu(sansPerp);
  const symbol = etat.symbol;

  if (actif && session?.symbol === symbol) {
    if (session.repli.length) projeterRepli(session);
    if (session.repli.length || evenements.length === 0) publier(sansPerp);
    return;
  }

  if (session) {
    session.arret.abort();
    session.fermer();
    arreterPollHl();
    flushPush(session.symbol);
    flushSauvegarde(session.symbol);
    if (session.archiveLue !== null && Date.now() - session.archiveLue < TTL_ARCHIVE_MS) {
      archives.set(session.symbol, {
        instant: session.archiveLue, reels: evenements.filter(e => !e.approx), cles: session.cles,
        repli: session.repli,
      });
      if (archives.size > 3) archives.delete(archives.keys().next().value!);
    }
    session = null;
  }
  if (!actif) {
    evenements = [];
    publier(sansPerp, { chargement: false, historiqueIncomplet: false });
    return;
  }

  const conserve = archives.get(symbol);
  archives.delete(symbol);
  const age = conserve ? Date.now() - conserve.instant : Infinity;
  const cache = age >= 0 && age < TTL_ARCHIVE_MS ? conserve : null;
  // Les profils écrits avant la déduplication du flux direct peuvent contenir des doublons.
  evenements = cache?.reels ?? fusionnerEvenements(chargerProfil(symbol));
  const flux: Session = {
    symbol, arret: new AbortController(), archiveLue: cache?.instant ?? null,
    cles: cache?.cles ?? new Set(evenements.map(cleEvenement)),
    repli: cache?.repli ?? [], joursApprox: new Set(),
    fermer: subscribeLiquidations(symbol, (l) => ajouterLive(flux, l)),
  };
  session = flux;
  if (flux.repli.length && etat.candles.length) projeterRepli(flux);
  publier(sansPerp, { chargement: true, historiqueIncomplet: false });
  demarrerPollHl();
  void amorcerSeed(flux).finally(() => {
    if (session === flux) liqEventsStore.setState({ chargement: false });
  });
}

let controllerStarted = false;
export function demarrerLiquidationMarkers(): void {
  if (controllerStarted) return;
  controllerStarted = true;

  // Réaligne l'abonnement WS (buffer + seed) sur le symbole/état de chargement du marché.
  // Le RENDU suit le viewport côté canvas (LiquidationHeatController), donc plus besoin de
  // pister l'instance de chart ni les bornes de bougies ici — symbole, source (marché perp
  // ou non : `setExchange` conserve le symbole, cf. depthHeat.ts) et readiness (bougies
  // chargées, pour le seed Coinalyze) déclenchent un resync des données.
  let prevSymbol = marketStore.getState().symbol;
  let prevExchange = marketStore.getState().exchange;
  let prevDebut = marketStore.getState().candles[0]?.time;
  marketStore.subscribe(() => {
    const { exchange, symbol, candles } = marketStore.getState();
    // Reprojeter aussi les approximations quand un défilement étend l'historique.
    const debut = candles[0]?.time;
    const nouveauDebut = debut !== prevDebut && !!session?.repli.length;
    prevDebut = debut;
    if (symbol !== prevSymbol || exchange !== prevExchange || nouveauDebut) {
      prevSymbol = symbol;
      prevExchange = exchange;
      sync();
    }
  });

  let prevActif = liqMarksStore.getState().actif;
  liqMarksStore.subscribe((s) => {
    if (s.actif !== prevActif) {
      prevActif = s.actif;
      sync();
    }
  });
}

// ─────────────────────────── Commande de palette ───────────────────────────

export const commandes: Commande[] = [
  {
    id: "action:liqmarks",
    mnemonique: "LIQMARK",
    libelle: "Heatmap liquidations (chart) — activer / désactiver",
    categorie: "action",
    motsCles: ["liquidations", "heatmap", "liqmark", "chart", "profil", "niveaux", "clusters", "perp"],
    apercu: "Peint le profil des liquidations perp (bandes par niveau de prix) sur le graphe",
    action: () => liqMarksStore.getState().basculer(),
  },
  // LIQMODE vivait dans chart/liquidationHeat.ts : déplacée ici pour que le CONTRÔLEUR de
  // heatmap (chunk paresseux) ne soit plus tiré dans le chunk d'entrée par la palette ⌘K.
  {
    id: "action:liqmode",
    mnemonique: "LIQMODE",
    libelle: "Heatmap liquidations — mode intensité / dominance",
    categorie: "action",
    motsCles: ["liquidations", "heatmap", "dominance", "long", "short", "mode", "intensite", "liqmode"],
    apercu: "Bascule la coloration des cellules : intensité totale (viridis) ou dominance long/short",
    action: () => liqMarksStore.getState().basculerMode(),
  },
  {
    id: "action:liqbulles",
    mnemonique: "LIQBUL",
    libelle: "Heatmap liquidations — bulles de clusters (afficher / masquer)",
    categorie: "action",
    motsCles: ["liquidations", "bulles", "bubbles", "clusters", "heatmap", "liqbul"],
    apercu: "Affiche ou masque les bulles de clusters de liquidations sur le graphe",
    action: () => liqMarksStore.getState().basculerBulles(),
  },
];

demarrerLiquidationMarkers();
