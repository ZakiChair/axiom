/**
 * Volume Profile (VPVR — Visible Range) : histogramme du volume PAR NIVEAU DE PRIX
 * sur la plage visible du graphe. Répond au besoin « voir les volumes par zone de
 * prix » : on voit à quels prix le volume s'est concentré (POC = niveau le plus
 * tradé, Value Area = zone des 70 %).
 *
 * Source : les bougies OHLCV déjà en mémoire (marketStore) — donc GRATUIT et
 * valable pour TOUTES les sources (Binance/Kraken/Coinbase), pas seulement le flux
 * tick. Le volume d'une bougie est réparti uniformément sur son intervalle
 * [low, high] dans les bins de prix (approximation VP standard). Sur Binance, les
 * bougies CLÔTURÉES sont remplacées par leurs sous-bougies (data/intrabar.ts, chargé à
 * la demande) : chaque sous-bougie est répartie sur SON [low, high] — le libellé affiche
 * la résolution réelle (« réparti à la minute (1m) ») et la couverture, ou le motif du
 * repli « ≈ réparti sur la bougie ».
 *
 * Rendu : Canvas 2D superposé au pane prix, ancré au bord DROIT, synchronisé au
 * viewport via convertToPixel + subscribeAction + rAF (même technique éprouvée que
 * l'orderflow, alignement prouvé par le spike M4). Aucun re-render React.
 */
import { ActionType, DomPosition } from "klinecharts";
import type { Chart, Point } from "klinecharts";
import type { Candle } from "@axiom/types";
import type { ClientIntrabar } from "../data/intrabar";
import { marketStore } from "../store/market";
import { lireTokenCanvas } from "../lib/canvasTokens";

/** Pane prix (id par défaut KLineChart). */
const CANDLE_PANE_ID = "candle_pane";
/** Nombre de bins de prix du profil. */
const BIN_COUNT = 100;

interface PixelXY {
  x?: number;
  y?: number;
}

/** Un bin de prix du profil. */
export interface VpBin {
  priceLow: number;
  priceHigh: number;
  volume: number;
  buyVol: number;
  sellVol: number;
}

/** Résultat complet d'un profil de volume. */
export interface VolumeProfile {
  bins: VpBin[];
  priceMin: number;
  priceMax: number;
  maxVol: number;
  pocIndex: number; // index du Point of Control dans `bins`
  vaLow: number; // borne basse de la Value Area 70 %
  vaHigh: number; // borne haute de la Value Area 70 %
}

/**
 * Calcule le profil de volume sur les bougies d'index [from, to). Le volume de
 * chaque bougie est réparti uniformément sur [low, high] entre les bins couverts ;
 * le split buy/sell utilise `buyVolume`/`sellVolume` quand ils existent (Binance),
 * sinon une approximation par le sens de la bougie (close ≥ open => acheteur).
 */
export function computeVolumeProfile(
  candles: Candle[],
  from: number,
  to: number,
  binCount: number
): VolumeProfile | null {
  let priceMin = Infinity;
  let priceMax = -Infinity;
  for (let i = from; i < to; i++) {
    const c = candles[i];
    if (c === undefined) continue;
    if (c.low < priceMin) priceMin = c.low;
    if (c.high > priceMax) priceMax = c.high;
  }
  if (!Number.isFinite(priceMin) || !Number.isFinite(priceMax) || priceMax <= priceMin) {
    return null;
  }

  const span = priceMax - priceMin;
  const binSize = span / binCount;
  const bins: VpBin[] = new Array(binCount);
  for (let b = 0; b < binCount; b++) {
    bins[b] = {
      priceLow: priceMin + b * binSize,
      priceHigh: priceMin + (b + 1) * binSize,
      volume: 0,
      buyVol: 0,
      sellVol: 0,
    };
  }

  for (let i = from; i < to; i++) {
    const c = candles[i];
    if (c === undefined) continue;
    // Bins couverts par la bougie.
    const loIdx = Math.max(0, Math.floor((c.low - priceMin) / binSize));
    const hiIdx = Math.min(binCount - 1, Math.floor((c.high - priceMin) / binSize));
    const spread = hiIdx - loIdx + 1;
    const volPerBin = c.volume / spread;
    // Split buy/sell : champs taker si présents, sinon sens de la bougie.
    const buy = c.buyVolume ?? (c.close >= c.open ? c.volume : 0);
    const sell = c.sellVolume ?? (c.close >= c.open ? 0 : c.volume);
    const buyPerBin = buy / spread;
    const sellPerBin = sell / spread;
    for (let b = loIdx; b <= hiIdx; b++) {
      const bin = bins[b];
      if (bin === undefined) continue;
      bin.volume += volPerBin;
      bin.buyVol += buyPerBin;
      bin.sellVol += sellPerBin;
    }
  }

  // POC + volume total.
  let pocIndex = 0;
  let maxVol = 0;
  let total = 0;
  for (let b = 0; b < binCount; b++) {
    const bin = bins[b];
    if (bin === undefined) continue;
    total += bin.volume;
    if (bin.volume > maxVol) {
      maxVol = bin.volume;
      pocIndex = b;
    }
  }
  if (maxVol <= 0) return null;

  // Value Area 70 % : expansion gloutonne autour du POC.
  const target = total * 0.7;
  let lo = pocIndex;
  let hi = pocIndex;
  let acc = bins[pocIndex]?.volume ?? 0;
  while (acc < target && (lo > 0 || hi < binCount - 1)) {
    const up = hi + 1 <= binCount - 1 ? bins[hi + 1] : undefined;
    const dn = lo - 1 >= 0 ? bins[lo - 1] : undefined;
    const upVol = up ? up.volume : -1;
    const dnVol = dn ? dn.volume : -1;
    if (up !== undefined && upVol >= dnVol) {
      hi += 1;
      acc += upVol;
    } else if (dn !== undefined) {
      lo -= 1;
      acc += dnVol;
    } else {
      break;
    }
  }

  return {
    bins,
    priceMin,
    priceMax,
    maxVol,
    pocIndex,
    vaLow: bins[lo]?.priceLow ?? priceMin,
    vaHigh: bins[hi]?.priceHigh ?? priceMax,
  };
}

/**
 * Contrôleur Volume Profile lié à UNE instance Chart + un canvas overlay dédié.
 * S'active/désactive via le bouton « Profil Vol ». Recalcule à chaque frame depuis
 * le buffer marketStore (peu coûteux : ~100 bins) ; le rendu suit le viewport.
 */
export class VolumeProfileController {
  private readonly chart: Chart;
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;

  private running = false;
  private raf = 0;
  /** Reconstruit/redessine seulement si dirty : évite un recalcul complet à 60 fps au repos. */
  private dirty = true;
  private resizeObserver: ResizeObserver | null = null;
  private unsubMarket: (() => void) | null = null;
  /** Sous-bougies Binance (module différé, chargé à la première activation). */
  private intrabar: ClientIntrabar | null = null;

  private readonly markDirty = (): void => {
    this.dirty = true;
  };

  constructor(chart: Chart, container: HTMLElement, canvas: HTMLCanvasElement) {
    this.chart = chart;
    this.container = container;
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Contexte 2D du canvas volume-profile indisponible");
    this.ctx = ctx;
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.running) return;
    if (enabled) this.start();
    else this.stop();
  }

  /** Backfill / bougie clôturée : rien à mémoriser (recalcul par frame), no-op utile pour la symétrie d'API. */
  onCandles(): void {
    /* recalcul fait dans render() — l'abonnement marketStore (start()) marque déjà dirty */
  }

  dispose(): void {
    this.stop();
  }

  private start(): void {
    this.running = true;
    this.dirty = true;
    this.canvas.style.display = "block";
    this.subscribeActions();
    // Tick/clôture de bougie : aucun hook onTick câblé depuis Chart.tsx, donc on
    // s'abonne directement au store (pattern établi du repo) pour marquer dirty.
    this.unsubMarket = marketStore.subscribe(this.markDirty);
    // Redimensionnement du conteneur (resize fenêtre, toggle sidebar…) : aucun
    // scroll/zoom/tick ne le signale autrement, d'où l'observer dédié.
    this.resizeObserver = new ResizeObserver(this.markDirty);
    this.resizeObserver.observe(this.container);
    const pane = this.chart.getDom(CANDLE_PANE_ID);
    if (pane) this.resizeObserver.observe(pane);
    // Import différé : le chemin initial ne porte que cet appel.
    void import("../data/intrabar")
      .then(({ creerClientIntrabar }) => {
        if (!this.running || this.intrabar !== null) return;
        this.intrabar = creerClientIntrabar(this.markDirty);
        this.markDirty();
      })
      .catch(() => {}); // chunk indisponible : l'ancien calcul reste, libellé « ≈ »
    this.loop();
  }

  private stop(): void {
    this.running = false;
    this.canvas.style.display = "none";
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.unsubscribeActions();
    this.unsubMarket?.();
    this.unsubMarket = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.intrabar?.dispose();
    this.intrabar = null;
    this.clearCanvas();
  }

  readonly onViewport = (): void => {
    this.markDirty();
    this.render();
  };

  private subscribeActions(): void {
    this.chart.subscribeAction(ActionType.OnScroll, this.onViewport);
    this.chart.subscribeAction(ActionType.OnZoom, this.onViewport);
    this.chart.subscribeAction(ActionType.OnVisibleRangeChange, this.onViewport);
  }

  private unsubscribeActions(): void {
    this.chart.unsubscribeAction(ActionType.OnScroll, this.onViewport);
    this.chart.unsubscribeAction(ActionType.OnZoom, this.onViewport);
    this.chart.unsubscribeAction(ActionType.OnVisibleRangeChange, this.onViewport);
  }

  private readonly loop = (): void => {
    if (this.dirty) this.render();
    this.raf = requestAnimationFrame(this.loop);
  };

  private toPx(p: Partial<Point>): PixelXY {
    return this.chart.convertToPixel(p, {
      paneId: CANDLE_PANE_ID,
      absolute: true,
    }) as PixelXY;
  }

  private clearCanvas(): void {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.clearRect(0, 0, this.container.clientWidth, this.container.clientHeight);
  }

  private render(): void {
    if (!this.running) return;
    this.dirty = false; // consommé : la prochaine frame ne refera rien tant que rien ne change.
    const ctx = this.ctx;

    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const cssW = this.container.clientWidth;
    const cssH = this.container.clientHeight;
    const bw = Math.round(cssW * dpr);
    const bh = Math.round(cssH * dpr);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
      this.canvas.style.width = `${cssW}px`;
      this.canvas.style.height = `${cssH}px`;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const main = this.chart.getSize(CANDLE_PANE_ID, DomPosition.Main);
    if (!main) return;
    const { left, top, width, height } = main;

    const market = marketStore.getState();
    const candles = market.candles;
    const range = this.chart.getVisibleRange();
    const from = Math.max(0, range.from);
    const to = Math.min(candles.length, range.to);
    if (to - from < 2) return;

    const vue = this.intrabar?.vue(market, candles, from, to);
    const vp = vue
      ? computeVolumeProfile(vue.bougies, 0, vue.bougies.length, BIN_COUNT)
      : computeVolumeProfile(candles, from, to, BIN_COUNT);
    if (vp === null) return;

    const up = lireTokenCanvas("--up", "#10b981");
    const down = lireTokenCanvas("--down", "#ef4444");
    const accent = lireTokenCanvas("--accent", "#f5c518");

    // Le pane entier inclut l'axe. Pendant le redimensionnement, sa largeur peut
    // encore être l'ancienne : ne jamais empiéter sur les prix, même une frame.
    const debut = this.chart.getSize(CANDLE_PANE_ID)?.width ?? cssW;
    const bande = cssW - debut;
    if (bande < 24) return;
    const xRight = cssW - 3;
    const legendeDessous = bande >= 110 && cssH - top - height >= 110;
    const maxBarW = bande - (legendeDessous ? 8 : 20);

    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, cssW - left, height);
    ctx.clip();
    ctx.fillStyle = lireTokenCanvas("--border", "#292d39");
    ctx.fillRect(debut, top, 1, height);

    // Bandeau Value Area (léger voile sur la zone 70 %) : conversion prix->y par
    // valeur via convertToPixel (correcte en échelle log/%, pas seulement linéaire).
    const yVAtop = this.toPx({ value: vp.vaHigh }).y;
    const yVAbot = this.toPx({ value: vp.vaLow }).y;
    if (
      yVAtop !== undefined &&
      yVAbot !== undefined &&
      Number.isFinite(yVAtop) &&
      Number.isFinite(yVAbot)
    ) {
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.045;
      ctx.fillRect(left, Math.min(yVAtop, yVAbot), width, Math.abs(yVAbot - yVAtop));
      ctx.globalAlpha = 1;
    }

    // Barres horizontales : buy (teinte up) + sell (teinte down) empilées, ancrées à droite.
    for (let b = 0; b < vp.bins.length; b++) {
      const bin = vp.bins[b];
      if (bin === undefined || bin.volume <= 0) continue;
      // Conversion par bin (borne haute/basse) : ~2×BIN_COUNT appels/frame, négligeable (cf. VPFR).
      const yTop = this.toPx({ value: bin.priceHigh }).y;
      const yBot = this.toPx({ value: bin.priceLow }).y;
      if (
        yTop === undefined ||
        yBot === undefined ||
        !Number.isFinite(yTop) ||
        !Number.isFinite(yBot)
      ) {
        continue;
      }
      const h = Math.max(1, Math.abs(yBot - yTop) - 0.5);
      const total = (bin.volume / vp.maxVol) * maxBarW;
      const buyFrac = bin.volume > 0 ? bin.buyVol / bin.volume : 0;
      const buyW = total * buyFrac;
      const sellW = total - buyW;
      const yT = Math.min(yTop, yBot);
      // sell (rouge) collé au bord droit, buy (vert) à sa gauche.
      ctx.fillStyle = down;
      ctx.globalAlpha = 0.55;
      ctx.fillRect(xRight - sellW, yT, sellW, h);
      ctx.fillStyle = up;
      ctx.fillRect(xRight - sellW - buyW, yT, buyW, h);
      ctx.globalAlpha = 1;
      // POC : liseré accent sur toute la largeur du bin.
      if (b === vp.pocIndex) {
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.9;
        ctx.fillRect(xRight - total, yT + h / 2 - 0.5, total, 1.5);
        ctx.globalAlpha = 1;
      }
    }

    ctx.restore();

    // La provenance du calcul reste dans la bande. S'il manque un sous-pane
    // pour la loger, elle longe le bord plutôt que de recouvrir les bougies.
    ctx.save();
    ctx.fillStyle = lireTokenCanvas("--text-dim", "#9ca3af");
    ctx.font = `11px ${lireTokenCanvas("--font-display", "system-ui")}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const libelle = vue?.libelle ?? "≈ réparti sur la bougie";
    if (legendeDessous) {
      let y = top + height + 6;
      ctx.fillText("Profil visible · POC", debut + 6, y, bande - 10);
      let ligne = "";
      for (const mot of libelle.split(" ")) {
        const suite = ligne ? `${ligne} ${mot}` : mot;
        if (ligne && ctx.measureText(suite).width > bande - 10) {
          ctx.fillText(ligne, debut + 6, y += 15);
          ligne = mot;
        } else ligne = suite;
      }
      ctx.fillText(ligne, debut + 6, y + 15);
    } else {
      ctx.translate(debut + 2, top + height - 4);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(libelle, 0, 0, height - 8);
    }
    ctx.restore();
  }
}
