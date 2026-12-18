/**
 * Panneau « Carnet d'ordres » (DOM) — dockable à droite, NON MODAL (pas d'overlay).
 *
 * Trois onglets, TOUS rendus en canvas impératif (refs + rAF throttlé ~15 fps) :
 *   • LADDER : échelle de prix verticale centrée sur le mid ; tailles bid/ask en barres
 *              horizontales, agrégées par pas de prix ; murs de liquidité surlignés.
 *   • DEPTH  : profondeur cumulée bid/ask en courbes d'escalier (tokens up/down).
 *   • TAPE   : time & sales défilant (heure, prix, taille, agresseur coloré ; gros
 *              trades surlignés au-delà d'un seuil configurable).
 *
 * AUCUN re-render React sur message : le carnet et les trades vivent hors React
 * (livreRef / tradesRef), peints en rAF. Seuls symbole, onglet, pas et seuil (basse
 * fréquence) passent par les stores/state. Binance UNIQUEMENT (les autres sources
 * affichent « non disponible »). Budget WS : UNE connexion à la fois — depth pour
 * LADDER/DEPTH, trades (réutilise binanceAdapter.subscribeTrades) pour la TAPE.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import type { Trade } from "@axiom/types";
import { marketStore } from "../store/market";
import { themeStore } from "../store/theme";
import { healthStore } from "../store/health";
import { domUiStore, FACTEURS_PAS, NOTIONNELS_COUT, SEUILS_GROS_TRADE } from "../store/dom-ui";
import { binanceAdapter } from "../data/binance";
import {
  agregerNiveaux,
  mediane,
  meilleursNiveaux,
  pasArrondi,
  profondeurCumulee,
  souscrireDepth,
  type NiveauAgrege,
  type Niveau,
  type OrderBook,
} from "../data/depth";
import { formatUsd } from "../lib/format";
import { lireTokensCanvas, POLICE_CANVAS, POLICE_CANVAS_MONO } from "../lib/canvasTokens";
import { coutExecution, desequilibre, profondeurAPct } from "../data/depthExecution";
import { DepthMicrostructure, MICRO_CONFIG, type MicrostructureView, type ReconstitutionView } from "../data/depthMicrostructure";
import {
  microstructureDiagnosticStore,
  retenirDiagnosticMicrostructure,
  type CoutDiagnostic,
} from "../store/microstructure-diagnostic";
import { EnTeteFenetre, Onglets, Vide } from "./ui";
import { PanneauStabiliteCarnet } from "./dom/DepthStabilityPanel";

/** Corps de lecture du carnet, plus grand que les graduations d'axes. */
const POLICE_DOM = POLICE_CANVAS.replace(/^\d+px/, "12px");
const POLICE_DOM_MONO = POLICE_CANVAS_MONO.replace(/^\d+px/, "12px");

const LECTURE_CARNET = {
  ladder: "Prix · quantité",
  depth: "Quantités cumulées par prix",
  tape: "Heure · prix · quantité",
};

/** Nombre MAX de niveaux affichés de chaque côté du mid (LADDER, fenêtre haute). */
const LADDER_ROWS = 20;
/** Hauteur de ligne plancher du ladder (px) : au-dessus de la police 12px pour
 *  éviter le télescopage des prix/tailles sur fenêtre courte (audit #8). */
const ROW_H_MIN = 13;
/** Un niveau est un « mur » si sa taille dépasse ce facteur × la médiane visible. */
const WALL_FACTOR = 4;
/** Demi-fenêtre de prix du depth chart autour du mid (±1 %). */
const DEPTH_WINDOW_PCT = 0.01;
/** Trades conservés en mémoire (tape défilante). */
const TAPE_MAX = 200;
/** Hauteur d'une ligne de la tape (px). */
const TAPE_ROW_H = 16;
/** Cadence de peinture max (~15 fps) : throttle du rAF. */
const MIN_FRAME_MS = 66;
/** Hauteur réservée au bandeau de coût (LADDER/DEPTH). */
const COUT_H = 118;
/** Mesures dynamiques + paramètres lisibles, également quand le coût est masqué. */
const MICRO_H = 166;
/** Échantillons de la sparkline de déséquilibre (1 / s, 60 s). */
const SPARK_N = 60;

// ─────────────────────────── Couleurs (tokens de thème) ───────────────────────────

type Rgb = [number, number, number];

interface Tokens {
  up: Rgb;
  down: Rgb;
  text: Rgb;
  textDim: Rgb;
  border: Rgb;
  surface: Rgb;
  bg: Rgb;
  /** Thème clair (fond lumineux) : les barres de profondeur ont besoin de plus
   *  d'opacité pour préserver la teinte bid/ask (audit #19). */
  clair: boolean;
}

/** Luminance perçue (0–1) d'une couleur RVB. */
function luminance(c: Rgb): number {
  return (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
}

/** Parse « #rrggbb » (ou « #rgb ») en composantes RVB ; gris moyen par défaut. */
function hexToRgb(hex: string): Rgb {
  const h = hex.trim().replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const int = Number.parseInt(full, 16);
  if (full.length !== 6 || Number.isNaN(int)) return [128, 128, 128];
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

/** Lit les tokens de couleur du thème courant (relu à chaque changement de thème). */
function readTokens(): Tokens {
  // Lecture mutualisée des variables CSS ; hexToRgb reste local (le canvas a
  // besoin de tuples RVB pour composer les alphas via rgba()).
  const raw = lireTokensCanvas([
    "--up",
    "--down",
    "--text",
    "--text-dim",
    "--border",
    "--surface",
    "--bg",
  ] as const);
  const bg = hexToRgb(raw["--bg"]);
  return {
    up: hexToRgb(raw["--up"]),
    down: hexToRgb(raw["--down"]),
    text: hexToRgb(raw["--text"]),
    textDim: hexToRgb(raw["--text-dim"]),
    border: hexToRgb(raw["--border"]),
    surface: hexToRgb(raw["--surface"]),
    bg,
    clair: luminance(bg) > 0.5,
  };
}

function rgbCss(c: Rgb): string {
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
function rgba(c: Rgb, a: number): string {
  return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
}

// ─────────────────────────── Formatage ───────────────────────────

/** Nombre de décimales à afficher pour un pas de prix donné. */
function decimalesPas(pas: number): number {
  if (!(pas > 0)) return 2;
  if (pas >= 1) return 0;
  return Math.min(8, Math.ceil(-Math.log10(pas)));
}

/** Décimales adaptées à la magnitude d'un prix (pour la TAPE). */
function decimalesPrix(prix: number): number {
  const abs = Math.abs(prix);
  if (abs >= 1000) return 1;
  if (abs >= 1) return 2;
  if (abs >= 0.01) return 4;
  return 6;
}

function formatPrix(prix: number, dec: number): string {
  return Number.isFinite(prix) ? prix.toFixed(dec) : "—";
}

/** Quantité (base) compacte : 12.3M / 4.56K / 1.23 / 0.0456. */
function formatQte(q: number): string {
  if (!Number.isFinite(q)) return "";
  const abs = Math.abs(q);
  if (abs >= 1_000_000) return `${(q / 1e6).toFixed(2)}M`;
  if (abs >= 1_000) return `${(q / 1e3).toFixed(2)}K`;
  if (abs >= 1) return q.toFixed(2);
  return q.toFixed(4);
}

// Notionnel USD compact : migré vers lib/format (formatUsd partagé). L'heure du
// tape reste locale (heureTape) : chemin chaud canvas, voir sa docstring.

/**
 * Heure « HH:MM:SS » construite à la main pour le canvas du tape : appelée par
 * LIGNE À CHAQUE FRAME, là où formatHeure (Intl.toLocaleTimeString) serait trop
 * coûteux. Rendu identique au format partagé (exception perf assumée).
 */
function heureTape(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// ─────────────────────────── Aides carnet ───────────────────────────

/** Convertit une Map prix→qté en tableau de niveaux bruts. */
function niveauxDepuisMap(map: Map<number, number>): Niveau[] {
  const out: Niveau[] = [];
  for (const [prix, qte] of map) out.push([prix, qte]);
  return out;
}

// ─────────────────────────── Dessin ───────────────────────────

/** Message centré (canvas vide : en attente / indisponible). */
function placeholder(ctx: CanvasRenderingContext2D, w: number, h: number, tk: Tokens, txt: string): void {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = rgbCss(tk.textDim);
  ctx.font = POLICE_DOM;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(txt, w / 2, h / 2);
}

type LigneLadder = NiveauAgrege & { cote: "bid" | "ask" };

/** LADDER : échelle verticale centrée sur le mid, barres bid/ask + murs surlignés. */
function dessinerLadder(ctx: CanvasRenderingContext2D, w: number, h: number, livre: OrderBook, pas: number, tk: Tokens): void {
  const best = meilleursNiveaux(livre);
  if (!best) return placeholder(ctx, w, h, tk, "Chargement…");

  // Nombre de niveaux par côté DÉRIVÉ de la hauteur réelle (plancher ROW_H_MIN),
  // borné par LADDER_ROWS : sur fenêtre courte on affiche moins de niveaux plutôt
  // que de tasser 40 lignes sous la police (audit #8).
  const perSide = Math.max(2, Math.min(LADDER_ROWS, Math.floor(h / 2 / ROW_H_MIN)));
  const bids = agregerNiveaux(niveauxDepuisMap(livre.bids), pas, "bid", perSide);
  const asks = agregerNiveaux(niveauxDepuisMap(livre.asks), pas, "ask", perSide);
  if (bids.length === 0 && asks.length === 0) return placeholder(ctx, w, h, tk, "Chargement…");

  ctx.clearRect(0, 0, w, h);

  // Ordre haut→bas : asks (plus haut prix en haut) puis bids.
  const rows: LigneLadder[] = [
    ...asks.map((n): LigneLadder => ({ ...n, cote: "ask" })).reverse(),
    ...bids.map((n): LigneLadder => ({ ...n, cote: "bid" })),
  ];
  const rowH = Math.min(26, h / Math.max(rows.length, 1));
  const maxQte = Math.max(1, ...rows.map((r) => r.qte));
  const med = mediane(rows.map((r) => r.qte));
  const seuilMur = med * WALL_FACTOR;

  const dec = decimalesPas(pas);
  const priceW = Math.min(96, w * 0.34);
  const barX = priceW;
  const barW = Math.max(0, w - priceW - 8);

  ctx.font = POLICE_DOM_MONO;
  ctx.textBaseline = "middle";

  rows.forEach((r, i) => {
    const y = i * rowH;
    const cy = y + rowH / 2;
    const coul = r.cote === "bid" ? tk.up : tk.down;
    const mur = med > 0 && r.qte >= seuilMur;

    const bw = (r.qte / maxQte) * barW;
    // Thème clair : barres plus opaques pour garder la teinte bid(vert)/ask(rouge)
    // sur fond pastel où 0.22 se désature en gris (audit #19).
    ctx.fillStyle = rgba(coul, mur ? (tk.clair ? 0.6 : 0.5) : tk.clair ? 0.4 : 0.22);
    ctx.fillRect(barX, y + 1, bw, rowH - 2);
    if (mur) {
      ctx.strokeStyle = rgbCss(coul);
      ctx.lineWidth = 1;
      ctx.strokeRect(barX + 0.5, y + 1.5, Math.max(0, bw - 1), rowH - 3);
    }

    ctx.fillStyle = rgbCss(coul);
    ctx.textAlign = "left";
    ctx.fillText(formatPrix(r.prix, dec), 4, cy);
    ctx.fillStyle = rgbCss(tk.text);
    ctx.textAlign = "right";
    ctx.fillText(formatQte(r.qte), w - 4, cy);
  });

  // Ligne du mid entre asks et bids + étiquette mid · spread.
  const midY = asks.length * rowH;
  ctx.strokeStyle = rgba(tk.textDim, 0.6);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, midY);
  ctx.lineTo(w, midY);
  ctx.stroke();

  const spread = best.bestAsk - best.bestBid;
  // L’écart des meilleures offres peut être inférieur au pas d’agrégation
  // des barres. À 100 000 USD, un écart de 0,02 USD s’affichait comme 0.
  const ecart = formatPrix(spread, 8).replace(/\.?0+$/, "");
  const label = `${formatPrix(best.mid, dec)} · écart ${ecart}`;
  ctx.font = `600 ${POLICE_DOM_MONO}`;
  const lw = Math.min(ctx.measureText(label).width + 12, w - 2 * Math.min(priceW, 80));
  const lx = w / 2 - lw / 2;
  ctx.fillStyle = rgba(tk.bg, 0.96);
  ctx.fillRect(lx, midY - 8, lw, 16);
  ctx.strokeStyle = rgba(tk.textDim, 0.6);
  ctx.strokeRect(lx + 0.5, midY - 7.5, lw - 1, 15);
  ctx.fillStyle = rgbCss(tk.text);
  ctx.textAlign = "center";
  ctx.fillText(label, w / 2, midY, lw - 12);
}

/** Tracé d'une courbe d'escalier de profondeur (aire fermée vers la baseline). */
function tracerMarche(
  ctx: CanvasRenderingContext2D,
  pts: { prix: number; cumul: number }[],
  xOf: (prix: number) => number,
  yOf: (cumul: number) => number,
  midX: number,
  baseY: number,
  coul: Rgb,
): void {
  const dernier = pts.at(-1);
  if (dernier === undefined) return;
  ctx.beginPath();
  ctx.moveTo(midX, baseY);
  let prevY = baseY;
  for (const pt of pts) {
    const x = xOf(pt.prix);
    ctx.lineTo(x, prevY); // horizontal jusqu'au prix
    const y = yOf(pt.cumul);
    ctx.lineTo(x, y); // vertical au nouveau cumul
    prevY = y;
  }
  ctx.lineTo(xOf(dernier.prix), baseY);
  ctx.closePath();
  ctx.fillStyle = rgba(coul, 0.18);
  ctx.fill();
  ctx.strokeStyle = rgbCss(coul);
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

/** DEPTH : profondeur cumulée bid/ask en escalier autour du mid. */
function dessinerDepth(ctx: CanvasRenderingContext2D, w: number, h: number, livre: OrderBook, tk: Tokens): void {
  const best = meilleursNiveaux(livre);
  if (!best) return placeholder(ctx, w, h, tk, "Chargement…");

  const { mid } = best;
  const pMin = mid * (1 - DEPTH_WINDOW_PCT);
  const pMax = mid * (1 + DEPTH_WINDOW_PCT);
  const bids = profondeurCumulee(niveauxDepuisMap(livre.bids), "bid").filter((p) => p.prix >= pMin);
  const asks = profondeurCumulee(niveauxDepuisMap(livre.asks), "ask").filter((p) => p.prix <= pMax);
  if (bids.length === 0 && asks.length === 0) return placeholder(ctx, w, h, tk, "Profondeur indisponible.");

  ctx.clearRect(0, 0, w, h);

  const maxCum = Math.max(1, bids.at(-1)?.cumul ?? 0, asks.at(-1)?.cumul ?? 0);
  const baseY = h - 4;
  const xOf = (prix: number) => ((prix - pMin) / (pMax - pMin)) * w;
  const yOf = (cumul: number) => baseY - (cumul / maxCum) * (h - 24);
  const midX = xOf(mid);

  tracerMarche(ctx, bids, xOf, yOf, midX, baseY, tk.up);
  tracerMarche(ctx, asks, xOf, yOf, midX, baseY, tk.down);

  // Ligne verticale du mid.
  ctx.strokeStyle = rgba(tk.textDim, 0.5);
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(midX, 0);
  ctx.lineTo(midX, baseY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Repères d'axes : bornes de prix + profondeur max.
  const dec = decimalesPas(pasArrondi(mid));
  ctx.font = POLICE_DOM_MONO;
  ctx.fillStyle = rgbCss(tk.textDim);
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText(formatPrix(pMin, dec), 4, 4);
  ctx.textAlign = "right";
  ctx.fillText(formatPrix(pMax, dec), w - 4, 4);
  ctx.textAlign = "center";
  ctx.fillText(`Σ ${formatQte(maxCum)}`, midX, 4);
}

function formatBps(v: number): string {
  const s = v >= 0 ? "+" : "−";
  return `${s}${Math.abs(v).toFixed(1)} bps`;
}

/**
 * Bandeau COÛT : 4 notionnels (achat/vente), profondeur ±0,5 %, déséquilibre I(10)
 * + sparkline 60 s. Peint en pied du canvas (hors React). Hors frais, « > carnet »
 * jamais extrapolé.
 */
function dessinerCout(
  ctx: CanvasRenderingContext2D,
  w: number,
  y0: number,
  h: number,
  livre: OrderBook,
  spark: number[],
  tk: Tokens,
): void {
  ctx.fillStyle = rgba(tk.surface, 0.96);
  ctx.fillRect(0, y0, w, h);
  ctx.strokeStyle = rgba(tk.border, 0.8);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, y0 + 0.5);
  ctx.lineTo(w, y0 + 0.5);
  ctx.stroke();

  ctx.font = POLICE_DOM_MONO;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  let y = y0 + 11;
  for (const n of NOTIONNELS_COUT) {
    const achat = coutExecution(livre, "achat", n);
    const vente = coutExecution(livre, "vente", n);
    const aTxt = !achat ? "—" : achat.couvert ? formatBps(achat.slippageBps) : "> carnet";
    const vTxt = !vente ? "—" : vente.couvert ? formatBps(vente.slippageBps) : "> carnet";
    ctx.fillStyle = rgbCss(tk.text);
    ctx.fillText(formatUsd(n), 6, y, w * 0.26 - 10);
    ctx.fillStyle = achat && achat.couvert ? rgbCss(tk.up) : rgbCss(tk.textDim);
    ctx.fillText(`achat ${aTxt}`, w * 0.26, y, w * 0.37 - 6);
    ctx.fillStyle = vente && vente.couvert ? rgbCss(tk.down) : rgbCss(tk.textDim);
    ctx.fillText(`vente ${vTxt}`, w * 0.63, y, w * 0.37 - 6);
    y += 16;
  }
  const prof = profondeurAPct(livre, 0.005);
  ctx.fillStyle = rgbCss(tk.text);
  const profTxt = prof
    ? `±0,5 % : bid ${formatUsd(prof.bidUsd)} · ask ${formatUsd(prof.askUsd)}`
    : "±0,5 % : —";
  ctx.fillText(profTxt, 6, y, w - 12);
  y += 16;
  const i = desequilibre(livre, 10);
  const iTxt = i === null ? "—" : i.toFixed(2);
  ctx.fillText(`déséquilibre I(10) ${iTxt}`, 6, y);

  // Sparkline 60 s à droite de la dernière ligne.
  const sparkW = Math.min(72, w * 0.28);
  const sparkX = w - sparkW - 6;
  const sparkY = y - 8;
  const sparkH = 14;
  if (spark.length >= 2) {
    ctx.beginPath();
    const n = spark.length;
    for (let k = 0; k < n; k++) {
      const x = sparkX + (k / (n - 1)) * sparkW;
      const v = spark[k] ?? 0;
      const yy = sparkY + sparkH * (0.5 - v * 0.5);
      if (k === 0) ctx.moveTo(x, yy);
      else ctx.lineTo(x, yy);
    }
    ctx.strokeStyle = rgbCss(tk.textDim);
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  ctx.fillStyle = rgbCss(tk.textDim);
  ctx.font = POLICE_DOM;
  const best = meilleursNiveaux(livre);
  let couverture = "—";
  if (best) {
    const bids = [...livre.bids.keys()];
    const asks = [...livre.asks.keys()];
    const lo = Math.min(...bids);
    const hi = Math.max(...asks);
    if (Number.isFinite(lo) && Number.isFinite(hi) && best.mid > 0) {
      const pct = Math.min(Math.abs(best.mid - lo), Math.abs(hi - best.mid)) / best.mid * 100;
      couverture = `±${pct.toFixed(1)} %`;
    }
  }
  ctx.fillText(`Binance spot · carnet reçu ${couverture} · descriptif, hors frais`, 6, y0 + h - 11, w - 12);
}

function dessinerMicrostructure(ctx: CanvasRenderingContext2D, w: number, y0: number, v: MicrostructureView, tk: Tokens): void {
  ctx.fillStyle = rgbCss(tk.surface);
  ctx.fillRect(0, y0, w, MICRO_H);
  ctx.strokeStyle = rgbCss(tk.border);
  ctx.beginPath(); ctx.moveTo(0, y0 + 0.5); ctx.lineTo(w, y0 + 0.5); ctx.stroke();
  ctx.font = POLICE_DOM;
  ctx.textBaseline = "middle"; ctx.textAlign = "left";
  let y = y0 + 10;
  const line = (text: string, color = tk.textDim) => {
    ctx.fillStyle = rgbCss(color); ctx.fillText(text, 6, y, w - 12); y += 16;
  };
  const c = MICRO_CONFIG;
  const ofi = v.ofi === null ? "—" : `${formatQte(v.ofi)} base / ${v.ofiNormalized?.toFixed(2) ?? "—"} × L1`;
  line(`OFI ${c.ofiWindowMs / 1000} s : ${ofi}`, tk.text);
  line(`Microprix / mid : ${v.micropriceBps === null ? "—" : formatBps(v.micropriceBps)}`, tk.text);
  line(`OFI n=${v.samples} · ${(v.durationMs / 1000).toFixed(1)} s · minimum ${c.ofiWarmupMs / 1000} s / ${c.ofiMinimum}`);
  line(`Résilience L2 · heuristique · ±${c.bandBps} bps`, tk.text);
  const sideLine = (name: string, side: ReconstitutionView) => {
    const time = side.medianMs === null ? "—" : `${(side.medianMs / 1000).toFixed(2)} s`;
    const pending = side.pendingMs === null ? `réf.${side.baselineSamples}` : `en cours ${(side.pendingMs / 1000).toFixed(1)}s`;
    line(`${name} t80 ${time} · n=${side.completed} · cens.${side.censored} · ${pending}`, tk.text);
  };
  sideLine("Bid", v.bid); sideLine("Ask", v.ask);
  line(`Retrait ≥ ${c.withdrawalFraction * 100} % en ≤ ${c.withdrawalMaxMs / 1000} s · réf. ${c.baselineMs / 1000} s / ${c.baselineMinimum} points`);
  line(`Retour à ${c.recoveryFraction * 100} % pendant ≥ ${c.recoveryHoldMs / 1000} s · censure ${c.recoveryTimeoutMs / 1000} s`);
  line(`Médiane ${c.historyMs / 60_000} min / ${c.maxEvents} évts · annulations incluses`);
  line(v.status === "en direct" ? v.resilienceStatus : v.status);
}

/** TAPE : time & sales défilant (heure, prix, taille, agresseur coloré). */
function dessinerTape(ctx: CanvasRenderingContext2D, w: number, h: number, trades: Trade[], seuil: number, tk: Tokens): void {
  if (trades.length === 0) return placeholder(ctx, w, h, tk, "Aucune transaction reçue.");
  ctx.clearRect(0, 0, w, h);

  const nRows = Math.max(1, Math.floor(h / TAPE_ROW_H));
  const recents = trades.slice(-nRows).reverse(); // plus récent en haut
  ctx.font = POLICE_DOM_MONO;
  ctx.textBaseline = "middle";
  const xPrix = w * 0.62;

  recents.forEach((t, i) => {
    const y = i * TAPE_ROW_H;
    const cy = y + TAPE_ROW_H / 2;
    const coul = t.side === "buy" ? tk.up : tk.down;
    const gros = t.price * t.qty >= seuil;
    if (gros) {
      ctx.fillStyle = rgba(coul, 0.22);
      ctx.fillRect(0, y, w, TAPE_ROW_H);
    }
    ctx.fillStyle = rgbCss(tk.textDim);
    ctx.textAlign = "left";
    ctx.fillText(heureTape(t.time), 4, cy);
    ctx.fillStyle = rgbCss(coul);
    ctx.textAlign = "right";
    ctx.fillText(formatPrix(t.price, decimalesPrix(t.price)), xPrix, cy);
    ctx.fillStyle = gros ? rgbCss(tk.text) : rgbCss(coul);
    ctx.fillText(formatQte(t.qty), w - 4, cy);
  });
}

function coutTexte(c: CoutDiagnostic, cote: "achat" | "vente"): string {
  const bps = cote === "achat" ? c.achatBps : c.venteBps;
  const couvert = cote === "achat" ? c.achatCouvert : c.venteCouvert;
  if (bps === null) return "—";
  return couvert ? formatBps(bps) : "> carnet";
}

function heureDiagnostic(ms: number): string {
  return new Date(ms).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

/** Diagnostic lent partagé : monté dans DOM et EQS, collecteur ref-counté. */
export function PanneauDiagnosticMicrostructure({ reglages = true }: { reglages?: boolean }) {
  const config = useStore(microstructureDiagnosticStore, (s) => s.config);
  const vue = useStore(microstructureDiagnosticStore, (s) => s.vue);
  const setConfig = useStore(microstructureDiagnosticStore, (s) => s.setConfig);
  const reset = useStore(microstructureDiagnosticStore, (s) => s.reset);

  useEffect(() => retenirDiagnosticMicrostructure(), []);

  const lecture = vue.diagnostic;
  const variation = (v: number | null, unite: string) =>
    v === null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)} ${unite}`;
  return (
    <section className="space-y-1.5 border-b border-border bg-bg px-3 py-2 text-[10px] text-text-dim">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-text">Prix / OI / CVD · {vue.symbole}</span>
        <span className={lecture?.qualite === "complet" ? "text-up" : "text-warn"}>
          {lecture?.qualite === "complet" ? "qualité complète" : "qualité incomplète"}
        </span>
        <span>{vue.statut}</span>
        <span className="ml-auto tabular-nums">
          {vue.persistance.confirme ? "confirmé" : "en attente"} {(vue.persistance.persistanceMs / 1000).toFixed(0)} s
        </span>
        <button type="button" className="rounded border border-border px-1.5 py-0.5 hover:text-text" onClick={reset}>
          Reset
        </button>
      </div>
      <div className="grid grid-cols-3 gap-1 tabular-nums">
        <span>Prix {variation(lecture?.prix.variation ?? null, "%")}</span>
        <span>OI qté {variation(lecture?.oi.variation ?? null, "%")}</span>
        <span>CVD {variation(lecture?.cvd.variation ?? null, "base")}</span>
        <span>couv. {lecture ? `${(lecture.prix.couverture * 100).toFixed(0)} % · n=${lecture.prix.observations}` : "—"}</span>
        <span>couv. {lecture ? `${(lecture.oi.couverture * 100).toFixed(0)} % · n=${lecture.oi.observations}` : "—"}</span>
        <span>couv. {lecture ? `${(lecture.cvd.couverture * 100).toFixed(0)} % · n=${lecture.cvd.observations}` : "—"}</span>
      </div>
      <div className="tabular-nums">
        Bornes communes : {lecture?.bornesCommunes
          ? `${heureDiagnostic(lecture.bornesCommunes.debut)}–${heureDiagnostic(lecture.bornesCommunes.fin)}`
          : "indisponibles"}
      </div>
      {reglages && (
        <div className="flex flex-wrap items-center gap-1.5">
          <label>Fenêtre <select className="rounded border border-border bg-surface px-1" value={config.fenetreMs} onChange={(e) => setConfig({ fenetreMs: Number(e.target.value) })}>
            <option value={30 * 60_000}>30 min</option><option value={60 * 60_000}>1 h</option><option value={4 * 60 * 60_000}>4 h</option>
          </select></label>
          <label>prix ±<input className="w-12 rounded border border-border bg-surface px-1" type="number" step="0.1" value={config.seuilPrixPct} onChange={(e) => setConfig({ seuilPrixPct: Number(e.target.value) })} />%</label>
          <label>OI ±<input className="w-12 rounded border border-border bg-surface px-1" type="number" step="0.1" value={config.seuilOiPct} onChange={(e) => setConfig({ seuilOiPct: Number(e.target.value) })} />%</label>
          <label>CVD ±<input className="w-14 rounded border border-border bg-surface px-1" type="number" step="1" value={config.seuilCvdBase} onChange={(e) => setConfig({ seuilCvdBase: Number(e.target.value) })} /> base</label>
          <label>n min <input className="w-11 rounded border border-border bg-surface px-1" type="number" min="2" value={config.minimumObservations} onChange={(e) => setConfig({ minimumObservations: Number(e.target.value) })} /></label>
          <label>couv. <input className="w-12 rounded border border-border bg-surface px-1" type="number" min="50" max="100" value={Math.round(config.couvertureMin * 100)} onChange={(e) => setConfig({ couvertureMin: Number(e.target.value) / 100 })} />%</label>
          <label>persistance <select className="rounded border border-border bg-surface px-1" value={config.persistanceMs} onChange={(e) => setConfig({ persistanceMs: Number(e.target.value) })}>
            <option value={0}>0</option><option value={60_000}>1 min</option><option value={120_000}>2 min</option><option value={300_000}>5 min</option>
          </select></label>
          <label>reset trou <select className="rounded border border-border bg-surface px-1" value={config.trouResetMs} onChange={(e) => setConfig({ trouResetMs: Number(e.target.value) })}>
            <option value={5 * 60_000}>5 min</option><option value={10 * 60_000}>10 min</option><option value={15 * 60_000}>15 min</option><option value={30 * 60_000}>30 min</option>
          </select></label>
        </div>
      )}
      <div className="flex flex-wrap gap-x-3 tabular-nums">
        {vue.couts.length === 0 ? <span>Coût d’exécution : carnet en synchronisation</span> : vue.couts.map((c) => (
          <span key={c.notionnelUsd}>{formatUsd(c.notionnelUsd)} : achat {coutTexte(c, "achat")} · vente {coutTexte(c, "vente")}</span>
        ))}
      </div>
      <p>
        {vue.provenance.prix} · {vue.provenance.oi} · {vue.provenance.cvd}. Spot et perp sont des instruments distincts ; absence ≠ 0. Coûts descriptifs hors frais.
      </p>
    </section>
  );
}

// ─────────────────────────── Composant ───────────────────────────

export function DomWindow() {
  const open = useStore(domUiStore, (s) => s.open);
  const tab = useStore(domUiStore, (s) => s.tab);
  const setTab = useStore(domUiStore, (s) => s.setTab);
  const facteurPas = useStore(domUiStore, (s) => s.facteurPas);
  const setFacteurPas = useStore(domUiStore, (s) => s.setFacteurPas);
  const seuilGrosTrade = useStore(domUiStore, (s) => s.seuilGrosTrade);
  const setSeuilGrosTrade = useStore(domUiStore, (s) => s.setSeuilGrosTrade);
  const coutVisible = useStore(domUiStore, (s) => s.coutVisible);
  const toggleCout = useStore(domUiStore, (s) => s.toggleCout);
  const exchange = useStore(marketStore, (s) => s.exchange);
  const symbol = useStore(marketStore, (s) => s.symbol);
  const themeId = useStore(themeStore, (s) => s.theme); // redessine au changement de thème

  const isBinance = exchange === "binance";

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const livreRef = useRef<OrderBook | null>(null);
  const microRef = useRef(new DepthMicrostructure());
  const tradesRef = useRef<Trade[]>([]);
  const sparkRef = useRef<number[]>([]);
  const lastSparkRef = useRef<number>(0);
  const sizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const paintRef = useRef<() => void>(() => {});
  const rafRef = useRef<number>(0);
  const lastPaintRef = useRef<number>(0);
  const [sizeTick, setSizeTick] = useState(0);

  // Peinture throttlée à ~15 fps (hors state React) : re-planifie le rAF tant que la
  // trame minimale n'est pas écoulée ; ne tourne que lorsqu'une donnée arrive.
  const scheduleRepaint = useCallback(() => {
    if (rafRef.current) return;
    const run = () => {
      const now = performance.now();
      if (now - lastPaintRef.current < MIN_FRAME_MS) {
        rafRef.current = requestAnimationFrame(run);
        return;
      }
      rafRef.current = 0;
      lastPaintRef.current = now;
      paintRef.current();
    };
    rafRef.current = requestAnimationFrame(run);
  }, []);

  // — Souscription DEPTH (onglets LADDER/DEPTH) : UNE connexion @depth@100ms. —
  useEffect(() => {
    if (!open || !isBinance || (tab !== "ladder" && tab !== "depth")) return;
    const reset = () => {
      livreRef.current = null;
      microRef.current.reset();
      sparkRef.current = [];
      lastSparkRef.current = 0;
      scheduleRepaint();
    };
    reset();
    const unsubHealth = healthStore.subscribe((state, previous) => {
      const etat = state.sources["binance:depth"]?.etat;
      if (etat !== previous.sources["binance:depth"]?.etat && etat !== "connected") reset();
    });
    const unsub = souscrireDepth(symbol, (livre) => {
      livreRef.current = livre;
      microRef.current.observe(livre, performance.now());
      scheduleRepaint();
    }, reset);
    // Rafraîchit l'âge même si le flux ne parle plus ; aucun state React sur tick.
    const timer = setInterval(scheduleRepaint, 1000);
    return () => {
      clearInterval(timer);
      unsubHealth();
      unsub();
      reset();
    };
  }, [open, isBinance, tab, symbol, scheduleRepaint]);

  // — Souscription TRADES (onglet TAPE) : réutilise binanceAdapter.subscribeTrades. —
  useEffect(() => {
    if (!open || !isBinance || tab !== "tape") return;
    tradesRef.current = [];
    const unsub = binanceAdapter.subscribeTrades(symbol, (t) => {
      const arr = tradesRef.current;
      arr.push(t);
      if (arr.length > TAPE_MAX) arr.splice(0, arr.length - TAPE_MAX);
      scheduleRepaint();
    });
    return () => {
      unsub();
      tradesRef.current = [];
    };
  }, [open, isBinance, tab, symbol, scheduleRepaint]);

  // — (Re)dimensionnement du canvas suivant son conteneur. —
  useEffect(() => {
    if (!open) return;
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const rect = el.getBoundingClientRect();
      sizeRef.current = { w: rect.width, h: rect.height };
      setSizeTick((n) => n + 1);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, tab, isBinance]);

  // — Configuration du canvas + définition de la peinture (onglet / taille / thème / réglages). —
  useEffect(() => {
    if (!open || !isBinance) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { w, h } = sizeRef.current;
    if (w <= 0 || h <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const tk = readTokens();

    const paint = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const livre = livreRef.current;
      if (tab === "tape") {
        dessinerTape(ctx, w, h, tradesRef.current, seuilGrosTrade, tk);
      } else if (!livre) {
        placeholder(ctx, w, Math.max(0, h - MICRO_H), tk, "Synchronisation du carnet…");
        dessinerMicrostructure(ctx, w, Math.max(0, h - MICRO_H), microRef.current.view(performance.now()), tk);
      } else if (tab === "ladder" || tab === "depth") {
        const afficherCout = coutVisible;
        const hChart = Math.max(0, h - MICRO_H - (afficherCout ? COUT_H : 0));
        if (tab === "ladder") {
          const pas = pasArrondi(meilleursNiveaux(livre)?.mid ?? 0) * facteurPas;
          dessinerLadder(ctx, w, hChart, livre, pas, tk);
        } else {
          dessinerDepth(ctx, w, hChart, livre, tk);
        }
        const now = performance.now();
        if (now - lastSparkRef.current >= 1000) {
          lastSparkRef.current = now;
          const i = desequilibre(livre, 10);
          if (i !== null) {
            const arr = sparkRef.current;
            arr.push(i);
            if (arr.length > SPARK_N) arr.splice(0, arr.length - SPARK_N);
          }
        }
        if (afficherCout) dessinerCout(ctx, w, hChart, COUT_H, livre, sparkRef.current, tk);
        dessinerMicrostructure(ctx, w, h - MICRO_H, microRef.current.view(now), tk);
      }
    };
    paintRef.current = paint;
    paint();
  }, [open, isBinance, tab, sizeTick, themeId, facteurPas, seuilGrosTrade, symbol, coutVisible]);

  // Nettoyage du rAF au démontage.
  useEffect(() => () => {
    cancelAnimationFrame(rafRef.current);
    // StrictMode remonte les effets : une trame annulée n'est plus « en attente ».
    rafRef.current = 0;
  }, []);

  return (
    // Panneau dockable à droite, NON MODAL (cf. DerivativesWindow). z-40.
    <>
      {/* En-tête standard ; la croix de fermeture est fournie par le chrome FloatingWindow. */}
      <EnTeteFenetre
        mnemo="DOM"
        titre="Carnet d'ordres"
        sousTitre={isBinance ? `${symbol} · Binance · ${LECTURE_CARNET[tab]}` : "Binance uniquement"}
      />

      <Onglets
        options={[
          { id: "ladder", label: "Prix" },
          { id: "depth", label: "Profondeur" },
          { id: "tape", label: "Transactions" },
        ] as const}
        actif={tab}
        onChange={setTab}
      />

      {/* Réglages contextuels : pas d'agrégation (ladder/depth) ou seuil gros trade (tape). */}
      {isBinance && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-3 py-1.5 text-[11px] text-text-dim">
          {tab === "tape" ? (
            <>
              <span className="mr-1">Transaction &gt;</span>
              {SEUILS_GROS_TRADE.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSeuilGrosTrade(s)}
                  aria-pressed={seuilGrosTrade === s}
                  className={`rounded border px-1.5 py-0.5 tabular-nums transition ${
                    seuilGrosTrade === s ? "border-border bg-bg text-text" : "border-border hover:text-text"
                  }`}
                >
                  {formatUsd(s)}
                </button>
              ))}
            </>
          ) : (
            <>
              <span className="mr-1">Pas ×</span>
              {FACTEURS_PAS.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFacteurPas(f)}
                  aria-pressed={facteurPas === f}
                  className={`rounded border px-1.5 py-0.5 tabular-nums transition ${
                    facteurPas === f ? "border-border bg-bg text-text" : "border-border hover:text-text"
                  }`}
                >
                  {f}
                </button>
              ))}
              <button
                type="button"
                onClick={toggleCout}
                aria-pressed={coutVisible}
                className={`ml-auto rounded border px-1.5 py-0.5 transition ${
                  coutVisible ? "border-border bg-bg text-text" : "border-border hover:text-text"
                }`}
              >
                Coût
              </button>
            </>
          )}
        </div>
      )}

      {/* Un seul défilement pour le carnet et les diagnostics. La hauteur minimale
          laisse de la place aux prix même avec les deux bandeaux de mesures. */}
      <div ref={containerRef} className={isBinance ? "relative min-h-[392px] flex-1" : "shrink-0"}>
        {isBinance ? (
          <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
        ) : (
          <div className="px-4 py-3">
            <Vide>
              Carnet d'ordres non disponible pour cette source. Les prix, la profondeur et les
              transactions sont réservés à Binance.
            </Vide>
          </div>
        )}
      </div>
      {isBinance && tab !== "tape" && (
        <section className="space-y-1 border-b border-border px-3 py-2 text-text-dim">
          {coutVisible && (
            <p>
              <strong>Coût hors frais.</strong> L’écart au milieu de la fourchette est exprimé en points de base
              (bps). Un point vaut 0,01 %. « &gt; carnet » indique un volume insuffisant dans le carnet reçu.
            </p>
          )}
          <p>
            <strong>OFI.</strong> Aux meilleurs prix, un flux net positif traduit une pression à l’achat,
            un flux négatif une pression à la vente.
          </p>
          <p>
            <strong>t80.</strong> Temps médian de retour à 80 % de la profondeur initiale dans une bande de
            prix fixe après un retrait.
          </p>
        </section>
      )}
      <PanneauDiagnosticMicrostructure />
      {isBinance && <PanneauStabiliteCarnet />}
    </>
  );
}
