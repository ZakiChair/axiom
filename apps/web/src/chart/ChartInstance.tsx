/**
 * ChartInstance — UNE instance KLineChart autonome (Phase 4, multi-chart).
 *
 * Généralise l'ancien `Chart` en composant réutilisable par slot de grille :
 *  - buffer/symbole/TF/source PROPRES (store marché injecté = global pour le slot
 *    MAÎTRE, local pour les secondaires) ;
 *  - rôle « master » : jeu COMPLET de contrôleurs branchés sur les stores GLOBAUX
 *    (indicateurs, compare, volume profile, revenus, macro, dérivés, orderflow…) —
 *    comportement IDENTIQUE au mono-chart d'avant ;
 *  - rôle « secondary » : jeu LÉGER (bougies + indicateurs partagés + dessin + thème),
 *    SANS les sous-panes lourds (compare/vp/revenue/macro/deriv) ;
 *  - ORDERFLOW réservé au slot FOCUS (contrainte perf roadmap 4.1) : le footprint/CVD
 *    ne tourne que sur le slot focus, quel qu'il soit, et lit SON buffer (store injecté) ;
 *  - ticks WS COALESCÉS par rAF (~10 upd/s) sur le chemin store→chart, flush immédiat
 *    à la clôture d'une bougie (finalisation exacte) ;
 *  - crosshair SYNCHRONISÉ par timestamp entre slots (léger, canvas dédié).
 *
 * Flux inchangé (par instance) : backfill REST → applyNewData, puis WS → updateData
 * IMPÉRATIF (aucun re-render React sur tick). API KLineChart v9.8.x confirmée.
 */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  dispose,
  init,
  ActionType,
  CandleType,
  DomPosition,
  LineType,
  LoadDataType,
  TooltipShowRule,
  YAxisType,
} from "klinecharts";
import type { Chart as KLineChartInstance, Crosshair, KLineData } from "klinecharts";
import { createStore } from "zustand/vanilla";
import { useStore } from "zustand";
import type { Candle, ExchangeId, Timeframe, Unsubscribe } from "@axiom/types";
import { getAdapter, supportedTimeframesFor } from "../data/adapters";
import { fetchMarketCatalog, resolveMarketCandidatesProgressifs } from "../data/marketRouting";
import { PLAFOND_BOUGIES_GRAPHE } from "../data/profondeurHistorique";
import { fetchKlinesTwelveData } from "../data/twelvedata";
import { chargerAuCreneau, chargerAvecRepli, chargerPageAncienne, type MarcheCharge } from "./routageMarche";
import { prepareResyncApply } from "../data/resync";
import { dataLoadErrorMessage } from "./dataLoadErrorMessage";
import { adaptateurReplayActif } from "../data/replayFeed";
import { estSerieEnPourcentage, estSymboleCapitalisation } from "../data/mcap";
import { parseSyntheticSymbol } from "../data/synthetic";
import { replayStore } from "../store/replay";
import {
  isMarketDataReady,
  marketIdentity,
  sameMarketIdentity,
  type MarketDataLoadState,
  type MarketIdentity,
  type MarketStore,
} from "../store/market";
import { indicatorsStore } from "../store/indicators";
import { orderflowStore } from "../store/orderflow";
import { compareStore } from "../store/compare";
import { volumeProfileStore } from "../store/volumeProfile";
import { revenueStore } from "../store/revenue";
import { macroOverlayStore } from "../store/macro-overlays";
import { macroHistoryStore } from "../store/macroHistory";
import { themeStore } from "../store/theme";
import { chartStyleStore, type ChartMode } from "../store/chartStyle";
import { chartLayoutStore, visibleSlotCount } from "../store/chart-layout";
import { refSymbolStore } from "../store/refSymbol";
import { ccdataKeyStore } from "../store/ccdata";
import { getIndicator } from "@axiom/indicators";
import { ChartIndicators, axiomPaneId, formatGrandNombre } from "./indicators";
import { instancePourY } from "./paneSousCurseur";
import { estReglable } from "./legendeReglable";
import { indicatorMenuUiStore } from "../store/indicator-menu-ui";
import { PaneHeaders } from "./paneHeaders";
import { OverlayLegend } from "./overlayLegend";
import type { OrderflowController } from "./orderflow";
import { CompareController } from "./compare";
import { VolumeProfileController } from "./volumeProfile";

/** Débit max des mises à jour de rendu déclenchées par le flux live (~10 upd/s). */
const TICK_MIN_INTERVAL_MS = 100;
// Contrôleur de heatmap des liquidations : TYPE seulement ici — la classe est chargée à
// la PREMIÈRE ACTIVATION (import() dynamique). Le chunk d'entrée n'embarque plus ~25 ko
// de heatmap pour une couche éteinte par défaut (budget JS initial, cf. scripts/verifier-budget-build.mjs).
import type { LiquidationHeatController } from "./liquidationHeat";
import { liqMarksStore } from "./liquidationMarkers";
import { profilPrixHlStore } from "../store/profilPrixHl";
import { pousserToast } from "../store/toasts";
import type { ProfilPrixHlController } from "./profilPrixHl";
import { liqEstStore } from "./liquidationEstimates";
import { hlLiqStore } from "../data/hyperliquidLiq";
// Heatmap du carnet (BOOK) : même découpage que la heatmap des liquidations — seul le store
// de bascule est chargé au démarrage, le module (échantillonnage + contrôleur, data/depth,
// rampesHeat) arrive par import() à la première activation.
import type { DepthHeatController } from "./depthHeat";
import { depthHeatStore } from "./depthHeatBascule";
import { NiveauxLignesController, type LigneNiveau } from "./niveauxLignes";
import { distOverlayStore, fournisseurDistLignes } from "./distLignes";
import { paperOverlayStore, fournisseurPaperLignes } from "./paperLignes";
import { creerFournisseurNiveauxSlot, niveauxOverlaysStore, overlaysNiveauxActifs, type NiveauxOverlaysState } from "./niveauxOverlays";
import { RevenueController } from "./revenue";
import { MacroController } from "./macro";
import { DerivativesChartController } from "./derivatives";
import { bindChart, unbindChart, setFocusChart, redrawFibOverlays, restoreDrawings, purgeChartDrawings } from "./drawing";
import { declarerMarcheVpfr } from "./volumeRangeOverlay";
import { fibStore } from "./fibonacci";
import { createRafThrottle, type RafThrottle } from "./rafThrottle";
import { bindPriceAlertMenu, type PriceAlertMarket } from "./priceAlertMenu";
import { offreSousReticule, suivreAlertes } from "./alerteZone";
import { alertsStore } from "../store/alerts";
import { cleMarcheGraphe, indicateursExtension, publierExtension, RELANCE_EXTENSION_MS, surIndicateursAlertes } from "../alerts/amorceGraphe";
import { MeasureTool } from "./measureTool";
import { bougieSousReticule, CandleReadout } from "./candleReadout";
import { useClotures } from "../components/useClotures";
import { SymbolBanner } from "../components/SymbolBanner";
import { lireTokenCanvas, rgbaTokenCanvas } from "../lib/canvasTokens";
import { useMobileLayout } from "../hooks/useMobileLayout";

/** Type d'échelle de l'axe prix (miroir de YAxisType klinecharts). */
export type PriceScaleType = "normal" | "log" | "percentage";

export interface PriceScaleState {
  /** Échelle courante de l'axe prix : linéaire / logarithmique / pourcentage. */
  type: PriceScaleType;
  setType: (type: PriceScaleType) => void;
}

/**
 * Store d'échelle de l'axe prix — Zustand VANILLA (hors render-loop). Réglé par la
 * Toolbar, lu par CHAQUE instance (setStyles + footprint orderflow). Partagé par tous
 * les slots (échelle commune). Co-localisé ici pour éviter un import circulaire.
 */
export const priceScaleStore = createStore<PriceScaleState>((set) => ({
  type: "normal",
  setType: (type) => set({ type }),
}));

/**
 * Crosshair partagé entre slots (Phase 4) — Zustand VANILLA. Le slot survolé publie le
 * timestamp pointé ; les AUTRES slots tracent une ligne verticale à ce timestamp
 * (convertToPixel). `source` = slot émetteur (évite de se re-tracer soi-même).
 */
export interface CrosshairSyncState {
  time: number | null;
  source: number;
}
export const crosshairSyncStore = createStore<CrosshairSyncState>(() => ({
  time: null,
  source: -1,
}));

/** Mappe l'échelle du store vers l'enum YAxisType attendu par `setStyles` de KLineChart. */
const Y_AXIS_TYPE: Record<PriceScaleType, YAxisType> = {
  normal: YAxisType.Normal,
  log: YAxisType.Log,
  percentage: YAxisType.Percentage,
};

const MOBILE_AXIS_BREAKPOINT_PX = 640;
const MOBILE_X_AXIS_SIZE_PX = 28;
const MOBILE_Y_AXIS_SIZE_PX = 80;
/**
 * Plancher (px) de l'ordonnée de l'infobulle d'indicateur du pane des prix : sa valeur tant que
 * rien n'est mesuré, et sous un en-tête plus court (vue secondaire d'une grille au bureau).
 */
const HAUT_INFOBULLE_MIN_PX = 36;

/**
 * Ordonnée (px, dans le pane des prix) de la première rangée de l'infobulle d'indicateur, au
 * téléphone comme au bureau : 2 px sous le bas RÉEL de l'en-tête du slot, jamais au-dessus du
 * plancher. Ordonnées comptées depuis le haut du pane : `basEntete`, bas de l'en-tête ;
 * `basReplie`, bas de sa part toujours affichée (le haut du panneau « Détails » quand il est
 * ouvert, sinon `basEntete`). « Détails » fermé, le résultat ne lit donc pas la hauteur du pane.
 * Ouvert, l'infobulle suit le panneau tant qu'il tient dans le tiers haut du pane (le compte à
 * rebours de clôture y est : les deux se lisent ensemble) ; au-delà elle s'arrête à ce tiers
 * plutôt que de descendre au milieu des bougies, sans jamais remonter sous la part repliée.
 * Mesure non finie → plancher. PURE.
 */
export function hautInfobullePrix(basReplie: number, basEntete: number, hauteurPane: number): number {
  if (!Number.isFinite(basReplie) || !Number.isFinite(basEntete) || !Number.isFinite(hauteurPane)) return HAUT_INFOBULLE_MIN_PX;
  const sous = (bas: number): number => Math.ceil(bas) + 2;
  return Math.max(HAUT_INFOBULLE_MIN_PX, sous(basReplie), Math.min(sous(basEntete), Math.floor(hauteurPane / 3)));
}

function applyResponsiveAxisStyles(chart: KLineChartInstance, viewportWidth: number, hautInfobulle: number): void {
  const mobile = viewportWidth < MOBILE_AXIS_BREAKPOINT_PX;
  chart.setStyles({
    candle: { tooltip: { offsetTop: hautInfobulle } },
    xAxis: { size: mobile ? MOBILE_X_AXIS_SIZE_PX : "auto", tickText: { size: 12 } },
    yAxis: { size: mobile ? MOBILE_Y_AXIS_SIZE_PX : "auto", tickText: { size: 12 } },
  });
}

/** Pane prix (id par défaut KLineChart, vérifié dans le bundle v9.8.x). */
const CANDLE_PANE_ID = "candle_pane";
/** Nombre de bougies récupérées par page d'historique (scroll gauche). */
const PAGINATION_LIMIT = 500;
const PAGINATION_MCAP_LIMIT = 10_000;
const PAGINATION_MCAP_RATIO_LIMIT = 1_000;
const PAGINATION_MCAP_MAX_CANDLES = 150_000;
/** Dominance STABLE.D (« 9.53 ») : 2 décimales au lieu des 4 dérivées de la magnitude. */
const DECIMALES_SERIE_POURCENTAGE = 2;

const JOUR_MS = 86_400_000;
/**
 * Définitions SESSIONNÉES (jour UTC) -> profondeur d'historique requise, en
 * jours : 0 = la session courante suffit (VWAP et ses bandes cumulent depuis
 * minuit), 1 = il faut AUSSI la veille entière (les pivots lisent ses H/L/C).
 * Sans elles, le backfill de 500 bougies démarre en milieu de journée et le
 * cumul/les extents sont faux (cf. utils-session.ts, `partiel`).
 */
const PROFONDEUR_SESSION: Record<string, number> = {
  vwap: 0,
  vwapBands: 0,
  pivotStandard: 1,
  pivotCamarilla: 1,
  pivotDemark: 1,
  pivotFibonacci: 1,
  pivotWoodie: 1,
};
/**
 * Plafond de pages d'une extension, borne défensive. Cas qui le dimensionnent : 2 jours en
 * 1 min = 6 pages de 500 ; amorce de 1 500 bougies (AXIS) depuis un backfill de 500 =
 * 2 pages ; amorce de 3 000 (AXIS S/R) = 5 pages de 500, 9 d'une source plafonnée à 300.
 */
const MAX_PAGES_SESSION = 10;

/**
 * Minuit UTC jusqu'auquel le backfill doit remonter pour que les définitions
 * sessionnées ACTIVES lisent des sessions entières. `undefined` = aucune n'est
 * active, donc rien de plus à charger (le coût réseau reste celui d'avant).
 * La référence est l'horloge des BOUGIES (`dernierTime`), pas celle de la machine.
 */
export function cibleSessionUTC(defIds: string[], dernierTime: number): number | undefined {
  let profondeur = -1;
  for (const id of defIds) {
    const p = PROFONDEUR_SESSION[id];
    if (p !== undefined && p > profondeur) profondeur = p;
  }
  if (profondeur < 0) return undefined;
  return (Math.floor(dernierTime / JOUR_MS) - profondeur) * JOUR_MS;
}

/**
 * Plus grande amorce (`IndicatorDef.amorceBougies`) déclarée par les définitions
 * ACTIVES : nombre de bougies que le buffer doit compter pour que leurs signaux
 * soient ceux d'une série longue (AXIS : 1 500, mesure du 9 octobre 2026 — sur le
 * backfill de 500, 60 % des fenêtres montraient un signal faux ou manquant).
 * `undefined` = aucune n'en déclare, rien de plus à charger. Compte en BOUGIES,
 * pas en temps : exact même sur une série à trous (actions, forex).
 */
export function amorceMinimale(defIds: string[]): number | undefined {
  let bougies: number | undefined;
  for (const id of defIds) {
    const a = getIndicator(id)?.amorceBougies;
    if (a !== undefined && a > 0 && (bougies === undefined || a > bougies)) bougies = a;
  }
  return bougies;
}

/**
 * Taille de page de l'amorce : les bougies qui manquent pour atteindre `bougiesMin`,
 * plafonnées à `limitePage`. 0 = aucune amorce exigée ou buffer déjà assez long.
 */
export function limitePageAmorce(nombre: number, bougiesMin: number | undefined, limitePage: number): number {
  if (bougiesMin === undefined || nombre >= bougiesMin) return 0;
  return Math.min(limitePage, bougiesMin - nombre);
}

/**
 * Pas moyen entre bougies du buffer (ms), tel que la SOURCE le rend — plus fiable
 * qu'une table de timeframes, et exact sur une série régulière. 0 quand le buffer
 * n'a pas au moins deux bougies (pas de pas mesurable, donc pas d'extension).
 */
export function pasBougiesMs(candles: Candle[]): number {
  const premier = candles[0];
  const dernier = candles[candles.length - 1];
  if (premier === undefined || dernier === undefined || candles.length < 2) return 0;
  return (dernier.time - premier.time) / (candles.length - 1);
}

/**
 * Taille de page de l'extension : le NÉCESSAIRE pour combler l'écart entre la
 * plus ancienne bougie du buffer et `cible`, plafonné à `limitePage`. 0 = la
 * cible est déjà couverte (ou le timeframe est inconnu) — on ne demande rien.
 */
export function limitePageSession(
  premierTime: number,
  cible: number,
  tfMs: number,
  limitePage: number,
): number {
  if (tfMs <= 0 || premierTime <= cible) return 0;
  return Math.min(limitePage, Math.ceil((premierTime - cible) / tfMs));
}

/**
 * Vrai si une définition active exige plus d'historique que le buffer : une session
 * entière plus ancienne que sa première bougie (`cibleSessionUTC`) ou une amorce plus
 * longue que son nombre de bougies (`amorceMinimale`).
 */
export function doitEtendreHistorique(
  defIds: string[],
  premierTime: number,
  dernierTime: number,
  nombre: number,
): boolean {
  const cible = cibleSessionUTC(defIds, dernierTime);
  if (cible !== undefined && premierTime > cible) return true;
  const amorce = amorceMinimale(defIds);
  return amorce !== undefined && nombre < amorce;
}

/** Une pagination concurrente peut avoir préfixé le buffer pendant la requête. */
export function bougiesAvantBuffer(fetched: Candle[], buffer: Candle[], avantTime: number): Candle[] {
  const borne = Math.min(avantTime, buffer[0]?.time ?? avantTime);
  // Le buffer contient déjà une bougie plus récente : la queue d'une page historique
  // (Twelve Data la marque ouverte par défaut) est donc clôturée. Ne pas muter le cache.
  return fetched.filter((c) => c.time < borne).map((c) => c.closed === true ? c : { ...c, closed: true });
}

export interface ParamsExtensionSession {
  /** Temps d'ouverture à atteindre (sessions entières) ; absent = aucune contrainte de date. */
  cible?: number;
  tfMs: number;
  limitePage: number;
  maxPages?: number;
  /** Nombre minimal de bougies (amorce) ; absent = aucune contrainte de nombre. */
  bougiesMin?: number;
  lirePremierTime: () => number | undefined;
  /** Nombre de bougies du buffer, lu à chaque page ; requis avec `bougiesMin`. */
  lireNombre?: () => number;
  chargerPlusAncien: (avantTime: number, limit: number) => Promise<number>;
  estAnnule?: () => boolean;
}

/**
 * Boucle d'extension : pages successives jusqu'à la cible de date ET au nombre de
 * bougies demandés, 0 requête si le buffer les couvre déjà. S'arrête aussi si
 * `estAnnule` (identité/révision invalidée) ou si la source est à sec.
 */
export async function etendreSessionJusqua(params: ParamsExtensionSession): Promise<number> {
  const maxPages = params.maxPages ?? MAX_PAGES_SESSION;
  let pages = 0;
  for (let page = 0; page < maxPages; page++) {
    if (params.estAnnule?.()) return pages;
    const premierTime = params.lirePremierTime();
    if (premierTime === undefined) return pages;
    const nombre = params.lireNombre?.();
    const limit = Math.max(
      params.cible === undefined ? 0 : limitePageSession(premierTime, params.cible, params.tfMs, params.limitePage),
      nombre === undefined ? 0 : limitePageAmorce(nombre, params.bougiesMin, params.limitePage),
    );
    if (limit === 0) return pages;
    const recus = await params.chargerPlusAncien(premierTime, limit);
    pages += 1;
    if (recus === 0) {
      const nouveauPremier = params.lirePremierTime();
      // Une page déjà ajoutée par le scroll est redondante, pas une fin d'historique.
      if (nouveauPremier === undefined || nouveauPremier >= premierTime) return pages;
    }
  }
  return pages;
}

/** Kraken ignore `endTime` (~720 bougies) : une page demandée et vide = plafond atteint. */
export function doitSignalerLimiteKraken(
  exchange: ExchangeId,
  limitDemandee: number,
  olderRecus: number,
): boolean {
  return exchange === "kraken" && limitDemandee > 0 && olderRecus === 0;
}

export const MESSAGE_LIMITE_KRAKEN = "Historique Kraken limité à ~500 bougies";

export interface ParamsOrdonnanceurExtension {
  estAnnule: () => boolean;
  peutLancer: () => boolean;
  executer: () => Promise<void>;
}

/**
 * File d'attente d'une extension à la fois (VWAP puis pivots) : un second
 * `demander` pendant l'exécution est rejoué après, sauf identité/révision
 * invalidée.
 */
export function creerOrdonnanceurExtension(params: ParamsOrdonnanceurExtension): {
  demander: () => void;
} {
  let enCours = false;
  let enAttente = false;
  const demander = (): void => {
    if (params.estAnnule()) return;
    if (enCours) {
      enAttente = true;
      return;
    }
    if (!params.peutLancer()) return;
    enCours = true;
    void params.executer().finally(() => {
      enCours = false;
      if (params.estAnnule() || !params.peutLancer()) {
        enAttente = false;
        return;
      }
      if (enAttente) {
        enAttente = false;
        demander();
      }
    });
  };
  return { demander };
}

/** État d'une passe d'extension, tel que la vue principale le publie (`publierExtension`, avec la clé de son marché). */
export interface EtatPasseExtension {
  terminee: boolean;
  /** Une page a échoué : tampon obtenu publié tel quel, nouvelle passe programmée (`relancer`). */
  echec: boolean;
  /** Plus grande amorce des indicateurs étendus (0 sans amorce). */
  amorceVisee: number;
  /** Bougies du tampon, bougie en formation comprise : au départ, puis à la fin de la passe. */
  bougies: number;
}

export interface ParamsPasseExtension {
  /** Tampon courant du slot, bougie en formation comprise. */
  lireBuffer: () => Candle[];
  /** Indicateurs pour lesquels étendre (`indicateursExtension`) : affichés, et ceux des alertes du marché sur la vue principale. */
  lireIds: () => string[];
  /** Pages successives jusqu'à la session et à l'amorce demandées (`etendreSessionJusqua`). */
  etendre: (cible: number | undefined, bougiesMin: number | undefined) => Promise<void>;
  /** Pendant l'extension : pagination au scroll en attente, recalculs différés. */
  marquerEnCours: (enCours: boolean) => void;
  /** Le slot vit encore, identité et révision inchangées. */
  estValide: () => boolean;
  /** Réapplique au graphe le buffer étendu, puis un seul recalcul. */
  appliquer: (complet: Candle[]) => void;
  /** Publie l'état de la passe (la vue principale seulement : un slot secondaire passe un no-op). */
  publier: (etat: EtatPasseExtension) => void;
  /** Après un échec, slot encore valide : programme une nouvelle passe (`creerRelanceExtension`). */
  relancer: () => void;
  /**
   * Passe finie sans échec (rien à charger compris) : annule la relance qu'un échec antérieur a
   * programmée. Sans elle, une passe réussie pour une autre cause (indicateur ajouté, alerte créée)
   * laissait partir la relance au délai : page redemandée, « en cours » republié, et l'alerte non
   * évaluée pendant ce temps (revue finale du lot A2).
   */
  annulerRelance: () => void;
}

/**
 * Une passe de l'ordonnanceur d'extension. Publie « en cours » avant la première page, puis
 * « terminée » APRÈS la réapplication du buffer — le runtime des alertes réévalue alors sur le
 * tampon final —, quelle qu'en soit l'issue : rien à charger, amorce atteinte, place à sec, plafond
 * de pages ou échec réseau (le tampon obtenu est publié tel quel, `echec` vrai, et une nouvelle
 * passe est programmée : `relancer`). Une passe finie sans échec annule la relance en attente
 * (`annulerRelance`). Rien après une identité invalidée : le cycle de données suivant publie son
 * propre état (`null` à son début, `demarrerCycleDonnees`).
 */
export async function passeExtension(p: ParamsPasseExtension): Promise<void> {
  const buffer = p.lireBuffer();
  const premier = buffer[0];
  const dernier = buffer[buffer.length - 1];
  if (premier === undefined || dernier === undefined) return;
  const defIds = p.lireIds();
  const amorce = amorceMinimale(defIds);
  const amorceVisee = amorce === undefined ? 0 : amorce;
  if (!doitEtendreHistorique(defIds, premier.time, dernier.time, buffer.length)) {
    p.publier({ terminee: true, echec: false, amorceVisee, bougies: buffer.length });
    p.annulerRelance();
    return;
  }
  const avant = buffer.length;
  let echec = false;
  p.marquerEnCours(true);
  p.publier({ terminee: false, echec: false, amorceVisee, bougies: avant });
  try {
    await p.etendre(cibleSessionUTC(defIds, dernier.time), amorce);
  } catch (err) {
    echec = true;
    console.error("[AXIOM] extension d'historique échouée", err);
  } finally {
    p.marquerEnCours(false);
  }
  if (!p.estValide()) return;
  const complet = p.lireBuffer();
  // Même chemin que le resync post-reconnexion : réapplication du buffer entier, puis un seul
  // recalcul, aligné sur les bougies affichées.
  if (complet.length > avant) p.appliquer(complet);
  p.publier({ terminee: true, echec, amorceVisee, bougies: complet.length });
  if (echec) p.relancer();
  else p.annulerRelance();
}

/**
 * Relance différée d'une passe d'extension échouée : une seule en attente (programmer de nouveau
 * repart du délai entier), annulée par une passe finie sans échec et au démontage du cycle de
 * données.
 */
export function creerRelanceExtension(demander: () => void, delaiMs: number): { programmer: () => void; annuler: () => void } {
  let minuterie: ReturnType<typeof setTimeout> | null = null;
  const annuler = (): void => {
    if (minuterie !== null) clearTimeout(minuterie);
    minuterie = null;
  };
  return {
    programmer: () => {
      annuler();
      minuterie = setTimeout(() => {
        minuterie = null;
        demander();
      }, delaiMs);
    },
    annuler,
  };
}

/**
 * Début d'un cycle de données d'un slot (changement de marché, rejeu, nouvel essai, révision) : la
 * vue PRINCIPALE publie `null` — rien n'est connu de l'extension du nouveau tampon — AVANT que
 * `demarrer` (`startDataLoad`) ne vide le buffer. Sans elle, à marché égal (rejeu démarré puis
 * arrêté), l'état « terminée » du cycle précédent ferait évaluer l'alerte sur le backfill de
 * 500 bougies, avec la mention d'amorce courte, avant que la nouvelle passe ne publie « en cours »
 * (revue du lot A2).
 */
export function demarrerCycleDonnees<T>(maitre: boolean, demarrer: () => T): T {
  if (maitre) publierExtension(null);
  return demarrer();
}

/** Sources proposées dans l'en-tête d'un slot secondaire. */


/**
 * Dernier viewport connu (zoom + décalage droit) PAR SLOT, capturé AVANT `dispose()`.
 * Restaure le cadrage best-effort au changement de TF SUR LE MÊME ACTIF (même source ET
 * même symbole — `symbol` fait partie de la clé de garde, pas seulement `exchange` :
 * sinon un vrai changement d'actif hérite du cadrage de l'actif précédent). Clé = slot
 * (chaque instance a son propre historique de cadrage). Module-scope : survit au
 * démontage/remontage de l'effet.
 */
const lastViewport = new Map<
  number,
  { exchange: ExchangeId; symbol: string; barSpace: number; offsetRight: number }
>();

/**
 * Précision d'affichage du prix dérivée de la magnitude (≈5 chiffres significatifs,
 * bornée [2, 8]) — indispensable pour les tokens « sub-cent » (PUMPUSDT 0.0013…).
 */
function derivePricePrecision(candles: Candle[]): number {
  const ref = candles.at(-1)?.close ?? candles[0]?.close ?? 0;
  if (!(ref > 0)) return 2;
  const p = 4 - Math.floor(Math.log10(ref));
  return Math.min(8, Math.max(2, p));
}

/** Candle (@axiom/types) -> KLineData (KLineChart). */
function toKLineData(c: Candle): KLineData {
  return { timestamp: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume };
}

/**
 * `subscribeKline` enrichi d'un 4e argument `onResync` : rappelé par l'adaptateur après
 * une reconnexion WS avec un lot REST à fusionner. ABSENT d'`IExchangeAdapter` (contrat
 * figé) → typé localement + cast au point d'appel (tous les adaptateurs le supportent).
 */
type SubscribeKlineAvecResync = (
  symbol: string,
  tf: Timeframe,
  cb: (c: Candle) => void,
  onResync?: (candles: Candle[]) => void,
) => Unsubscribe;

function typePrix(mode: ChartMode): CandleType {
  return mode === "line" ? CandleType.Area : CandleType.CandleSolid;
}

/**
 * Applique la palette du thème courant au graphe (prix/grille/axes/crosshair + fond).
 * `hautInfobulle` : ordonnée courante de l'infobulle du pane des prix, reposée telle quelle.
 */
function applyChartTheme(chart: KLineChartInstance, chartDom: HTMLElement, hautInfobulle: number): void {
  const bg = lireTokenCanvas("--bg", "");
  const surface = lireTokenCanvas("--surface", "");
  const border = lireTokenCanvas("--border", "");
  const text = lireTokenCanvas("--text", "");
  const textDim = lireTokenCanvas("--text-dim", "");
  const up = lireTokenCanvas("--up", "");
  const down = lireTokenCanvas("--down", "");
  // Bougies : token dédié (pastel en « cute »), avec repli sur --up/--down si absent.
  const candleUp = lireTokenCanvas("--candle-up", up);
  const candleDown = lireTokenCanvas("--candle-down", down);
  const grid = lireTokenCanvas("--grid", "");
  const crosshair = lireTokenCanvas("--crosshair", "");
  const font = lireTokenCanvas("--font-display", "");
  // Dessins (fibonacci, position, mesure…) : accent du thème, encre sombre par-dessus.
  const accent = lireTokenCanvas("--accent", "");
  const accentInk = lireTokenCanvas("--accent-ink", "");

  chartDom.style.backgroundColor = bg;
  // Le dégradé d'ambiance du thème reste sur le `body` (index.css), JAMAIS sur la zone de
  // tracé : le fond des bougies doit être uniforme. En « aurora » il est de surcroît animé
  // en boucle de 18 s — le fond respirait derrière les prix. C'était le seul endroit du
  // produit où l'identité coûtait du contraste, et le seul où elle ne devrait pas
  // (revue du 2026-08-01 § 6.4). L'identité reste sur tout le chrome autour du graphe.
  chartDom.style.backgroundImage = "";

  const ligneGrille = { color: grid, style: LineType.Solid };
  const axe = {
    axisLine: { color: border },
    tickLine: { show: false },
    tickText: { color: textDim, family: font, marginStart: 8, marginEnd: 8 },
  };
  chart.setStyles({
    grid: { horizontal: ligneGrille, vertical: ligneGrille },
    candle: {
      type: typePrix(chartStyleStore.getState().mode),
      area: {
        value: "close",
        smooth: false,
        lineColor: accent,
        lineSize: 2,
        // KLineChart 9 trace le dégradé du bas du panneau au sommet de la courbe.
        backgroundColor: [
          { offset: 0, color: rgbaTokenCanvas("--accent", 0, accent) },
          { offset: 1, color: rgbaTokenCanvas("--accent", 0.13, accent) },
        ],
        point: {
          show: true, color: accent, radius: 3, animation: false,
          rippleRadius: 6, rippleColor: rgbaTokenCanvas("--accent", 0.18, accent),
        },
      },
      // La légende OHLCV native est COUPÉE (`showRule: "none"`) : le bandeau de symbole et le
      // readout de bougie l'affichent déjà, elle faisait un troisième exemplaire — et surtout
      // elle poussait la légende des INDICATEURS sous ce bandeau, où elle était illisible
      // (seule sa queue dépassait, cf. revue du 2026-08-01 § 3.2).
      //
      // `offsetTop` place alors la légende d'indicateur SOUS le bandeau (2 px sous le bas réel
      // de l'en-tête, au téléphone comme au bureau, cf. `hautInfobullePrix`) : vérifié
      // dans le bundle 9.8.12 — `_drawCandleStandardTooltip` (index.esm.js:9376) retourne
      // `coordinate.y + prevRowHeight`, soit `offsetTop` quand `isDrawTooltip` est faux, et
      // c'est CE retour qui sert d'ordonnée à `drawIndicatorTooltip` (:9356-9357). Poser
      // `showRule: "none"` SEUL ferait retomber l'ordonnée à 6, donc sous le bandeau :
      // les deux réglages vont ensemble. Les panes SÉPARÉS ne sont pas concernés — ils lisent
      // `indicator.tooltip.offsetTop` par un autre chemin (:8152).
      tooltip: { showRule: TooltipShowRule.None, offsetTop: hautInfobulle },
      bar: {
        upColor: candleUp,
        downColor: candleDown,
        noChangeColor: textDim,
        upBorderColor: candleUp,
        downBorderColor: candleDown,
        noChangeBorderColor: textDim,
        upWickColor: candleUp,
        downWickColor: candleDown,
        noChangeWickColor: textDim,
      },
      priceMark: {
        high: { color: textDim, textFamily: font, textSize: 11 },
        low: { color: textDim, textFamily: font, textSize: 11 },
        last: {
          upColor: up, downColor: down, noChangeColor: textDim,
          text: { family: font, weight: 600, color: bg, borderRadius: 4, paddingLeft: 6, paddingRight: 6 },
        },
      },
    },
    xAxis: axe,
    yAxis: axe,
    crosshair: {
      horizontal: {
        line: { color: crosshair },
        text: { color: text, family: font, backgroundColor: surface, borderColor: border },
      },
      vertical: {
        line: { color: crosshair },
        text: { color: text, family: font, backgroundColor: surface, borderColor: border },
      },
    },
    // Trois familles longtemps ABSENTES de ce setStyles — leurs défauts d'usine
    // s'appliquaient donc dans les 5 thèmes : #1677FF pour tout ce qui est dessin
    // (texte, points, lignes, poignées), #76808F/Helvetica Neue pour les légendes de
    // pane, #DDDDDD pour les séparateurs. Une quatrième palette, n'appartenant à aucun
    // thème, sur la surface la plus regardée du produit (revue du 2026-08-01 § 3.3).
    // Le fond des figures TEXTE reste neutralisé figure par figure (les styles sont
    // mergés aux défauts, un override partiel laisse l'aplat) — cf. overlayTextStyles.test.ts.
    overlay: {
      text: { color: accentInk, backgroundColor: accent, borderColor: accent, size: 10, family: font },
      point: { color: accent, borderColor: accent, activeColor: accent, activeBorderColor: accent },
      line: { color: accent },
      // `rect` et `circle` sont des REMPLISSAGES (style Fill par défaut) : klinecharts s'en
      // sert notamment pour la bande de sélection d'un dessin sur les axes. Les mettre à
      // « transparent » les faisait disparaître — `borderColor` ne compense pas, il n'est
      // pas tracé tant que le style reste Fill. On garde donc un aplat, en accent voilé.
      rect: { color: rgbaTokenCanvas("--accent", 0.18, "#38bdf8"), borderColor: accent },
      polygon: { color: accent, borderColor: accent },
      circle: { color: rgbaTokenCanvas("--accent", 0.18, "#38bdf8"), borderColor: accent },
      arc: { color: accent },
    },
    // Le NOM de l'indicateur est porté par les légendes DOM (overlayLegend / paneHeaders),
    // qui y ajoutent la pastille de couleur d'instance et les actions ⚙ ✕. La légende
    // native ne garde donc que les VALEURS, chacune préfixée du nom de sa sortie
    // (« EMA: 64 088,93 ») : une seule impression du nom, et c'est celle qui est
    // cliquable. NB : showName/showParams sont lus depuis les styles GLOBAUX en
    // 9.8.12 — un override par indicateur serait ignoré.
    indicator: {
      ohlc: { upColor: rgbaTokenCanvas("--up", 0.76, up), downColor: rgbaTokenCanvas("--down", 0.76, down), noChangeColor: textDim },
      tooltip: {
        showName: false, showParams: false, offsetTop: 2, offsetRight: 50,
        // À 320 px, la chasse fixe doit encore laisser lire « non mesuré » sur AXIS S/R.
        text: { color: text, family: font, size: font.includes("monospace") ? 11 : 12, marginTop: 2, marginBottom: 2, marginRight: 3 },
      },
    },
    separator: { color: border },
  });
}

/**
 * Objets à VIE LONGUE d'un slot — créés par l'effet MONTAGE (deps `[slot]`), réutilisés
 * par l'effet DONNÉES à chaque changement exchange/symbole/TF/replay. C'est le socle du
 * fix « flash » : l'instance KLineChart (et son DOM) SURVIT à ces changements ; seule la
 * série est rechargée. Partagés entre les deux effets via `mountRef`.
 */
interface SlotMount {
  chart: KLineChartInstance;
  indicators: ChartIndicators;
  paneHeaders: PaneHeaders;
  overlayLegend: OverlayLegend;
  updateThrottle: RafThrottle;
  /** Masque l'encart O/H/L/C : l'effet DONNÉES l'appelle chaque fois qu'il remplace les données du graphe. */
  cacherEncart: () => void;
  /** Lignes des overlays de niveaux accrochables par le clic droit (renseignées par l'effet DONNÉES). */
  accroche: { lignes: () => readonly LigneNiveau[] };
  // Zoom/décalage de l'instance juste après `init()`, avant toute interaction utilisateur.
  // klinecharts ne réinitialise JAMAIS barSpace/offsetRightDistance sur `applyNewData` (seul
  // le range visible l'est) : au changement d'ACTIF (pas juste de TF), il faut revenir
  // explicitement à ces valeurs plutôt que de laisser le cadrage de l'ancien actif fausser
  // l'échelle Y du nouveau (bougies hors-cadre / axe qui ne s'adapte plus).
  defaultBarSpace: number;
  defaultOffsetRight: number;
}

export interface ChartInstanceProps {
  /** Store marché de CE slot (global pour le maître, local pour les secondaires). */
  store: MarketStore;
  /** Index de grille (0 = maître). */
  slot: number;
  role: "master" | "secondary";
  /** Édition de la config (slots secondaires) — link-aware côté ChartGrid. */
  onChangeSymbol?: (symbol: string) => void;
  onChangeTimeframe?: (tf: Timeframe) => void;
}

/** Délai maximal du backfill REST initial (chien de garde du gate G1) — ms. */
export const BACKFILL_TIMEOUT_MS = 20_000;

/**
 * Chien de garde d'un essai de backfill. Un essai spéculatif (catalogue de sa place en panne,
 * provenance restaurée comprise, qui garde alors la tête) est borné court : un hôte muet ne
 * fait plus attendre 20 s la place confirmée suivante, à chaque ouverture.
 */
export const delaiEssaiMs = (identity: { speculative?: true }): number => identity.speculative ? 4_000 : BACKFILL_TIMEOUT_MS;

/**
 * Borne l'attente de `travail` : rejette avec un message contenant « délai » si rien
 * n'arrive avant `ms`. Sans ce garde-fou, un `fetchKlines` qui ne répond jamais (réveil
 * de veille, TCP semi-ouvert) laisse le slot bloqué sur « Chargement des bougies… ».
 * Le rejet emprunte le `catch` du backfill → `failDataLoad` → bouton « Réessayer ».
 * `annuler` coupe le minuteur au démontage ; succès et échec le coupent d'eux-mêmes.
 */
export function avecDelai<T>(
  travail: Promise<T>,
  ms: number,
): { promesse: Promise<T>; annuler: () => void } {
  let handle: ReturnType<typeof setTimeout> | undefined;
  const garde = new Promise<never>((_resolve, reject) => {
    handle = setTimeout(() => reject(new Error("Backfill : délai dépassé")), ms);
  });
  const annuler = (): void => {
    if (handle !== undefined) clearTimeout(handle);
    handle = undefined;
  };
  return { promesse: Promise.race([travail, garde]).finally(annuler), annuler };
}

export function ChartInstance({
  store,
  slot,
  role,
  onChangeSymbol,
  onChangeTimeframe,
}: ChartInstanceProps) {
  const mobile = useMobileLayout();
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null); // footprint (orderflow)
  const vpCanvasRef = useRef<HTMLCanvasElement>(null); // volume profile (maître)
  const liqCanvasRef = useRef<HTMLCanvasElement>(null); // heatmap liquidations (maître)
  const depthHeatCanvasRef = useRef<HTMLCanvasElement>(null); // heatmap carnet BOOK (maître)
  const distLignesCanvasRef = useRef<HTMLCanvasElement>(null); // lignes VaR DIST (maître)
  const paperLignesCanvasRef = useRef<HTMLCanvasElement>(null); // lignes ordres PAPER (maître)
  const niveauxCanvasRef = useRef<HTMLCanvasElement>(null); // overlays de niveaux (maître)
  const xhairCanvasRef = useRef<HTMLCanvasElement>(null); // crosshair synchronisé inter-slots

  // Objets à vie longue (instance KLineChart + indicateurs + en-têtes + throttle des ticks),
  // partagés par l'effet MONTAGE vers l'effet DONNÉES. `teardownDataRef` expose le démontage
  // de la couche données afin que le cleanup MONTAGE puisse l'invoquer AVANT `dispose(chart)`
  // (voir l'effet MONTAGE pour la raison d'ordre React).
  const mountRef = useRef<SlotMount | null>(null);
  const teardownDataRef = useRef<(() => void) | null>(null);
  // Un repli réussi est repris au cycle de sa nouvelle identité, sans refaire le REST.
  const marchePrepareRef = useRef<MarcheCharge | null>(null);

  const exchange = useStore(store, (s) => s.exchange);
  const symbol = useStore(store, (s) => s.symbol);
  const timeframe = useStore(store, (s) => s.timeframe);
  const ccdataRevision = useStore(ccdataKeyStore, (s) => s.revision);
  const spec = exchange === "synthetic" ? parseSyntheticSymbol(symbol) : null;
  const estSerieCapitalisation = exchange === "synthetic" &&
    (estSymboleCapitalisation(symbol) || spec?.exA === "mcap" || spec?.exB === "mcap");
  const estSerieDominance = estSerieEnPourcentage(exchange, symbol);
  // STABLE.D ne lit jamais CCData : changer la clé ne la recharge pas.
  const ccdataDataRevision = estSerieCapitalisation && !estSerieDominance ? ccdataRevision : 0;
  // STABLE.D en 1h/4h : chaque page coûte le global + 3 pièces CMC → pages de 1 000 bougies.
  const paginationLimit = !estSerieCapitalisation
    ? PAGINATION_LIMIT
    : estSymboleCapitalisation(symbol) && !(estSerieDominance && (timeframe === "1h" || timeframe === "4h"))
      ? PAGINATION_MCAP_LIMIT
      : PAGINATION_MCAP_RATIO_LIMIT;
  const paginationMaxCandles = estSerieCapitalisation
    ? PAGINATION_MCAP_MAX_CANDLES
    : PLAFOND_BOUGIES_GRAPHE; // borne mémoire session longue, partagée avec le routage par profondeur
  // Seul ce petit objet basse fréquence déclenche un rendu React ; `candles` reste hors
  // render-loop. Il porte la provenance du dernier succès et l'état de la requête courante.
  const dataLoad = useStore(store, (s) => s.dataLoad);
  const [retryRevision, setRetryRevision] = useState(0);
  const [limiteKrakenVisible, setLimiteKrakenVisible] = useState(false);
  const focus = useStore(chartLayoutStore, (s) => s.focus);
  const layout = useStore(chartLayoutStore, (s) => s.layout);
  const orderflowEnabled = useStore(orderflowStore, (s) => s.enabled);
  const isMaster = role === "master";
  const profilVisible = useStore(volumeProfileStore, (s) => isMaster && exchange !== "synthetic" && s.enabled);
  const isFocus = focus === slot;
  // Replay (roadmap 4.4) : ce slot est-il en rejeu ? `gen` (primitif) force le remontage
  // de l'effet à chaque start/seek/stop — c'est le mécanisme de suspension/reprise des WS
  // live (dispose au démontage → resubscribe + backfill au remontage). `replayLabel`
  // (chaîne primitive) alimente la bannière SANS re-render à chaque tick du curseur.
  const replayGen = useStore(replayStore, (s) => (s.active && s.slot === slot ? s.gen : 0));
  const clotures = useClotures(exchange, symbol, slot,
    dataLoad.status === "ready" && sameMarketIdentity(dataLoad.loaded, { exchange, symbol, timeframe }));
  const replayLabel = useStore(replayStore, (s) =>
    s.active && s.slot === slot ? `${s.symbole} · ${s.jour} · ${s.tf}` : "",
  );

  // ── Effet MONTAGE (deps `[slot]`) : cycle de vie de l'INSTANCE ────────────
  // Crée l'instance KLineChart + les objets à vie longue (indicateurs, en-têtes de panes,
  // throttle des ticks, crosshair synchronisé, thème) UNE fois par slot monté. Ces éléments
  // SURVIVENT aux changements exchange/symbole/TF/replay (gérés par l'effet DONNÉES) : c'est
  // ce qui supprime le « flash » au changement de TF (plus de dispose/init du chart).
  useEffect(() => {
    const container = containerRef.current;
    const chartDom = chartRef.current;
    const xhairCanvas = xhairCanvasRef.current;
    if (!container || !chartDom || !xhairCanvas) return;

    // Grands nombres abrégés symétriquement en signe (volume piégé, CVD, OI, macro, revenus).
    const chart = init(chartDom, { customApi: { formatBigNumber: formatGrandNombre } });
    if (!chart) return;
    // Les 80 px natifs absorbent un glisser entier en vue étroite. Réserver quatre
    // bougies avant toute capture du cadrage, y compris au double montage de React.
    chart.setOffsetRightDistance(4 * chart.getBarSpace());
    // Le contrôleur de navigation n'alourdit pas le chargement initial en mono-vue.
    let viewportDisposed = false;
    let viewportDemande = false;
    let unbindViewportSync = (): void => {};
    const chargerViewportSync = (): void => {
      const options = chartLayoutStore.getState();
      if (viewportDemande || !options.syncViewport || visibleSlotCount(options.layout) < 2) return;
      viewportDemande = true;
      void import("./viewportSync").then(({ bindViewportSync }) => {
        if (!viewportDisposed) unbindViewportSync = bindViewportSync(chart, store, slot);
      }).catch(() => { viewportDemande = false; });
    };
    chargerViewportSync();
    const unsubscribeViewportOptions = chartLayoutStore.subscribe(chargerViewportSync);

    // Infobulle du pane des prix : sous le bas RÉEL de l'en-tête du slot (bandeau du symbole ou
    // en-tête d'une vue secondaire), au téléphone comme au bureau. Au bureau le bandeau descend à
    // 44 px (64 px sur deux rangées en vue étroite) : à 36 px, il entamait la première rangée.
    // Relue à chaque redimensionnement du conteneur ou de l'en-tête, reposée à chaque thème.
    const entete = container.querySelector("[data-chart-entete]");
    let hautInfobulle = HAUT_INFOBULLE_MIN_PX;
    const mesurerHautInfobulle = (): number => {
      const pane = chart.getDom(CANDLE_PANE_ID, DomPosition.Main)?.getBoundingClientRect();
      if (!entete || !pane) return HAUT_INFOBULLE_MIN_PX;
      const bas = entete.getBoundingClientRect().bottom;
      // Panneau « Détails » du bandeau, quand il est affiché : la part repliée s'arrête à son haut.
      const panneau = entete.querySelector("#chart-banner-details")?.getBoundingClientRect();
      return hautInfobullePrix((panneau && panneau.height > 0 ? panneau.top : bas) - pane.top, bas - pane.top, pane.height);
    };

    // Thème (bougies/grille/axes/crosshair + fond) — appliqué puis réabonné.
    applyChartTheme(chart, chartDom, hautInfobulle);
    const unsubscribeTheme = themeStore.subscribe(() => applyChartTheme(chart, chartDom, hautInfobulle));

    // Contrôleur d'indicateurs @axiom (partagé : même sélection sur tous les slots ;
    // chaque slot calcule sur SON buffer). L'abonnement `indicatorsStore` qui CAPTURE
    // `exchange` vit dans l'effet DONNÉES (il doit lire la source courante).
    const indicators = new ChartIndicators(chart, isMaster);

    // En-têtes overlay des panes séparés (croix + drag-reorder) : le contrôleur lit
    // `indicatorsStore` lui-même (pas besoin de brancher `state`).
    const paneHeaders = new PaneHeaders(chart, container, clotures.basculer);
    // Légende des indicateurs overlay (EMA/BOLL/VWAP ancré…) sur le pane prix : croix ✕
    // de suppression directe, même cycle de vie que paneHeaders (cf. chart/overlayLegend.ts).
    const overlayLegend = new OverlayLegend(chart, container);
    paneHeaders.sync();
    overlayLegend.sync();

    // Rattrapage du budget de hauteur des panes : au premier `sync()` d'indicateurs, les
    // panes viennent d'être créés et leur hauteur n'est pas encore mesurable — l'équilibrage
    // ne pouvait donc rien calculer, et les panes gardaient les 100 px par défaut de
    // klinecharts. `OnDataReady` est le même signal que celui qui repositionne les en-têtes ;
    // `rafraichirHauteurs` n'écrit que sur écart réel, donc c'est un no-op à l'équilibre.
    // PAS d'abonnement à `OnPaneDrag` : y répondre annulait le redimensionnement manuel
    // avant même le relâchement de la souris (le filet réécrivait la hauteur que le drag
    // venait d'écrire). Le filet se rejoue sur OnDataReady, et ne rogne que si le pane
    // des prix est réellement étouffé — un pane agrandi à la main est donc conservé.
    const majHauteurs = (): void => indicators.rafraichirHauteurs();
    chart.subscribeAction(ActionType.OnDataReady, majHauteurs);

    // Outils d'analyse de prix (contrôleurs impératifs, overlays DOM propres à ce slot) :
    //  - measureTool : règle Shift+glisser transitoire (écart %/Δ/bougies/durée).
    //  - candleReadout : encart O/H/L/C + variation % + amplitude qui suit le crosshair.
    const measureTool = new MeasureTool(chart, chartDom, container);
    const candleReadout = new CandleReadout(chart, container);

    // ── Crosshair synchronisé inter-slots ──────────────────────────────────
    let pointeurPresent = false;
    let dernierX: number | null = null;
    // Ce que l'encart montre : son réticule (abscisse `x`, bougie ouverte à `t`) et le texte visé
    // qu'il porte ; `null` quand il est masqué.
    let encartMontre: { reticule: Crosshair; x: number; t: number; texte: string | undefined } | null = null;
    const cacherEncart = (): void => {
      candleReadout.cacher();
      encartMontre = null;
    };
    // Encart de lecture : bougie pointée + pixel du curseur, et le texte complet de l'annotation
    // visée (zone, triangle, signal), que l'encart n'affiche qu'en mise en page téléphone.
    const montrerEncart = (reticule: Crosshair): void => {
      const { kLineData, x, y } = reticule;
      if (!kLineData || typeof x !== "number" || typeof y !== "number") {
        cacherEncart();
        return;
      }
      const texte = indicators.texteVise(reticule);
      // Téléphone : sous le texte, l'alerte de prix au bord de la bande forte sous le doigt.
      candleReadout.montrer(kLineData, x, y, texte, () => offreSousReticule(chart, marcheAlerte(), reticule));
      encartMontre = { reticule, x, t: kLineData.timestamp, texte };
    };
    // Alerte posée, annulée ou supprimée pendant que l'encart est à l'écran : son bouton est relu.
    const unsubscribeAlertesEncart = suivreAlertes(() => candleReadout.relire());
    // Indicateur fermé, ajouté ou recalculé pendant que l'encart est à l'écran (au doigt il y reste,
    // doigt levé) : l'annotation qu'il décrit a pu disparaître ou changer, et le moteur ne notifie
    // rien. Son texte est relu ; sans annotation visée il ne garde que les prix. Avant : AXIS S/R
    // fermé, l'encart gardait le texte d'une zone que le graphe ne dessinait plus. Si les bougies ont
    // glissé sous l'indice du réticule (historique préfixé), l'encart est masqué. L'offre d'alerte
    // de zone est relue de même : sous un texte inchangé (signal d'AXIS dans une bande forte), le
    // bouton d'une zone qu'AXIS S/R, fermé, ne trace plus restait, et son toucher posait l'alerte.
    indicators.apresCalcul = (): void => {
      if (!encartMontre) return;
      const { reticule, t, texte } = encartMontre;
      if (chart.getDataList()[reticule.dataIndex ?? -1]?.timestamp !== t) cacherEncart();
      else if (indicators.texteVise(reticule) !== texte || candleReadout.offreChangee()) montrerEncart(reticule);
    };
    const slotLive = (position: number): boolean => {
      const replay = replayStore.getState();
      return position >= 0 && position < visibleSlotCount(chartLayoutStore.getState().layout) &&
        !((replay.active || replay.identityTransition) && replay.slot === position);
    };
    // Marché des alertes de prix posées depuis ce graphe (menu du clic droit, bouton de l'encart) :
    // lu dans le store injecté au moment du geste. L'unité et le rejeu servent l'alerte au bord
    // d'une zone forte (`alerteZone.ts`).
    const marcheAlerte = (): PriceAlertMarket => {
      const s = store.getState();
      return { symbol: s.symbol, source: s.exchange, timeframe: s.timeframe, rejeu: !slotLive(slot) };
    };
    const effacerReticule = (): void => {
      if (crosshairSyncStore.getState().source === slot) {
        crosshairSyncStore.setState({ time: null, source: -1 });
      }
    };
    const drawSyncedCrosshair = (): void => {
      const ctx = xhairCanvas.getContext("2d");
      if (!ctx) return;
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      const cssW = container.clientWidth;
      const cssH = container.clientHeight;
      const bw = Math.round(cssW * dpr);
      const bh = Math.round(cssH * dpr);
      if (xhairCanvas.width !== bw || xhairCanvas.height !== bh) {
        xhairCanvas.width = bw;
        xhairCanvas.height = bh;
        xhairCanvas.style.width = `${cssW}px`;
        xhairCanvas.style.height = `${cssH}px`;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const { time, source } = crosshairSyncStore.getState();
      const state = store.getState();
      if (time === null || source === slot || !chartLayoutStore.getState().syncCrosshair ||
          !slotLive(slot) || !slotLive(source) ||
          !isMarketDataReady(state, marketIdentity(state), state.dataLoad.requestId)) return;
      const data = chart.getDataList();
      // Ne pas placer une ligne sur la première/dernière bougie d'un historique
      // qui ne couvre pas la date pointée (convertToPixel choisit sinon la plus proche).
      if (!data.length || time < data[0]!.timestamp || time > data.at(-1)!.timestamp) return;
      const px = chart.convertToPixel(
        { timestamp: time },
        { paneId: CANDLE_PANE_ID, absolute: true },
      ) as { x?: number };
      const x = px.x;
      if (x === undefined || !Number.isFinite(x)) return;
      const main = chart.getSize(CANDLE_PANE_ID, DomPosition.Main);
      if (!main || x < main.left || x > main.left + main.width) return;
      ctx.strokeStyle = lireTokenCanvas("--crosshair", "#8892a6");
      ctx.globalAlpha = 0.55;
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, cssH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    };
    const xhairThrottle = createRafThrottle(drawSyncedCrosshair, { minIntervalMs: 16 });
    const resizeThrottle = createRafThrottle(
      () => {
        hautInfobulle = mesurerHautInfobulle();
        applyResponsiveAxisStyles(chart, window.innerWidth, hautInfobulle);
        chart.resize();
        indicators.rafraichirHauteurs();
        paneHeaders.sync();
        overlayLegend.sync();
        xhairThrottle.trigger();
        // « Détails » ouvert, le plafond de l'infobulle lit la hauteur du pane, que le moteur
        // vient seulement de recalculer : une passe de plus si elle déplace l'ordonnée.
        if (mesurerHautInfobulle() !== hautInfobulle) resizeThrottle.trigger();
      },
      { minIntervalMs: 50 },
    );
    // L'en-tête change de hauteur sans que le conteneur bouge (« Détails », prix écrit par ref qui
    // fait passer le bandeau sur deux rangées) : il est observé lui-même, et ne relance le
    // redimensionnement que si l'ordonnée de l'infobulle en dépend.
    const resizeObserver = new ResizeObserver((entrees) => {
      if (entrees.some((e) => e.target === container || e.target === chartDom) || mesurerHautInfobulle() !== hautInfobulle) resizeThrottle.trigger();
    });
    resizeObserver.observe(container);
    resizeObserver.observe(chartDom);
    if (entete) resizeObserver.observe(entete);
    resizeThrottle.trigger();
    // Ce slot survolé publie le timestamp pointé ; les autres tracent la ligne.
    const onCrosshair = (data?: Crosshair): void => {
      const t = data?.kLineData?.timestamp;
      dernierX = typeof data?.x === "number" ? data.x : null;
      // Les ajustements de viewport recalculent aussi le crosshair : seule la vue
      // réellement survolée publie, sinon une cible réémettrait à la place de la source.
      if (pointeurPresent && chartLayoutStore.getState().syncCrosshair && slotLive(slot)) {
        crosshairSyncStore.setState({ time: typeof t === "number" ? t : null, source: slot });
      }
      // Encart de lecture (masqué hors survol).
      if (data) montrerEncart(data);
      else cacherEncart();
    };
    const onPointerEnter = (): void => { pointeurPresent = true; };
    const onPointerLeave = (e: PointerEvent): void => {
      pointeurPresent = false;
      dernierX = null;
      effacerReticule();
      // Au doigt, le moteur garde son réticule après le lever (et les rangées du canvas avec lui) :
      // l'encart reste, pour être lu une fois le doigt ôté. Avant : il ne restait qu'après un appui
      // simple, pas après un glissement, un appui long ou un second appui près du réticule.
      if (e.pointerType !== "touch") cacherEncart();
    };
    // KLineChart ne signale ni la disparition du réticule ni un second contact au même pixel.
    // Laisser en place la lecture d'un contact inchangé, masquer les autres avant le moteur.
    const avantToucher = (e: TouchEvent): void => {
      const doigt = e.touches[0];
      const reticule = encartMontre?.reticule;
      if (doigt && e.touches.length === 1 && reticule?.paneId) {
        const pane = chart.getDom(reticule.paneId, DomPosition.Main)?.getBoundingClientRect();
        if (pane && doigt.clientX - pane.left === reticule.x && doigt.clientY - pane.top === reticule.y) return;
      }
      cacherEncart();
    };
    // Garde : l'écouteur est sur `chartDom`, et l'encart est un enfant du CONTENEUR, pas de
    // `chartDom`. Un toucher sur son bouton d'alerte de zone n'arrive donc ni ici ni au moteur :
    // l'encart reste, le réticule aussi (prouvé par `e2e/mobile-alerte-zone.e2e.ts`).
    chartDom.addEventListener("touchstart", avantToucher, { capture: true, passive: true });
    chartDom.addEventListener("pointerenter", onPointerEnter);
    chartDom.addEventListener("pointerleave", onPointerLeave);
    chart.subscribeAction(ActionType.OnCrosshairChange, onCrosshair);
    // Redessine la ligne synchronisée quand le crosshair partagé change OU quand le
    // viewport de CE slot bouge (le x du timestamp se recalcule).
    const unsubscribeXhairStore = crosshairSyncStore.subscribe(() => xhairThrottle.trigger());
    const unsubscribeXhairOptions = chartLayoutStore.subscribe((state, prev) => {
      if (state.syncCrosshair !== prev.syncCrosshair || state.layout !== prev.layout) {
        if (!state.syncCrosshair || !slotLive(slot)) effacerReticule();
        xhairThrottle.trigger();
      }
    });
    const unsubscribeXhairReplay = replayStore.subscribe((state, prev) => {
      if (state.active !== prev.active || state.identityTransition !== prev.identityTransition) {
        if (!slotLive(slot)) effacerReticule();
        xhairThrottle.trigger();
      }
    });
    const onXhairViewport = (): void => {
      // Le moteur recalcule la bougie sous un pointeur immobile sans notifier
      // OnCrosshairChange. Reconvertir son x après navigation évite une date figée.
      const state = store.getState();
      if (pointeurPresent && dernierX !== null && chartLayoutStore.getState().syncCrosshair &&
          slotLive(slot) && isMarketDataReady(state, marketIdentity(state), state.dataLoad.requestId)) {
        const points = chart.convertFromPixel([{ x: dernierX }], { paneId: CANDLE_PANE_ID });
        const point = Array.isArray(points) ? points[0] : points;
        crosshairSyncStore.setState({ time: point?.timestamp ?? null, source: slot });
      }
      // Doigt levé, le réticule reste au même pixel et le moteur ne notifie rien quand le graphe
      // glisse dessous (défilement lancé, rotation, bougie nouvelle) : l'encart décrirait une
      // autre bougie que celle du réticule. Il est masqué ; le prochain toucher le rouvre. La
      // bougie comparée est celle que le moteur met sous ce pixel (`bougieSousReticule`) : au-delà
      // de la dernière, `convertFromPixel` ne rend aucun horodatage, et l'encart restait.
      if (!pointeurPresent && encartMontre) {
        const points = chart.convertFromPixel([{ x: encartMontre.x }], { paneId: CANDLE_PANE_ID });
        const indice = (Array.isArray(points) ? points[0] : points)?.dataIndex;
        if (bougieSousReticule(indice, chart.getDataList()) !== encartMontre.t) cacherEncart();
      }
      xhairThrottle.trigger();
    };
    chart.subscribeAction(ActionType.OnScroll, onXhairViewport);
    chart.subscribeAction(ActionType.OnZoom, onXhairViewport);
    chart.subscribeAction(ActionType.OnVisibleRangeChange, onXhairViewport);

    // ── Chemin store→chart : coalescence rAF des ticks WS ──────────────────
    const updateThrottle = createRafThrottle(
      () => {
        const last = store.getState().candles.at(-1);
        if (last) chart.updateData(toKLineData(last));
      },
      { minIntervalMs: TICK_MIN_INTERVAL_MS },
    );

    // ── Clic-droit pane prix → alerte prix-croise (lot B4) ─────────────────
    // getMarket lit le store injecté à chaque clic (symbole/source survivent au
    // change d'actif sans remonter l'instance KLineChart). Les lignes accrochables
    // sont celles de l'overlay de niveaux du run DONNÉES courant (vide sinon).
    const accroche = { lignes: (): readonly LigneNiveau[] => [] };
    const unbindPriceAlert = bindPriceAlertMenu(chart, chartDom, marcheAlerte, () => accroche.lignes());

    // Publie les objets à vie longue vers l'effet DONNÉES.
    mountRef.current = {
      chart,
      indicators,
      paneHeaders,
      overlayLegend,
      updateThrottle,
      cacherEncart,
      accroche,
      defaultBarSpace: chart.getBarSpace(),
      defaultOffsetRight: chart.getOffsetRightDistance(),
    };

    return () => {
      // React exécute les cleanups dans l'ordre de DÉCLARATION (haut→bas) : ce cleanup
      // MONTAGE part AVANT celui de l'effet DONNÉES. Or les contrôleurs (compare, revenue,
      // dérivés, macro…) appellent `chart.removeIndicator` dans leur dispose() → ils DOIVENT
      // partir AVANT `dispose(chart)`. On invoque donc EXPLICITEMENT le teardown données ici
      // (idempotent) pendant que le chart est encore vivant, puis on démonte l'instance.
      teardownDataRef.current?.();
      viewportDisposed = true;
      unsubscribeViewportOptions();
      unbindViewportSync();
      unbindPriceAlert();
      unsubscribeTheme();
      chart.unsubscribeAction(ActionType.OnDataReady, majHauteurs);
      paneHeaders.dispose();
      overlayLegend.dispose();
      measureTool.dispose();
      indicators.apresCalcul = null;
      unsubscribeAlertesEncart();
      candleReadout.dispose();
      chartDom.removeEventListener("pointerenter", onPointerEnter);
      chartDom.removeEventListener("pointerleave", onPointerLeave);
      chartDom.removeEventListener("touchstart", avantToucher, { capture: true });
      effacerReticule();
      unsubscribeXhairStore();
      unsubscribeXhairOptions();
      unsubscribeXhairReplay();
      chart.unsubscribeAction(ActionType.OnCrosshairChange, onCrosshair);
      chart.unsubscribeAction(ActionType.OnScroll, onXhairViewport);
      chart.unsubscribeAction(ActionType.OnZoom, onXhairViewport);
      chart.unsubscribeAction(ActionType.OnVisibleRangeChange, onXhairViewport);
      resizeObserver.disconnect();
      resizeThrottle.dispose();
      xhairThrottle.dispose();
      updateThrottle.dispose();
      unbindChart(chart);
      dispose(chart);
      mountRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot]);

  // ── Effet DONNÉES (identité, replay, rôle, retry et révision CCData) ──
  // Recrée la couche DONNÉES (dessins, contrôleurs maîtres/orderflow, backfill + WS) à
  // chaque changement d'identité de données, SANS toucher à l'instance KLineChart (partagée
  // via `mountRef`). Au teardown : désabonne/dispose TOUT sauf le chart.
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const { chart, indicators, paneHeaders, overlayLegend, updateThrottle, cacherEncart, accroche, defaultBarSpace, defaultOffsetRight } =
      mount;
    const container = containerRef.current;
    const canvas = canvasRef.current;
    const vpCanvas = vpCanvasRef.current;
    const liqCanvas = liqCanvasRef.current;
    const depthHeatCanvas = depthHeatCanvasRef.current;
    const distLignesCanvas = distLignesCanvasRef.current;
    const paperLignesCanvas = paperLignesCanvasRef.current;
    const niveauxCanvas = niveauxCanvasRef.current;
    if (!container || !canvas || !vpCanvas || !liqCanvas || !depthHeatCanvas) return;
    if (!distLignesCanvas || !paperLignesCanvas || !niveauxCanvas) return;

    // Capture immuable de l'identité + révision de requête. Le store vide son buffer
    // AVANT tout appel réseau ; le chart impératif est vidé dans le même cycle. Une réponse,
    // pagination ou tick d'un ancien flux devra présenter CE couple identité/révision pour
    // pouvoir réécrire les données.
    const requestedIdentity: MarketIdentity = { exchange, symbol, timeframe };
    // Alertes A2 : le tampon repart de zéro, rien n'est encore connu de l'extension de ce cycle.
    const requestId = demarrerCycleDonnees(isMaster, () => store.getState().startDataLoad(requestedIdentity));
    if (requestId === null) return;
    // Capture par slot : un focus déplacé ne doit jamais brancher le moteur replay
    // global sur l'orderflow d'un autre graphique.
    const replayAdapter = replayGen !== 0 ? adaptateurReplayActif() : null;
    // KLineChart 9.8.12 efface son réticule chaque fois que ses données sont remplacées
    // (`clearData`, `applyNewData` : `ChartStore.clear`), sans émettre `OnCrosshairChange`. L'encart
    // décrit la bougie du réticule : il part avec lui. Avant (revue du 12 novembre 2026) : après un
    // changement de marché à unité égale, il restait à l'écran, doigt levé, avec le texte et les
    // prix du marché quitté — rien ne le distinguait du nouveau graphe, aux mêmes horodatages.
    const viderGraphe = (): void => {
      chart.clearData();
      cacherEncart();
    };
    const remplacerBougies = (bougies: Candle[]): void => {
      chart.applyNewData(bougies.map(toKLineData));
      cacherEncart();
    };
    viderGraphe();
    // Neutralise le callback de pagination de l'identité précédente pendant le backfill.
    chart.setLoadDataCallback((params) => params.callback([], false));

    // Symbole/TF courants (Task 14) : nécessaires à l'AuxProvider pour les indicateurs
    // dérivés (`def.aux`) — renseignés AVANT tout sync/recompute de cet effet.
    indicators.setMarket(symbol, timeframe);

    // Lie l'instance au registre de dessin (méta actif + slot). Re-`bindChart` sur un chart
    // DÉJÀ lié REMPLACE proprement l'entrée du registre (`registry.set` écrase ; le focus,
    // tracké par référence d'INSTANCE — inchangée — n'est pas perturbé) → aucun
    // `updateChartMeta` dédié nécessaire. Le focus reprend la main si ce slot est le focus.
    bindChart(chart, { exchange, symbol, timeframe }, slot);
    declarerMarcheVpfr(chart, { exchange, symbol, timeframe }); // source intrabar des VPFR
    if (chartLayoutStore.getState().focus === slot) setFocusChart(slot);

    // Indicateurs : abonnement qui CAPTURE `exchange` (recréé à chaque changement de données
    // pour lire la bonne source). Chaque slot calcule sur SON buffer.
    // KLineChart 9 termine la géométrie des panneaux dans une promesse après
    // createIndicator. Mesurés tout de suite, leurs en-têtes se superposent en
    // (2, 2) jusqu'au tick suivant, indéfiniment sur un marché fermé.
    const placerLegendes = createRafThrottle(() => {
      indicators.rafraichirHauteurs();
      paneHeaders.sync();
      overlayLegend.sync();
    }, { minIntervalMs: 0 });
    const synchroniserCalques = (bougies: Candle[], forcer = false) => {
      const visibles = indicatorsStore.getState().indicators.filter((i) => !i.masque);
      indicators.sync(visibles, bougies, exchange, forcer);
      placerLegendes.trigger();
    };
    const unsubscribeIndicators = indicatorsStore.subscribe(() => synchroniserCalques(store.getState().candles));

    // Symbole de référence des indicateurs croisés (statistical) : en changer modifie la clé
    // de cache aux `refClose` → recalcul immédiat des indicateurs affichés (sinon ils
    // n'actualiseraient qu'à la prochaine bougie). Recompute direct (patron macroHistory) :
    // aucune instance ajoutée/retirée, juste des valeurs à re-résoudre via l'aux fraîchement fetché.
    const unsubscribeRefSymbol = refSymbolStore.subscribe(() => {
      indicators.recompute(indicatorsStore.getState().indicators, store.getState().candles, exchange);
    });

    // Échelle de l'axe prix (partagée) : appliquée à l'instance + propagée au footprint.
    const applyPriceScale = (type: PriceScaleType): void => {
      chart.setStyles({ yAxis: { type: Y_AXIS_TYPE[type] } });
      orderflow?.setAxisType(type);
      profilHl?.onViewport();
    };
    const unsubscribePriceScale = priceScaleStore.subscribe((state) => applyPriceScale(state.type));

    // ── ORDERFLOW réservé au slot FOCUS (perf) ─────────────────────────────
    // Créé/détruit selon (ce slot est focus) ET (toggle Orderflow global actif). Lit le
    // buffer de CE slot (store injecté). Recréé au changement de focus/toggle, jamais par tick.
    // Chargement PARESSEUX à la première activation (défaut OFF) pour préserver le budget initial.
    let orderflow: OrderflowController | null = null;
    let chargementOrderflow: Promise<typeof import("./orderflow")> | null = null;
    const ensureOrderflow = (): void => {
      const { enabled, alerteCvdDemandee } = orderflowStore.getState();
      const want = chartLayoutStore.getState().focus === slot && (enabled || alerteCvdDemandee);
      if (want && !orderflow) {
        chargementOrderflow ??= import("./orderflow").catch((erreur: unknown) => {
          chargementOrderflow = null;
          throw erreur;
        });
        void chargementOrderflow
          .then(({ OrderflowController }) => {
            if (cancelled || orderflow !== null) return;
            const { enabled: e2, alerteCvdDemandee: a2 } = orderflowStore.getState();
            if (!(chartLayoutStore.getState().focus === slot && (e2 || a2))) return;
            orderflow = new OrderflowController(chart, container, canvas, symbol, store, replayAdapter);
            orderflow.setAxisType(priceScaleStore.getState().type);
            orderflow.setEnabled(true);
            if (store.getState().candles.length > 0) orderflow.onCandles();
          })
          .catch((erreur: unknown) => console.warn("[AXIOM] Orderflow : contrôleur non chargé", erreur));
      } else if (!want && orderflow) {
        orderflow.dispose();
        orderflow = null;
      }
    };
    const unsubscribeFocusOf = chartLayoutStore.subscribe(ensureOrderflow);
    const unsubscribeOrderflow = orderflowStore.subscribe(ensureOrderflow);

    // ── Contrôleurs LOURDS : slot MAÎTRE uniquement (lisent les stores globaux) ──
    // Garde anti-course : les callbacks asynchrones (backfill, pagination, resync, chargement
    // paresseux des contrôleurs) ne doivent rien faire après le teardown. Sert aussi de garde
    // d'idempotence au teardown lui-même. Déclarée AVANT les contrôleurs : `assurerLiqHeat`
    // la lit dès la première activation.
    let cancelled = false;
    let compare: CompareController | null = null;
    let volumeProfile: VolumeProfileController | null = null;
    let liqHeat: LiquidationHeatController | null = null;
    let profilHl: ProfilPrixHlController | null = null;
    let retirerProfilHl: (() => void) | null = null;
    let depthHeat: DepthHeatController | null = null;
    let distLignes: NiveauxLignesController | null = null;
    let paperLignes: NiveauxLignesController | null = null;
    let niveauxLignes: NiveauxLignesController | null = null;
    let revenue: RevenueController | null = null;
    let macro: MacroController | null = null;
    let derivativesChart: DerivativesChartController | null = null;
    let unsubscribeCompare: (() => void) | null = null;
    let unsubscribeVolumeProfile: (() => void) | null = null;
    let unsubscribeLiqHeat: (() => void) | null = null;
    let unsubscribeLiqHeatEst: (() => void) | null = null;
    let unsubscribeLiqHeatHl: (() => void) | null = null;
    let unsubscribeDepthHeat: (() => void) | null = null;
    let unsubscribeDistLignes: (() => void) | null = null;
    let unsubscribePaperLignes: (() => void) | null = null;
    let unsubscribeNiveaux: (() => void) | null = null;
    let unsubscribeRevenue: (() => void) | null = null;
    let unsubscribeMacro: (() => void) | null = null;
    let unsubscribeMacroHistory: (() => void) | null = null;
    let unsubscribeFib: (() => void) | null = null;

    // Ces deux calques lisent leurs couleurs au dessin. Les repeindre aussi marché fermé.
    const repeindreVolumes = () => {
      orderflow?.onViewport();
      volumeProfile?.onViewport();
    };
    const unsubscribeThemeVolumes = themeStore.subscribe(repeindreVolumes);

    // La courbe recadre l'axe Y sur les clôtures. À largeur constante KLineChart
    // n'émet pas OnVisibleRangeChange : réaligner aussi les calques canvas du slot.
    const unsubscribeChartStyle = chartStyleStore.subscribe(({ mode }) => {
      chart.setStyles({ candle: { type: typePrix(mode) } });
      cacherEncart();
      repeindreVolumes();
      liqHeat?.onViewport();
      profilHl?.onViewport();
      depthHeat?.onViewport();
      distLignes?.onViewport();
      paperLignes?.onViewport();
      niveauxLignes?.onViewport();
    });

    if (isMaster) {
      compare = new CompareController(chart, exchange, timeframe);
      unsubscribeCompare = compareStore.subscribe((state) => compare?.sync(state.symbols));

      volumeProfile = new VolumeProfileController(chart, container, vpCanvas);
      volumeProfile.setEnabled(volumeProfileStore.getState().enabled);
      unsubscribeVolumeProfile = volumeProfileStore.subscribe((state) => volumeProfile?.setEnabled(state.enabled));

      // La projection explicite de FUT survit à la fermeture du panneau.
      // Seul le maître participe et un import tardif ne doit jamais recréer un ancien filtre.
      const synchroniserProfil = () => {
        profilHl?.dispose();
        profilHl = null;
        const { projection } = profilPrixHlStore.getState();
        if (!projection || replayGen) return;
        void import("./profilPrixHl").then(({ ProfilPrixHlController }) => {
          if (cancelled || profilHl || profilPrixHlStore.getState().projection !== projection) return;
          profilHl = new ProfilPrixHlController(chart, container, projection);
        }).catch(() => {
          if (!cancelled && profilPrixHlStore.getState().projection === projection) {
            profilPrixHlStore.getState().projeter(null);
            pousserToast("Profil Hyperliquid indisponible. Réessayez depuis FUT.");
          }
        });
      };
      retirerProfilHl = profilPrixHlStore.subscribe(synchroniserProfil);
      synchroniserProfil();

      // Une seule instance pour les trois couches. Pendant l'import, les bascules
      // peuvent changer ou le graphe peut disparaître. Relire la demande à l'arrivée.
      let chargementLiqHeat = false;
      const carteDemandee = () => !cancelled && (
        liqMarksStore.getState().actif || liqEstStore.getState().actif || hlLiqStore.getState().actif
      );
      const assurerLiqHeat = async (): Promise<void> => {
        if (liqHeat || chargementLiqHeat || !carteDemandee()) return;
        chargementLiqHeat = true;
        try {
          const { LiquidationHeatController } = await import("./liquidationHeat");
          if (!carteDemandee()) return;
          liqHeat = new LiquidationHeatController(chart, container, liqCanvas);
          liqHeat.setEnabled(liqMarksStore.getState().actif);
        } catch {
          liqHeat?.dispose();
          liqHeat = null;
          if (carteDemandee()) pousserToast("Carte des liquidations indisponible. Rechargez la page pour réessayer.");
        } finally {
          chargementLiqHeat = false;
        }
      };
      unsubscribeLiqHeat = liqMarksStore.subscribe((state, precedent) => {
        if (state.actif === precedent.actif) return;
        if (liqHeat) liqHeat.setEnabled(state.actif);
        else if (state.actif) void assurerLiqHeat();
      });
      // Une fois monté, le contrôleur suit lui-même LIQEST et LIQHL.
      const activerCouche = (state: { actif: boolean }, precedent: { actif: boolean }) => {
        if (state.actif && !precedent.actif) void assurerLiqHeat();
      };
      unsubscribeLiqHeatEst = liqEstStore.subscribe(activerCouche);
      unsubscribeLiqHeatHl = hlLiqStore.subscribe(activerCouche);
      void assurerLiqHeat();

      // Heatmap de liquidité du carnet (BOOK) : chargement PARESSEUX comme la heatmap des
      // liquidations. Le module importé démarre lui-même l'échantillonnage (buffer de
      // colonnes) ; ici on ne construit que le contrôleur canvas. La promesse est mémorisée
      // pour qu'une double activation pendant l'import ne construise pas deux contrôleurs,
      // et l'état `actif` est relu à l'arrivée du module (bascule OFF entre-temps).
      let chargementDepthHeat: Promise<void> | null = null;
      const assurerDepthHeat = (): Promise<void> => {
        chargementDepthHeat ??= import("./depthHeat")
          .then(({ DepthHeatController }) => {
            if (cancelled || depthHeat !== null) return;
            depthHeat = new DepthHeatController(chart, container, depthHeatCanvas);
          })
          .catch((erreur: unknown) => {
            chargementDepthHeat = null; // chunk introuvable (déploiement, réseau) : la prochaine bascule réessaie
            throw erreur;
          });
        return chargementDepthHeat;
      };
      const synchroniserDepthHeat = (actif: boolean): void => {
        if (!actif) {
          depthHeat?.setEnabled(false);
          return;
        }
        void assurerDepthHeat()
          .then(() => {
            if (!cancelled) depthHeat?.setEnabled(depthHeatStore.getState().actif);
          })
          .catch((erreur: unknown) => console.warn("[AXIOM] BOOK : heatmap du carnet non chargée", erreur));
      };
      // `rev` bouge ≤1/s pendant l'activation : seul le changement d'`actif` nous concerne.
      unsubscribeDepthHeat = depthHeatStore.subscribe((state, precedent) => {
        if (state.actif !== precedent.actif) synchroniserDepthHeat(state.actif);
      });
      if (depthHeatStore.getState().actif) synchroniserDepthHeat(true);

      // Overlay DIST (bandes VaR) : lignes de prix horizontales calculées depuis les bougies du
      // maître (même moteur `distVar` que la fenêtre). Toggle persisté (distOverlayStore, défaut OFF).
      distLignes = new NiveauxLignesController(chart, container, distLignesCanvas, fournisseurDistLignes);
      distLignes.setEnabled(distOverlayStore.getState().actif);
      unsubscribeDistLignes = distOverlayStore.subscribe((state) => distLignes?.setEnabled(state.actif));

      // Overlay PAPER (ordres/positions) : lignes du symbole courant, réactives au store paper.
      // Toggle éphémère (paperOverlayStore, défaut ON).
      paperLignes = new NiveauxLignesController(chart, container, paperLignesCanvas, fournisseurPaperLignes);
      paperLignes.setEnabled(paperOverlayStore.getState().actif);
      unsubscribePaperLignes = paperOverlayStore.subscribe((state) => paperLignes?.setEnabled(state.actif));

      // Overlays de niveaux (niveaux clés…) : fournisseur scellé à l'identité CAPTURÉE de ce run,
      // code des sources chargé à la première activation, coupé en rejeu (niveaux live ≠ jour rejoué).
      niveauxLignes = new NiveauxLignesController(chart, container, niveauxCanvas, creerFournisseurNiveauxSlot({ exchange, symbol }));
      const appliquerNiveaux = (state: NiveauxOverlaysState): void =>
        niveauxLignes?.setEnabled(replayGen === 0 && overlaysNiveauxActifs(state));
      appliquerNiveaux(niveauxOverlaysStore.getState());
      unsubscribeNiveaux = niveauxOverlaysStore.subscribe(appliquerNiveaux);
      accroche.lignes = () => niveauxLignes?.lignesAffichees() ?? [];

      revenue = new RevenueController(chart, symbol);
      revenue.setEnabled(revenueStore.getState().enabled);
      unsubscribeRevenue = revenueStore.subscribe((state) => revenue?.setEnabled(state.enabled));

      macro = new MacroController(chart);
      macro.sync(macroOverlayStore.getState().enabled);
      unsubscribeMacro = macroOverlayStore.subscribe((state) => macro?.sync(state.enabled));
      unsubscribeMacroHistory = macroHistoryStore.subscribe(() => macro?.onCandles());

      // Réglages Fibonacci : re-rend les overlays Fibo tracés (toutes instances).
      unsubscribeFib = fibStore.subscribe((state) => redrawFibOverlays(state.rev));
    }

    // Contrôleur dérivés SUR le chart (OI + funding), AUTONOME (s'abonne lui-même) — sur
    // TOUS les slots (plus seulement le maître) : un slot secondaire doit pouvoir afficher
    // ses propres sous-panes OI/FRATE. Le fetch Coinalyze est mémoïsé par symbole
    // (derivatives.ts) pour ne pas doubler les appels quand deux slots partagent le même actif.
    derivativesChart = new DerivativesChartController(chart, symbol, store);

    // Garde anti-course : déclarée plus haut (avant les contrôleurs, dont le chargement
    // paresseux la lit dès la première activation).
    let unsubscribe: Unsubscribe | null = null;
    let unsubscribeExtensionChaud: (() => void) | null = null;
    let unsubscribeExtensionAlertes: (() => void) | null = null;
    let relanceExtension: { programmer: () => void; annuler: () => void } | null = null;
    setLimiteKrakenVisible(false);
    // Chien de garde du backfill : coupé par `teardownData` si le run d'effet s'arrête
    // pendant que la requête REST est encore en vol.
    let annulerDelaiBackfill: (() => void) | null = null;
    // Pages d'historique Twelve Data (scroll, extension de session) : coupées au démontage.
    const pagination = new AbortController();
    // En replay, ce slot lit le MOTEUR de rejeu (même surface IExchangeAdapter → tout le
    // pipeline live fonctionne inchangé) au lieu du flux WS de l'exchange ; sinon la source
    // du slot. Le footprint/CVD (OrderflowController) résout le même adaptateur de son côté.
    // 1) Backfill REST, puis 2) live WS.
    // La résolution de l'adaptateur passe elle aussi dans la chaîne Promise : une source
    // persistée invalide qui ferait lever `getAdapter` devient un état d'erreur récupérable.
    const prepared = marchePrepareRef.current;
    marchePrepareRef.current = null;
    const chargerBougies = (identity: MarketIdentity & { speculative?: true }) => {
      // Twelve Data : demande prioritaire sur les cotations, annulable par le délai comme par
      // le démontage (elle quitte alors la file du quota sans consommer de crédit). Le délai
      // part à l'obtention du créneau ; une attente annoncée au-delà est refusée d'emblée.
      if (!replayAdapter && identity.exchange === "twelvedata") {
        const { promesse, couper } = chargerAuCreneau(
          (controle) => fetchKlinesTwelveData(identity.symbol, identity.timeframe, { limit: 500 }, {
            ...controle, priorite: "graphe", attenteMaxMs: BACKFILL_TIMEOUT_MS,
          }),
          (travail) => avecDelai(travail, BACKFILL_TIMEOUT_MS),
        );
        if (cancelled) couper();
        else annulerDelaiBackfill = couper;
        return promesse;
      }
      const adapter = replayAdapter ?? getAdapter(identity.exchange);
      const { promesse, annuler } = avecDelai(
        adapter.fetchKlines(identity.symbol, identity.timeframe, { limit: 500 }),
        delaiEssaiMs(identity),
      );
      if (cancelled) annuler();
      else annulerDelaiBackfill = annuler;
      return promesse;
    };
    Promise.resolve()
      .then(async () => {
        if (cancelled) return null;
        if (replayAdapter) {
          const candles = await chargerBougies(requestedIdentity);
          if (candles.length === 0) throw new Error("historique vide");
          return { identity: requestedIdentity, candles };
        }
        if (prepared && sameMarketIdentity(prepared.identity, requestedIdentity)) return prepared;
        // Catalogue source prioritaire seul à froid ; les autres places ne servent qu'au repli.
        const candidats = await resolveMarketCandidatesProgressifs(requestedIdentity);
        return chargerAvecRepli(candidats, chargerBougies, () => {
          const state = store.getState();
          return cancelled || state.dataLoad.requestId !== requestId ||
            !sameMarketIdentity(marketIdentity(state), requestedIdentity);
        });
      })
      .then((result) => {
        if (cancelled || result === null) return;
        const current = store.getState();
        if (
          current.dataLoad.requestId !== requestId ||
          !sameMarketIdentity(marketIdentity(current), requestedIdentity)
        ) return;
        // Les contrôleurs, capacités, dessins et abonnements ferment l'identité du cycle.
        // Publier d'abord celle effectivement chargée puis recréer ces consommateurs.
        if (!sameMarketIdentity(result.identity, requestedIdentity)) {
          marchePrepareRef.current = result;
          current.setMarket(result.identity);
          return;
        }
        const { candles } = result;
        const adapter = replayAdapter ?? getAdapter(exchange);
        chart.setPriceVolumePrecision(estSerieDominance ? DECIMALES_SERIE_POURCENTAGE : derivePricePrecision(candles), 0);
        remplacerBougies(candles);
        // Le store et la série deviennent « ready » dans le même tour JS. Si l'identité
        // a changé depuis la garde ci-dessus, le commit est refusé et le chart est repurgé.
        if (!store.getState().completeDataLoad(requestedIdentity, requestId, candles)) {
          viderGraphe();
          return;
        }
        if (exchange === "kraken") setLimiteKrakenVisible(true);
        if (isMaster && !replayAdapter) {
          void import("./prixRecents").then(({ garderReleve }) => {
            if (!cancelled) garderReleve(requestedIdentity, candles);
          }).catch(() => { /* Un aperçu hors ligne ne doit jamais interrompre la cotation. */ });
        }

        // Préservation best-effort du cadrage (même source ET même actif — un changement
        // de TF conserve le zoom relatif). Sur un vrai changement d'actif, klinecharts ne
        // réinitialise jamais lui-même barSpace/offsetRightDistance (seul le range visible
        // l'est) : sans ce `else`, le cadrage de l'actif précédent reste appliqué tel quel
        // et peut produire un range visible dégénéré sur la nouvelle série (axe qui ne
        // s'adapte plus, bougies minuscules ou disparues).
        const vp = lastViewport.get(slot);
        try {
          if (vp && vp.exchange === exchange && vp.symbol === symbol) {
            chart.setBarSpace(vp.barSpace);
            chart.setOffsetRightDistance(vp.offsetRight);
          } else {
            chart.setBarSpace(defaultBarSpace);
            chart.setOffsetRightDistance(defaultOffsetRight);
          }
        } catch {
          /* best-effort */
        }

        // Rejoue les dessins sauvegardés de CE slot (bougies posées : ancrage valide).
        restoreDrawings(chart, exchange, symbol);
        // Indicateurs actifs sur le buffer de CE slot. `forceRecompute` : un backfill
        // charge un TOUT NOUVEAU buffer (nouvel actif/TF/source) — une instance à
        // params inchangés doit être recalculée quand même, sinon elle garde
        // l'`extendData` de l'ANCIEN actif (échelle de prix potentiellement sans
        // rapport) et fausse l'auto-scale de l'axe Y du pane prix.
        synchroniserCalques(candles, true);
        // Orderflow (si ce slot est focus + activé) : reseed CVD + trades.
        ensureOrderflow();
        orderflow?.onCandles();
        // Échelle d'axe : réapplique l'échelle partagée courante au nouveau jeu de données.
        applyPriceScale(priceScaleStore.getState().type);
        // Contrôleurs lourds (maître).
        compare?.sync(compareStore.getState().symbols);
        volumeProfile?.onCandles();
        revenue?.onCandles();
        macro?.onCandles();

        // L'extension de session (ci-dessous) réapplique TOUT le buffer au graphe :
        // pendant qu'elle tourne, la pagination au scroll est mise en attente pour ne
        // pas préfixer des bougies que ce `applyNewData` va déjà contenir, et rien n'est
        // recalculé : sur N+M bougies d'un graphe qui en affiche N, chaque barre lirait la
        // valeur d'une bougie M barres plus ancienne.
        let extensionSessionEnCours = false;

        // Indicateurs et contrôleurs recalculés sur le buffer affiché.
        const rafraichir = (buffer: Candle[]): void => {
          indicators.recompute(indicatorsStore.getState().indicators, buffer, exchange);
          orderflow?.onCandles();
          compare?.onCandles();
          volumeProfile?.onCandles();
          revenue?.onCandles();
          macro?.onCandles();
        };

        // Une page d'historique ANTÉRIEURE à `avantTime`, préfixée au buffer du slot
        // (store + indicateurs + contrôleurs). Chemin PARTAGÉ par la pagination au
        // scroll et par l'extension de session ci-dessous. Rend les bougies ajoutées.
        const chargerPlusAncien = async (avantTime: number, limit: number): Promise<Candle[]> => {
          // Twelve Data : prioritaire sur les cotations et annulée au démontage, comme le backfill.
          const fetched = await chargerPageAncienne(adapter, symbol, timeframe, { limit, endTime: avantTime - 1 }, pagination.signal)
            .catch((err: unknown) => { if (cancelled) return []; throw err; });
          if (cancelled || !isMarketDataReady(store.getState(), requestedIdentity, requestId)) return [];
          const older = bougiesAvantBuffer(fetched, store.getState().candles, avantTime);
          if (older.length === 0) {
            if (doitSignalerLimiteKraken(exchange, limit, 0)) setLimiteKrakenVisible(true);
            return [];
          }
          const merged = older.concat(store.getState().candles);
          store.getState().setCandles(merged);
          if (!extensionSessionEnCours) rafraichir(merged);
          return older;
        };

        // Pagination historique (scroll gauche) — prépend au buffer + au graphe.
        chart.setLoadDataCallback((params) => {
          const leftmost = params.data;
          if (params.type !== LoadDataType.Forward || !leftmost) {
            params.callback([], false);
            return;
          }
          const beforeFetch = store.getState();
          if (
            extensionSessionEnCours ||
            !isMarketDataReady(beforeFetch, requestedIdentity, requestId) ||
            beforeFetch.candles.length >= paginationMaxCandles
          ) {
            params.callback([], extensionSessionEnCours);
            return;
          }
          chargerPlusAncien(leftmost.timestamp, paginationLimit)
            .then((older) => {
              params.callback(older.map(toKLineData), older.length > 0);
            })
            .catch((err) => {
              if (!cancelled) params.callback([], true);
              console.error("[AXIOM] pagination historique échouée", err);
            });
        });

        // Extension du backfill aux sessions UTC ENTIÈRES et aux AMORCES longues. Le
        // backfill initial est borné à 500 bougies : en 1 min il démarre en milieu de
        // journée, la VWAP s'ancre alors au mauvais endroit et les pivots lisent une
        // veille tronquée ; AXIS (EMA 200, ADX de Wilder, position tenue) y rend des
        // signaux qui diffèrent de la série longue mesurée par ses tests. On ne remonte
        // QUE si une définition l'exige (coût réseau inchangé sinon), jamais au-delà de
        // la veille (`cibleSessionUTC`) ni de l'amorce déclarée (`amorceMinimale`).
        // Lancé APRÈS le premier rendu : le chien de garde du gate G1 n'est pas allongé.
        const etendreHistorique = async (cible: number | undefined, bougiesMin: number | undefined): Promise<void> => {
          const tfMs = pasBougiesMs(store.getState().candles.length >= 2 ? store.getState().candles : candles);
          const lisible = (etat: ReturnType<typeof store.getState>): boolean =>
            isMarketDataReady(etat, requestedIdentity, requestId) && etat.candles.length < paginationMaxCandles;
          await etendreSessionJusqua({
            cible,
            bougiesMin,
            tfMs,
            limitePage: paginationLimit,
            lirePremierTime: () => {
              const etat = store.getState();
              return lisible(etat) ? etat.candles[0]?.time : undefined;
            },
            lireNombre: () => store.getState().candles.length,
            chargerPlusAncien: async (avantTime, limit) =>
              (await chargerPlusAncien(avantTime, limit)).length,
            estAnnule: () => cancelled,
          });
        };

        // Alertes A2 (12 novembre 2026) : la vue PRINCIPALE remonte aussi l'historique des
        // indicateurs des alertes actives de son marché, affichés ou non, et publie l'état de son
        // extension pour la clé de ce marché (en cours, puis terminée avec les bougies obtenues) :
        // le runtime des alertes n'évalue pas pendant la remontée, et évalue, en le disant, une
        // def dont la place n'a pas l'amorce. Une vue secondaire ne sert aucune alerte.
        const marcheSlot = { exchange, symbol, timeframe };
        const ordonnanceurExtension = creerOrdonnanceurExtension({
          estAnnule: () => cancelled,
          peutLancer: () => isMarketDataReady(store.getState(), requestedIdentity, requestId),
          executer: () => passeExtension({
            lireBuffer: () => store.getState().candles,
            lireIds: () => indicateursExtension(indicatorsStore.getState().indicators.map((i) => i.defId), alertsStore.getState().defs, marcheSlot, Date.now(), isMaster),
            etendre: etendreHistorique,
            marquerEnCours: (enCours) => {
              extensionSessionEnCours = enCours;
            },
            estValide: () => !cancelled && isMarketDataReady(store.getState(), requestedIdentity, requestId),
            appliquer: (complet) => {
              remplacerBougies(complet);
              rafraichir(complet);
            },
            publier: (etat) => {
              if (isMaster && !cancelled) publierExtension({ cle: cleMarcheGraphe(marcheSlot), ...etat });
            },
            relancer: () => relanceExtension?.programmer(),
            annulerRelance: () => relanceExtension?.annuler(),
          }),
        });
        relanceExtension = creerRelanceExtension(() => ordonnanceurExtension.demander(), RELANCE_EXTENSION_MS);

        unsubscribeExtensionChaud = indicatorsStore.subscribe(() => {
          ordonnanceurExtension.demander();
        });
        // Relancée quand la LISTE TRIÉE des indicateurs d'alerte du marché change, pas à chaque
        // armement ni tir (qui réécrivent les définitions) : correction 3 de la critique.
        if (isMaster) unsubscribeExtensionAlertes = surIndicateursAlertes(marcheSlot, () => ordonnanceurExtension.demander());
        ordonnanceurExtension.demander();

        const onKline = (candle: Candle) => {
          // Un callback WS peut être déjà en file lors du changement de symbole. La garde
          // identité+révision empêche ce dernier tick de repeupler le buffer invalidé.
          if (!store.getState().upsertCandleFor(requestedIdentity, requestId, candle)) return;
          // Coalescence rAF des ticks intra-bougie ; flush IMMÉDIAT à la clôture pour
          // finaliser exactement la bougie fermée sur le graphe.
          if (candle.closed) {
            updateThrottle.flushNow();
          } else {
            updateThrottle.trigger();
            // Recalcul indicateurs intra-bougie, throttlé 500 ms (leading+trailing) : la
            // bougie en formation bouge, on veut le RSI/etc. à jour sans recalculer à
            // chaque tick WS. La clôture (branche ci-dessus) garde `recompute` direct.
            // Extension de session en cours : recalcul différé à sa réapplication finale.
            if (!extensionSessionEnCours) indicators.recomputeThrottled(indicatorsStore.getState().indicators, store.getState().candles, exchange);
          }

          orderflow?.onTick();

          if (candle.closed && !extensionSessionEnCours) {
            indicators.recompute(indicatorsStore.getState().indicators, store.getState().candles, exchange);
            compare?.onCandles();
            volumeProfile?.onCandles();
            revenue?.onCandles();
            macro?.onCandles();
          }
        };

        // Resync post-reconnexion WS : prepareResyncApply encode la règle
        // (appliquer si fetched.length > 0, jamais sur égalité de longueur seule).
        // Buffer de même cardinalité peut avoir un contenu différent → CVD reseed
        // via orderflow.onCandles → refreshCvd. Lot A0.4.
        const onResync = (fetched: Candle[]) => {
          if (cancelled || !isMarketDataReady(store.getState(), requestedIdentity, requestId)) return;
          const merged = prepareResyncApply(store.getState().candles, fetched);
          if (!merged) return;
          store.getState().setCandles(merged);
          remplacerBougies(merged);
          orderflow?.onCandles();
          indicators.recompute(indicatorsStore.getState().indicators, merged, exchange);
          compare?.onCandles();
          volumeProfile?.onCandles();
          revenue?.onCandles();
          macro?.onCandles();
        };

        const subscribeKline = adapter.subscribeKline as SubscribeKlineAvecResync;
        unsubscribe = subscribeKline(symbol, timeframe, onKline, onResync);
      })
      .catch((err) => {
        if (cancelled) return;
        const failed = store.getState().failDataLoad(
          requestedIdentity,
          requestId,
          dataLoadErrorMessage(err),
        );
        if (failed) {
          viderGraphe();
          chart.setLoadDataCallback((params) => params.callback([], false));
        }
        console.error("[AXIOM] Échec du backfill", err);
      });

    // Teardown de la couche DONNÉES : tout sauf le chart. Exposé via `teardownDataRef` pour
    // que le cleanup MONTAGE puisse l'exécuter AVANT `dispose(chart)` au démontage. Le drapeau
    // `cancelled` garantit l'idempotence (invoqué au plus une fois par run d'effet).
    const teardownData = (): void => {
      if (cancelled) return;
      cancelled = true;
      annulerDelaiBackfill?.();
      pagination.abort();
      placerLegendes.dispose();
      indicators.dispose();
      unsubscribeIndicators();
      unsubscribeExtensionChaud?.();
      unsubscribeExtensionAlertes?.();
      relanceExtension?.annuler();
      unsubscribeRefSymbol();
      unsubscribePriceScale();
      unsubscribeChartStyle();
      unsubscribeThemeVolumes();
      unsubscribeFocusOf();
      unsubscribeOrderflow();
      unsubscribeCompare?.();
      unsubscribeVolumeProfile?.();
      retirerProfilHl?.();
      profilHl?.dispose();
      unsubscribeLiqHeat?.();
      unsubscribeLiqHeatEst?.();
      unsubscribeLiqHeatHl?.();
      unsubscribeDepthHeat?.();
      unsubscribeDistLignes?.();
      unsubscribePaperLignes?.();
      unsubscribeNiveaux?.();
      accroche.lignes = () => [];
      unsubscribeRevenue?.();
      unsubscribeMacro?.();
      unsubscribeMacroHistory?.();
      unsubscribeFib?.();
      derivativesChart?.dispose();
      macro?.dispose();
      revenue?.dispose();
      liqHeat?.dispose();
      depthHeat?.dispose();
      distLignes?.dispose();
      paperLignes?.dispose();
      niveauxLignes?.dispose();
      volumeProfile?.dispose();
      compare?.dispose();
      orderflow?.dispose();
      if (unsubscribe) unsubscribe();
      // Purge les dessins de l'ANCIEN symbole sur CETTE instance réutilisée (persist-safe :
      // le stockage n'est PAS écrasé ; marqueurs éco + indicateurs préservés). Rejoués par
      // `restoreDrawings` au prochain run si on revient sur ce symbole.
      purgeChartDrawings(chart);
      // Capture le cadrage courant (restauré au prochain run/montage même source).
      try {
        lastViewport.set(slot, {
          exchange,
          symbol,
          barSpace: chart.getBarSpace(),
          offsetRight: chart.getOffsetRightDistance(),
        });
      } catch {
        lastViewport.delete(slot);
      }
    };
    teardownDataRef.current = teardownData;
    return teardownData;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exchange, symbol, timeframe, replayGen, isMaster, retryRevision, ccdataDataRevision]);

  return (
    // Conteneur relatif : le graphe le remplit ; les canvases se superposent
    // (pointer-events:none → pan/zoom passent au graphe). Clic = focus de ce slot.
    <div
      ref={containerRef}
      data-clotures={clotures.disponible}
      data-mobile={mobile}
      data-unite={estSerieDominance ? "%" : undefined}
      className={`relative h-full w-full bg-bg ${isFocus && layout !== "1" ? "ring-1 ring-accent/70 ring-inset" : ""}`}
      onPointerDownCapture={() => {
        if (chartLayoutStore.getState().focus !== slot) chartLayoutStore.getState().setFocus(slot);
        setFocusChart(slot);
      }}
      // Double-clic sur un pane d'indicateur → ses réglages, geste de référence des
      // terminaux de charting. Auparavant il fallait passer par le menu latéral, section
      // « Actifs », puis retrouver la bonne instance dans la liste (revue § 5.1).
      onDoubleClick={(e) => {
        const chart = mountRef.current?.chart;
        const boite = containerRef.current?.getBoundingClientRect();
        if (!chart || !boite) return;
        // Mêmes instances que celles qui portent un ⚙ : une stratégie ou une def sans
        // paramètre n'a pas d'éditeur, le double-clic ouvrirait un menu sur rien.
        const panes = indicatorsStore
          .getState()
          .indicators.filter((i) => {
            const def = getIndicator(i.defId);
            return def?.pane !== "overlay" && estReglable(def);
          })
          .map((i) => ({ instanceId: i.instanceId, boite: chart.getSize(axiomPaneId(i.instanceId)) }));
        const cible = instancePourY(e.clientY - boite.top, panes);
        if (cible !== null) indicatorMenuUiStore.getState().ouvrirSurInstance(cible);
      }}
    >
      {/* Le profil a sa propre bande après l'axe. Le moteur garde la main sur le zoom et le défilement. */}
      {/* Les chiffres tabulaires du terminal élargissent le texte du canvas à l'écran, mais
          pas celui qui le mesure hors DOM (annotations AXIS). Garder la même police sur les deux. */}
      <div ref={chartRef} className="axiom-kline absolute inset-0 touch-none"
        style={{ right: profilVisible ? "clamp(44px, 14%, 156px)" : 0, fontVariantNumeric: "normal" }} />
      {/* Bannière REPLAY (roadmap 4.4) : visible tant que ce slot rejoue un jour passé. */}
      {replayLabel !== "" && (
        <div className="pointer-events-none absolute left-1/2 top-1 z-20 -translate-x-1/2 rounded border border-accent/60 bg-surface/90 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-accent backdrop-blur">
          ⏵ REPLAY · {replayLabel}
        </div>
      )}
      {/* Orderflow réservé au slot focus (perf) : badge explicite sur les AUTRES slots pour
          rappeler pourquoi leur footprint/CVD est inactif. Masqué en mono-chart (un seul
          slot = toujours le focus, le badge serait toujours absent de toute façon). */}
      {orderflowEnabled && !isFocus && layout !== "1" && (
        <div className="pointer-events-none absolute right-1 top-1 z-20 rounded border border-border bg-surface/80 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-text-dim">
          Orderflow · slot focus
        </div>
      )}
      {isMaster ? (
        <SymbolBanner onClotures={clotures.disponible ? clotures.basculer : undefined} />
      ) : (
        <SecondaryHeader
          exchange={exchange}
          symbol={symbol}
          timeframe={timeframe}
          onChangeSymbol={onChangeSymbol}
          onChangeTimeframe={onChangeTimeframe}
          mobile={mobile}
        />
      )}
      <canvas ref={vpCanvasRef} className="pointer-events-none absolute inset-0" style={{ display: "none" }} />
      <canvas ref={liqCanvasRef} className="pointer-events-none absolute inset-0" style={{ display: "none" }} />
      <canvas ref={depthHeatCanvasRef} className="pointer-events-none absolute inset-0" style={{ display: "none" }} />
      <canvas ref={distLignesCanvasRef} className="pointer-events-none absolute inset-0" style={{ display: "none" }} />
      <canvas ref={paperLignesCanvasRef} className="pointer-events-none absolute inset-0" style={{ display: "none" }} />
      <canvas ref={niveauxCanvasRef} className="pointer-events-none absolute inset-0" style={{ display: "none" }} />
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0" style={{ display: "none" }} />
      <canvas ref={xhairCanvasRef} className="pointer-events-none absolute inset-0" />
      {limiteKrakenVisible && (
        <div
          data-chart-status="partial"
          role="status"
          className="pointer-events-none absolute bottom-8 left-1/2 z-20 max-w-[calc(100%-1rem)] -translate-x-1/2 rounded border border-warn/60 bg-surface/90 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-warn backdrop-blur"
        >
          PARTIAL · {MESSAGE_LIMITE_KRAKEN}
        </div>
      )}
      {clotures.fiche}
      <ChartDataStatusOverlay
        key={dataLoad.requestId}
        state={dataLoad}
        apercu={isMaster && !replayGen}
        requested={{ exchange, symbol, timeframe }}
        onRetry={() => {
          if (exchange !== "synthetic" && exchange !== "twelvedata" && !replayGen) {
            // Un échec de catalogue est sinon réutilisé pendant 30 s.
            void fetchMarketCatalog({ force: true });
          }
          setRetryRevision((revision) => revision + 1);
        }}
      />
    </div>
  );
}

const ApercuCours = lazy(() => import("./ApercuCours").catch(() => ({ default: () => null })));

function identityLabel(identity: MarketIdentity): string {
  return `${identity.symbol} · ${identity.timeframe} · ${identity.exchange}`;
}

/**
 * Cache intégralement la série impérative tant que son identité n'est pas confirmée.
 * L'opacité est volontairement totale : même le frame précédant le cleanup de l'ancien
 * effet ne peut pas présenter ses bougies sous le nouvel en-tête React.
 */
function ChartDataStatusOverlay({
  apercu,
  state,
  requested,
  onRetry,
}: {
  apercu: boolean;
  state: MarketDataLoadState;
  requested: MarketIdentity;
  onRetry: () => void;
}) {
  const requestMatches = sameMarketIdentity(state.requested, requested);
  const status = requestMatches && state.status !== "idle" ? state.status : "loading";
  const [lent, setLent] = useState(false);
  useEffect(() => {
    if (status !== "loading") return;
    const delai = window.setTimeout(() => setLent(true), 6000);
    return () => window.clearTimeout(delai);
  }, [status]);
  if (status === "ready" && sameMarketIdentity(state.loaded, requested)) return null;

  const hiddenSnapshot = state.loaded;
  const isError = status === "error";

  return (
    <div
      className="absolute inset-0 z-10 flex items-center justify-center bg-bg px-4"
      data-chart-status={status}
      data-stale={hiddenSnapshot !== null ? "true" : "false"}
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      aria-busy={!isError}
    >
      <div className="chart-loading">
        <p className="text-sm font-semibold text-text">
          {isError ? "Données indisponibles" : lent ? "La source tarde à répondre" : "Chargement des bougies…"}
        </p>
        <p className="mt-1 break-all text-xs text-text-dim">
          {identityLabel(requested)}
        </p>
        {isError && (
          <p className="mt-2 text-[11px] text-down">
            {requestMatches && state.status === "error"
              ? state.error
              : "La source n’a pas pu fournir l’historique demandé."}
          </p>
        )}
        {hiddenSnapshot !== null && (
          <p className="mt-2 text-[10px] text-text-dim">
            {sameMarketIdentity(hiddenSnapshot, requested)
              ? "Le dernier jeu chargé est masqué pendant ce rafraîchissement."
              : `Anciennes données masquées : ${identityLabel(hiddenSnapshot)}.`}
          </p>
        )}
        {apercu && <Suspense fallback={null}><ApercuCours marche={requested} /></Suspense>}
        {(isError || lent) && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 min-h-11 rounded border border-accent/60 bg-accent/15 px-3 py-1 text-[11px] font-semibold text-accent transition hover:bg-accent/25"
          >
            {isError ? "Réessayer" : "Relancer le chargement"}
          </button>
        )}
      </div>
    </div>
  );
}

/** En-tête compact d'un slot secondaire : symbole (éditable) + TF + source. */
function SecondaryHeader({
  exchange,
  symbol,
  timeframe,
  onChangeSymbol,
  onChangeTimeframe,
  mobile,
}: {
  exchange: ExchangeId;
  symbol: string;
  timeframe: Timeframe;
  onChangeSymbol?: (symbol: string) => void;
  onChangeTimeframe?: (tf: Timeframe) => void;
  mobile: boolean;
}) {
  const timeframes = supportedTimeframesFor(exchange, symbol);
  return (
    <div data-chart-entete className={`pointer-events-auto absolute left-1 top-1 z-20 flex max-w-[calc(100%-0.5rem)] items-center gap-1 rounded bg-surface/80 px-1 py-0.5 text-[10px] backdrop-blur ${mobile ? "right-1" : ""}`}>
      <input
        aria-label="Symbole du slot"
        defaultValue={symbol}
        key={symbol}
        onKeyDown={(e) => {
          if (e.key === "Enter") onChangeSymbol?.((e.target as HTMLInputElement).value.trim());
        }}
        onBlur={(e) => onChangeSymbol?.(e.target.value.trim())}
        className={`${mobile ? "min-h-11 min-w-0 flex-1 text-base" : "w-20"} rounded bg-bg px-1 py-0.5 font-mono text-text outline-none focus:ring-1 focus:ring-accent/60 ${exchange === "synthetic" ? "" : "uppercase"}`}
      />
      <select
        aria-label="Timeframe du slot"
        value={timeframe}
        onChange={(e) => onChangeTimeframe?.(e.target.value as Timeframe)}
        className={`${mobile ? "min-h-11 text-base" : ""} rounded bg-bg px-0.5 py-0.5 text-text outline-none`}
      >
        {timeframes.map((tf) => (
          <option key={tf} value={tf}>
            {tf}
          </option>
        ))}
      </select>
      <span title="Source sélectionnée automatiquement" className="min-w-0 truncate px-1 text-text-dim">
        Auto · {exchange}
      </span>
    </div>
  );
}
