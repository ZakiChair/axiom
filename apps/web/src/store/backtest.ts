/**
 * Store du backtest (BT) — Zustand VANILLA (hors render-loop React).
 *
 * Détient : l'état d'ouverture de la fenêtre, le BUILDER de stratégie (symbole/TF/plage,
 * règles d'entrée/sortie composables, stop/objectif, direction, taille, frais/slippage,
 * capital), les PRESETS de stratégie (livrés + utilisateur persistés en localStorage), et
 * l'état d'un RUN (phase, progression, résultat).
 *
 * Un run se déroule en deux temps :
 *  1. thread principal : ACCUMULATION des klines historiques (data/backtestData.ts) avec
 *     cache daemon + pagination REST, progression au fil de l'eau. Quand une règle lit un
 *     indicateur (ou avec un stop ATR), l'AMORCE (`amorceRun`) est chargée avant la plage :
 *     des bougies strictement antérieures, lues par les indicateurs, jamais mesurées ;
 *  2. Web Worker : exécution du MOTEUR pur (@axiom/backtest) sur les bougies clôturées,
 *     fills, équité et stats bornés à la plage (`debutEvaluationMs`). Le worker est
 *     instancié À LA DEMANDE et terminé proprement à chaque run.
 *
 * 100 % fonctionnel sans daemon (repli pagination REST directe). Les données du run
 * (bougies, résultat) restent hors du render-loop : le résultat et sa requête ne sont publiés qu’en fin de calcul.
 */
import { createStore } from "zustand/vanilla";
import type { Candle, Timeframe } from "@axiom/types";
import type {
  Condition,
  Direction,
  Operande,
  ParamsBacktest,
  ResultatBacktest,
  StrategieDef,
} from "@axiom/backtest";
import { raisonTimeframeBacktest } from "@axiom/backtest";
import { marketStore } from "./market";
import { alignAux, getIndicator, modeSignalAxis, resolveParams } from "@axiom/indicators";
import { binanceAdapter } from "../data/binance";
import { refSymbolStore } from "./refSymbol";
import {
  accumulerKlines,
  BACKTEST_TIMEFRAMES,
  dureeTimeframeMs,
  precharger2ans1d,
  SEUIL_PROFONDEUR_BT,
  type ProgressionAccumulation,
} from "../data/backtestData";
// `../data/backtestFunding` est chargé en import() dynamique dans le bloc asynchrone
// du run (hors budget initial) ; seul le type reste statique.
import type { CouvertureFundingBacktest, HistoriqueFundingBacktest } from "../data/backtestFunding";
import type { WorkerRequest, WorkerResponse } from "../workers/backtest.worker";
import { windowManagerStore, mirrorOpenState } from "./windowManager";
import { copierConfigRun, signatureRun, type ConfigRun, type ModeFundingBacktest } from "./backtestSignature";
import { backtestHistoryStore } from "./backtestHistory";
import { VERSION_MOTEUR_BT } from "../data/backtestArchive";
import { motifUniteHorsGraphe, uniteImbriquee } from "../chart/uniteParam";

export { BACKTEST_TIMEFRAMES, SEUIL_PROFONDEUR_BT };

/** Clé localStorage des presets de stratégie UTILISATEUR. */
const STORAGE_KEY = "axiom:backtest:v1";
/** Minimum de bougies MESURÉES (dans la plage, amorce exclue) pour un run exploitable. */
export const MIN_BOUGIES = 30;

/** Opérandes lus par les règles d'entrée et de sortie, dans l'ordre des règles. */
function operandesLus(config: Pick<ConfigRun, "reglesEntree" | "reglesSortie">): Operande[] {
  const ops: Operande[] = [];
  for (const c of [...config.reglesEntree, ...config.reglesSortie]) {
    if (c.type === "comparaison") ops.push(c.gauche, c.droite);
    else ops.push(c.a, c.b);
  }
  return ops;
}

// ─────────────────────────── Référence du garde-fou de régime (AXIS) ───────────────────────────

/** Vrai si une règle de la stratégie lit un indicateur déclarant `refClose` facultative. */
export function strategieVeutRefClose(config: ConfigRun): boolean {
  return operandesLus(config).some(
    (op) => op.type === "indicateur" && getIndicator(op.indicateurId)?.auxFacultatives?.includes("refClose") === true
  );
}

// ─────────────────────────── Amorce du run (12 novembre 2026) ───────────────────────────

/**
 * Plancher d'amorce d'un run qui lit un indicateur ou pose un stop ATR : 300 bougies, le
 * warmup de la campagne v5 d'AXIS (`scripts/axis/manifeste-v5-2026-10-10.json`).
 */
export const AMORCE_MIN_BT = 300;

/**
 * Paramètres comptés en JOURS calendaires et non en bougies, comme dans EQS
 * (`data/screenerRegles.ts`, `PARAMS_EN_JOURS`) : RVOL saisonnier, 84 jours par défaut. Le
 * moteur lui impose l'unité 1h (`raisonTimeframeBacktest`) : jours × 24 bougies.
 */
const PARAMS_EN_JOURS_BT: Record<string, string> = { rvolSeasonal: "jours" };
const BOUGIES_PAR_JOUR_1H = 24;

/**
 * Amorce d'un opérande « indicateur », en bougies : le plus grand de l'amorce que son def
 * déclare (`amorceBougies` : AXIS 1 500, AXIS S/R 3 000, quelle que soit la sortie lue), de
 * 4 × son plus grand paramètre numérique résolu (règle d'EQS, `amorceDef` : une EMA 200
 * demande 800 bougies, une période réglée sous `slow`, `period` ou `kLength` compte autant
 * que `length`) et, pour un paramètre en jours, de jours × 24. Def inconnu : 0 (le plancher
 * s'applique).
 */
function amorceOperande(indicateurId: string, params: Record<string, number | boolean | string>): number {
  const def = getIndicator(indicateurId);
  if (def === undefined) return 0;
  const resolus = resolveParams(def, params);
  const cleJours = PARAMS_EN_JOURS_BT[indicateurId];
  let plusGrand = 0;
  for (const [cle, v] of Object.entries(resolus)) {
    if (cle !== cleJours && typeof v === "number" && Number.isFinite(v)) plusGrand = Math.max(plusGrand, v);
  }
  const jours = cleJours === undefined ? Number.NaN : Number(resolus[cleJours]);
  return Math.max(
    def.amorceBougies ?? 0,
    Math.ceil(4 * plusGrand),
    Number.isFinite(jours) && jours > 0 ? Math.ceil(jours * BOUGIES_PAR_JOUR_1H) : 0,
  );
}

/**
 * Bougies d'amorce à charger AVANT la plage mesurée. 0 quand aucune règle ne lit
 * d'indicateur et sans stop ATR : le run reste celui d'avant (mêmes bougies, même requête
 * au moteur, même note). Sinon le plus
 * grand de `AMORCE_MIN_BT`, de l'amorce de chaque opérande « indicateur » et de 4 × la
 * période du stop ATR. PURE.
 */
export function amorceRun(config: Pick<ConfigRun, "reglesEntree" | "reglesSortie" | "stopAtr">): number {
  const indicateurs = operandesLus(config).filter((op) => op.type === "indicateur");
  if (indicateurs.length === 0 && config.stopAtr === null) return 0;
  let amorce = AMORCE_MIN_BT;
  for (const op of indicateurs) amorce = Math.max(amorce, amorceOperande(op.indicateurId, op.params));
  const periodeAtr = config.stopAtr === null ? 0 : config.stopAtr.length;
  if (Number.isFinite(periodeAtr) && periodeAtr > 0) amorce = Math.max(amorce, Math.ceil(4 * periodeAtr));
  return amorce;
}

/**
 * Mention d'amorce de la note d'un run : l'amorce obtenue, et ce qui manque quand
 * l'historique de la source est plus court que l'amorce demandée (règle stricte : une seule
 * bougie manquante suffit). PURE.
 */
export function texteAmorceBt(obtenue: number, demandee: number): string {
  const bougies = (n: number): string => `${n} bougie${n > 1 ? "s" : ""}`;
  return obtenue >= demandee
    ? `amorce ${bougies(obtenue)}`
    : `amorce courte (${bougies(obtenue)} sur ${demandee}) : premiers signaux pouvant différer de ceux d'une série longue`;
}

/**
 * Charge le close du symbole de référence (refSymbolStore) à l'intervalle du run,
 * paginé vers le passé depuis la dernière bougie jusqu'à couvrir la première —
 * même schéma que le fetch `refClose` du chart (`auxProvider`) : pages de 1 000
 * klines spot Binance, `endTime` = open de la plus ancienne − 1 ms, fusion sans
 * doublon, puis alignement par ouverture (`alignAux`). Source à sec ou erreur
 * réseau → `undefined` (le run continue sans référence et la note le dit).
 */
async function chargerRefCloseBacktest(
  tf: ConfigRun["tf"],
  candleTimes: number[],
): Promise<{ refClose: Array<number | undefined>; symbole: string; bougies: number } | undefined> {
  const symbole = refSymbolStore.getState().refSymbol;
  const premiereBougie = candleTimes[0];
  const derniereBougie = candleTimes[candleTimes.length - 1];
  if (premiereBougie === undefined || derniereBougie === undefined) return undefined;
  const vues = new Map<number, number>();
  try {
    const pas = dureeTimeframeMs(tf);
    // `endTime` côté Binance borne par clôture ; partir de la clôture de la
    // dernière bougie du run la couvre (et tolère la bougie encore ouverte).
    let endTime: number | undefined = pas === null ? derniereBougie : derniereBougie + pas - 1;
    // Au plus 50 pages de 1 000 : la profondeur maximale d'un run BT (50 000 bougies).
    for (let page = 0; page < 50 && endTime !== undefined && endTime >= premiereBougie; page++) {
      const lot = await binanceAdapter.fetchKlines(symbole, tf, { limit: 1000, endTime });
      if (lot.length === 0) break;
      for (const c of lot) if (Number.isFinite(c.close)) vues.set(c.time, c.close);
      const plusAncienne = lot[0]!.time;
      if (plusAncienne <= premiereBougie || lot.length < 1000) break;
      endTime = plusAncienne - 1;
    }
  } catch {
    return undefined;
  }
  if (vues.size === 0) return undefined;
  const points = [...vues.entries()].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time, value }));
  return { refClose: alignAux(candleTimes, points), symbole, bougies: points.length };
}

// ─────────────────────────── Plages temporelles ───────────────────────────

export type PlageId = "3m" | "6m" | "1a" | "2a";
const JOUR_MS = 86_400_000;

/** Plages proposées (durées relatives à maintenant). Ordre = ordre du sélecteur. */
export const PLAGES: { id: PlageId; label: string; ms: number }[] = [
  { id: "3m", label: "3 mois", ms: 90 * JOUR_MS },
  { id: "6m", label: "6 mois", ms: 182 * JOUR_MS },
  { id: "1a", label: "1 an", ms: 365 * JOUR_MS },
  { id: "2a", label: "2 ans", ms: 730 * JOUR_MS },
];

// ─────────────────────────── Catalogue d'opérandes (UI) ───────────────────────────

export type CategorieOperande = "prix" | "indicateur";

/** Spécification d'un opérande sélectionnable dans le builder (curé pour la lisibilité). */
export interface OperandeSpec {
  id: string;
  label: string;
  categorie: CategorieOperande;
  /** Paramètre principal configurable (ex. "length"), s'il existe. */
  paramKey?: string;
  defaultParam?: number;
  /** Construit l'opérande @axiom/backtest (param appliqué si `paramKey`). */
  make: (param?: number) => Operande;
}

/** Opérande « prix » (champ OHLCV). */
function prix(champ: "open" | "high" | "low" | "close" | "volume", label: string): OperandeSpec {
  return { id: `prix:${champ}`, label, categorie: "prix", make: () => ({ type: "prix", champ }) };
}

/** Opérande « indicateur » à un paramètre `length` configurable. */
function indLen(
  indicateurId: string,
  output: string,
  label: string,
  defaultLen: number,
): OperandeSpec {
  return {
    id: `${indicateurId}:${output}`,
    label,
    categorie: "indicateur",
    paramKey: "length",
    defaultParam: defaultLen,
    make: (p) => ({ type: "indicateur", indicateurId, params: { length: p ?? defaultLen }, output }),
  };
}

/** Opérande « indicateur » à paramètres FIXES (MACD, Bollinger, Stochastic). */
function indFixe(
  indicateurId: string,
  output: string,
  label: string,
  params: Record<string, number>,
): OperandeSpec {
  return {
    id: `${indicateurId}:${output}`,
    label,
    categorie: "indicateur",
    make: () => ({ type: "indicateur", indicateurId, params: { ...params }, output }),
  };
}

const AXIS_REPLI: OperandeSpec = {
  id: "stratAxis:etat:repli",
  label: "AXIS sur repli (état, expérimental)",
  categorie: "indicateur",
  make: () => ({ type: "indicateur", indicateurId: "stratAxis", params: { repliConfirme: true }, output: "etat" }),
};

const AXIS_PERSISTANCE: OperandeSpec = {
  id: "stratAxis:etat:persistance",
  label: "AXIS 3 clôtures (état, expérimental)",
  categorie: "indicateur",
  make: () => ({ type: "indicateur", indicateurId: "stratAxis", params: { troisClotures: true }, output: "etat" }),
};

/** Catalogue curé des opérandes proposés dans le builder. */
export const CATALOGUE_OPERANDES: OperandeSpec[] = [
  prix("close", "Prix (close)"),
  prix("open", "Prix (open)"),
  prix("high", "Prix (high)"),
  prix("low", "Prix (low)"),
  prix("volume", "Volume"),
  indLen("rsi", "rsi", "RSI", 14),
  indLen("ema", "ema", "EMA", 20),
  indLen("sma", "sma", "SMA", 20),
  indLen("atr", "atr", "ATR", 14),
  indLen("cci", "cci", "CCI", 20),
  indFixe("rvolSeasonal", "rvol", "RVOL saisonnier H1 (heure UTC)", {}),
  indLen("downsideVariance", "down", "Variance baissière (%)", 30),
  indLen("downsideVariance", "up", "Variance haussière (%)", 30),
  indFixe("macd", "macd", "MACD (ligne)", { fast: 12, slow: 26, signal: 9 }),
  indFixe("macd", "signal", "MACD (signal)", { fast: 12, slow: 26, signal: 9 }),
  indFixe("macd", "hist", "MACD (hist)", { fast: 12, slow: 26, signal: 9 }),
  indFixe("bollinger", "upper", "Bollinger sup", { length: 20, mult: 2 }),
  indFixe("bollinger", "basis", "Bollinger base", { length: 20, mult: 2 }),
  indFixe("bollinger", "lower", "Bollinger inf", { length: 20, mult: 2 }),
  indFixe("stochastic", "k", "Stoch %K", { kLength: 14, dLength: 3 }),
  indFixe("stochastic", "d", "Stoch %D", { kLength: 14, dLength: 3 }),
  indFixe("supertrend", "direction", "Supertrend (direction)", { period: 10, multiplier: 3 }),
  indLen("adx", "adx", "ADX", 14),
  indFixe("psar", "psar", "PSAR", { step: 0.02, max: 0.2 }),
  // Sorties masquées d'AXIS (sans S/R) et d'AXIS S/R (avec S/R) : état, score et
  // niveaux de structure S/R, aux défauts — le garde-fou de régime (défaut 100)
  // s'applique dans le BT : la fenêtre charge la série de référence
  // (`chargerRefCloseBacktest`).
  indFixe("stratAxis", "etat", "AXIS (état : 1 acheté, 0 à plat)", {}),
  AXIS_REPLI,
  AXIS_PERSISTANCE,
  indFixe("stratAxis", "score", "AXIS (score −6 à +6)", {}),
  indFixe("stratAxisSr", "etat", "AXIS S/R (état : 1 acheté, 0 à plat)", {}),
  indFixe("stratAxisSr", "score", "AXIS S/R (score −6 à +6)", {}),
  indFixe("stratAxisSr", "support", "AXIS S/R (support proche)", {}),
  indFixe("stratAxisSr", "resistance", "AXIS S/R (résistance proche)", {}),
];

/** Résout une spec d'opérande par son id. */
export function specParId(id: string): OperandeSpec | undefined {
  return CATALOGUE_OPERANDES.find((s) => s.id === id);
}

/** Retrouve la spec + le paramètre d'un opérande (pour re-remplir les contrôles du builder). */
export function decrireOperande(op: Operande): { specId: string; param?: number } {
  if (op.type === "prix") return { specId: `prix:${op.champ}` };
  if (op.type === "constante") return { specId: "constante" };
  if (op.indicateurId === "stratAxis" && op.output === "etat") {
    const mode = modeSignalAxis(op.params);
    if (mode === "repli") return { specId: AXIS_REPLI.id };
    if (mode === "persistance") return { specId: AXIS_PERSISTANCE.id };
  }
  const specId = `${op.indicateurId}:${op.output}`;
  const spec = specParId(specId);
  if (spec?.paramKey !== undefined) {
    const v = Number(op.params[spec.paramKey]);
    return { specId, param: Number.isFinite(v) ? v : undefined };
  }
  return { specId };
}

// ─────────────────────────── Conditions & presets par défaut ───────────────────────────

function condEntreeDefaut(): Condition {
  return {
    type: "comparaison",
    gauche: { type: "indicateur", indicateurId: "rsi", params: { length: 14 }, output: "rsi" },
    comparateur: "<",
    droite: { type: "constante", valeur: 30 },
  };
}

function condSortieDefaut(): Condition {
  return {
    type: "comparaison",
    gauche: { type: "indicateur", indicateurId: "rsi", params: { length: 14 }, output: "rsi" },
    comparateur: ">",
    droite: { type: "constante", valeur: 70 },
  };
}

/** Preset de stratégie (livré ou utilisateur). */
export interface StrategiePreset {
  id: string;
  name: string;
  tf: Timeframe;
  direction: Direction;
  tailleFixe: number;
  stopPct: number | null;
  targetPct: number | null;
  /** Optionnel : presets utilisateur post-v2.7. Absents = comportement inchangé. */
  stopAtr?: { length: number; mult: number } | null;
  risquePct?: number | null;
  reglesEntree: Condition[];
  reglesSortie: Condition[];
  /** true pour les presets livrés (non supprimables). */
  builtin?: boolean;
}

const ema = (len: number): Operande => ({
  type: "indicateur",
  indicateurId: "ema",
  params: { length: len },
  output: "ema",
});
const macdLigne = (): Operande => ({
  type: "indicateur",
  indicateurId: "macd",
  params: { fast: 12, slow: 26, signal: 9 },
  output: "macd",
});
const macdSignal = (): Operande => ({
  type: "indicateur",
  indicateurId: "macd",
  params: { fast: 12, slow: 26, signal: 9 },
  output: "signal",
});
const supertrendDir = (): Operande => ({
  type: "indicateur",
  indicateurId: "supertrend",
  params: { period: 10, multiplier: 3 },
  output: "direction",
});
const adx14 = (): Operande => ({
  type: "indicateur",
  indicateurId: "adx",
  params: { length: 14 },
  output: "adx",
});
const bollLower = (): Operande => ({
  type: "indicateur",
  indicateurId: "bollinger",
  params: { length: 20, mult: 2 },
  output: "lower",
});
const bollBasis = (): Operande => ({
  type: "indicateur",
  indicateurId: "bollinger",
  params: { length: 20, mult: 2 },
  output: "basis",
});
const prixClose: Operande = { type: "prix", champ: "close" };
const constante = (v: number): Operande => ({ type: "constante", valeur: v });
function varianteAxis(id: string, name: string, etat: OperandeSpec): StrategiePreset {
  return {
    id, name, tf: "4h", direction: "long", tailleFixe: 1000, stopPct: null, targetPct: null,
    reglesEntree: [{ type: "comparaison", gauche: etat.make(), comparateur: ">=", droite: constante(1) }],
    reglesSortie: [{ type: "comparaison", gauche: etat.make(), comparateur: "<=", droite: constante(0) }],
    builtin: true,
  };
}
const rsi14 = (): Operande => ({
  type: "indicateur",
  indicateurId: "rsi",
  params: { length: 14 },
  output: "rsi",
});
const psarDefaut = (): Operande => ({
  type: "indicateur",
  indicateurId: "psar",
  params: { step: 0.02, max: 0.2 },
  output: "psar",
});
/** État masqué d'AXIS aux défauts (1 acheté, 0 à plat) — garde-fou non appliqué sans référence : v2. */
const axisEtat = (): Operande => ({
  type: "indicateur",
  indicateurId: "stratAxis",
  params: {},
  output: "etat",
});
/** État masqué d'AXIS S/R aux défauts (1 acheté, 0 à plat). */
const axisSrEtat = (): Operande => ({
  type: "indicateur",
  indicateurId: "stratAxisSr",
  params: {},
  output: "etat",
});

/**
 * Presets livrés. Tous LONG-ONLY (convention des builtins) et NON supprimables.
 *
 * Les conditions des quatre presets ci-dessous (macd-cross, supertrend,
 * bollinger-reversion, mm-adx) reprennent au littéral près les defs FIABLES de
 * la contre-épreuve `EXPRIMABLES` (`scripts/valider-strategies.ts`, corrigées
 * en Task 5) : des conditions de NIVEAU (`comparaison`) là où le def source
 * décrit un ÉTAT continu (MACD vs signal, direction Supertrend, EMA9 vs
 * EMA21), et un vrai franchissement (`croisement`) seulement pour l'entrée
 * Bollinger, qui teste un FRANCHISSEMENT réel de la bande basse. `mm-adx`
 * répète le gate ADX ≥ 25 sur la sortie (comme la def source) : les règles
 * étant conjonctives, tant que ADX < 25 aucune sortie par règle n'est
 * possible — le stop à 5 % est le filet de secours dans ce cas.
 *
 * `tf` = le timeframe le plus favorable au moteur de backtest (frais/slippage
 * inclus, cf. section 2 du rapport `docs/superpowers/research/2026-07-28-
 * backtest-strategies.md`) : 4h partout. Ces mesures portent sur les defs
 * `les-deux` SANS stop de la contre-épreuve, pas sur ces presets long-only
 * avec stop — le tf n'est qu'un défaut de commodité, PAS une promesse de
 * gain : macd-cross et supertrend ressortent positifs en 4h (macd +0.069 %
 * BTC / +0.252 % ETH ; supertrend -0.047 % BTC / +0.497 % ETH), mais
 * bollinger-reversion n'est positif qu'en BTC 4h (+0.063 %) — c'est la PIRE
 * cellule DE CETTE STRATÉGIE en ETH 4h (-0.819 %, pas la pire du tableau
 * complet : stratRsiReversion fait -2.824 % sur la même cellule) — et
 * mm-adx est négatif dans les quatre cellules, 4h y étant seulement la
 * MOINS mauvaise (-0.037 % BTC).
 *
 * Quirk non mesuré par la contre-épreuve (qui n'a pas de stop) : pour
 * macd-cross et mm-adx, une condition de NIVEAU reste vraie après un
 * stop-out tant que le régime ne s'est pas retourné — combinée à
 * `stopPct: 5`, une position stoppée peut donc se rouvrir DÈS LA BARRE
 * SUIVANTE si le niveau tient encore, ce qu'une entrée par `croisement`
 * (événement d'une seule barre) n'aurait pas permis.
 */
export const BUILTIN_STRATEGIES: StrategiePreset[] = [
  {
    id: "builtin:rsi",
    name: "RSI survente/surachat",
    tf: "4h",
    direction: "long",
    tailleFixe: 1000,
    stopPct: null,
    targetPct: null,
    reglesEntree: [condEntreeDefaut()],
    reglesSortie: [condSortieDefaut()],
    builtin: true,
  },
  {
    id: "builtin:ema-cross",
    name: "Croisement EMA 9/21",
    tf: "1h",
    direction: "long",
    tailleFixe: 1000,
    stopPct: 5,
    targetPct: null,
    reglesEntree: [{ type: "croisement", a: ema(9), b: ema(21), sens: "hausse" }],
    reglesSortie: [{ type: "croisement", a: ema(9), b: ema(21), sens: "baisse" }],
    builtin: true,
  },
  {
    id: "builtin:macd-cross",
    name: "MACD vs signal",
    tf: "4h",
    direction: "long",
    tailleFixe: 1000,
    stopPct: 5,
    targetPct: null,
    reglesEntree: [{ type: "comparaison", gauche: macdLigne(), comparateur: ">", droite: macdSignal() }],
    reglesSortie: [{ type: "comparaison", gauche: macdLigne(), comparateur: "<", droite: macdSignal() }],
    builtin: true,
  },
  {
    id: "builtin:supertrend",
    name: "Supertrend (direction)",
    tf: "4h",
    direction: "long",
    tailleFixe: 1000,
    stopPct: null,
    targetPct: null,
    reglesEntree: [{ type: "comparaison", gauche: supertrendDir(), comparateur: ">", droite: constante(0) }],
    reglesSortie: [{ type: "comparaison", gauche: supertrendDir(), comparateur: "<", droite: constante(0) }],
    builtin: true,
  },
  {
    id: "builtin:bollinger-reversion",
    name: "Bollinger réversion",
    tf: "4h",
    direction: "long",
    tailleFixe: 1000,
    stopPct: 5,
    targetPct: null,
    reglesEntree: [{ type: "croisement", a: prixClose, b: bollLower(), sens: "hausse" }],
    reglesSortie: [{ type: "comparaison", gauche: prixClose, comparateur: ">=", droite: bollBasis() }],
    builtin: true,
  },
  {
    id: "builtin:mm-adx",
    name: "EMA 9 > 21 + ADX ≥ 25",
    tf: "4h",
    direction: "long",
    tailleFixe: 1000,
    stopPct: 5,
    targetPct: null,
    reglesEntree: [
      { type: "comparaison", gauche: ema(9), comparateur: ">", droite: ema(21) },
      { type: "comparaison", gauche: adx14(), comparateur: ">=", droite: constante(25) },
    ],
    reglesSortie: [
      { type: "comparaison", gauche: ema(9), comparateur: "<", droite: ema(21) },
      { type: "comparaison", gauche: adx14(), comparateur: ">=", droite: constante(25) },
    ],
    builtin: true,
  },
  // Les trois presets v2.6 expriment les stratégies chart du même nom (Lot B) —
  // mesurées et RECALÉES par la campagne, d'où le « (non validé) » conservé
  // dans le nom affiché (principe d'honnêteté de la spec v2.6 §5).
  // Limite du conjonctif assumée : leurs defs sortent quand N'IMPORTE QUELLE
  // condition se retourne (OU), inexprimable en listes ET — la sortie retenue
  // est le DÉCLENCHEUR inverse seul, le stop 5 % sert de filet quand c'est le
  // filtre qui lâche en premier.
  {
    id: "builtin:macd-supertrend",
    name: "MACD + direction Supertrend (non validé)",
    tf: "4h",
    direction: "long",
    tailleFixe: 1000,
    stopPct: 5,
    targetPct: null,
    reglesEntree: [
      { type: "comparaison", gauche: macdLigne(), comparateur: ">", droite: macdSignal() },
      { type: "comparaison", gauche: supertrendDir(), comparateur: ">", droite: constante(0) },
    ],
    reglesSortie: [{ type: "comparaison", gauche: macdLigne(), comparateur: "<", droite: macdSignal() }],
    builtin: true,
  },
  {
    id: "builtin:triple-confirmation",
    name: "Triple confirmation ST+MACD+RSI (non validé)",
    tf: "4h",
    direction: "long",
    tailleFixe: 1000,
    stopPct: 5,
    targetPct: null,
    reglesEntree: [
      { type: "comparaison", gauche: supertrendDir(), comparateur: ">", droite: constante(0) },
      { type: "comparaison", gauche: macdLigne(), comparateur: ">", droite: macdSignal() },
      { type: "comparaison", gauche: rsi14(), comparateur: ">", droite: constante(50) },
    ],
    reglesSortie: [{ type: "comparaison", gauche: macdLigne(), comparateur: "<", droite: macdSignal() }],
    builtin: true,
  },
  {
    id: "builtin:psar-adx",
    name: "PSAR + ADX ≥ 25 (non validé)",
    tf: "4h",
    direction: "long",
    tailleFixe: 1000,
    stopPct: 5,
    targetPct: null,
    reglesEntree: [
      { type: "comparaison", gauche: prixClose, comparateur: ">", droite: psarDefaut() },
      { type: "comparaison", gauche: adx14(), comparateur: ">=", droite: constante(25) },
    ],
    // Déclencheur inverse SEUL (pas de gate ADX répété) : répéter le gate
    // bloquerait la sortie tout le temps que le range dure (quirk mm-adx),
    // alors que la def chart est flat forcé dès ADX < 25 — le déclencheur
    // seul est strictement plus proche du comportement chart.
    reglesSortie: [{ type: "comparaison", gauche: prixClose, comparateur: "<", droite: psarDefaut() }],
    builtin: true,
  },
  /**
   * AXIS par l'état masqué : signaux = ceux du chart (décision à la clôture de
   * la bougie — y compris la dernière quand la source la dit clôturée —, le
   * moteur remplit à l'open suivant, avec ses frais et son slippage). Statut
   * mesuré : test réussi sur données jamais vues en 4h (BTC/ETH/XRP/SOL,
   * 2017-2024, `scripts/axis/rapport-v2-2026-10-07.md`), mais pas mieux qu'une
   * EMA 200 seule en PnL total sur 3 actifs sur 4 ; échoué dans les autres
   * unités (`scripts/axis/rapport-ut-2026-10-08.md`). Le 4h n'est qu'un défaut
   * de commodité — mesure passée, pas une promesse. `stopPct`, `targetPct` et
   * `risquePct` restent à la main de l'utilisateur : le stop suiveur interne
   * (`stopAtr`) a échoué son test v3, il n'est pas pré-réglé ici. Le garde-fou
   * de régime BTC (défaut 100 depuis le verdict FAVORABLE du 10 octobre 2026,
   * `scripts/axis/rapport-v5-2026-10-10.md`) s'applique dans le backtest : la
   * fenêtre charge la série de référence du chart (`refClose`, symbole
   * `refSymbolStore`) sur la fenêtre du run ; sans elle (échec réseau), la
   * condition retombe sur la v2 et la note du run le dit.
   *
   * Amorce (12 novembre 2026) : le run charge avant la plage l'amorce que le def
   * déclare (1 500 bougies pour AXIS, 3 000 pour AXIS S/R, même pour son seul
   * état), comme le graphe, et ne mesure que la plage. Les règles restent de
   * NIVEAU : quand l'état vaut déjà 1 à la clôture qui précède la plage, l'entrée
   * se fait à l'ouverture de la première bougie mesurée, et la note le dit.
   */
  {
    id: "builtin:axis",
    name: "AXIS confluence (4h)",
    tf: "4h",
    direction: "long",
    tailleFixe: 1000,
    stopPct: null,
    targetPct: null,
    reglesEntree: [{ type: "comparaison", gauche: axisEtat(), comparateur: ">=", droite: constante(1) }],
    reglesSortie: [{ type: "comparaison", gauche: axisEtat(), comparateur: "<=", droite: constante(0) }],
    builtin: true,
  },
  varianteAxis("builtin:axis-repli", "AXIS sur repli (4h) · expérimental", AXIS_REPLI),
  varianteAxis("builtin:axis-persistance", "AXIS 3 clôtures (4h) · expérimental", AXIS_PERSISTANCE),
  {
    id: "builtin:axis-sr",
    name: "AXIS S/R confluence (4h)",
    tf: "4h",
    direction: "long",
    tailleFixe: 1000,
    stopPct: null,
    targetPct: null,
    reglesEntree: [{ type: "comparaison", gauche: axisSrEtat(), comparateur: ">=", droite: constante(1) }],
    reglesSortie: [{ type: "comparaison", gauche: axisSrEtat(), comparateur: "<=", droite: constante(0) }],
    builtin: true,
  },
];

/** Copie profonde d'une liste de conditions (éviter de muter un preset source). */
function clonerConditions(conds: Condition[]): Condition[] {
  return conds.map((c) => JSON.parse(JSON.stringify(c)) as Condition);
}

// ─────────────────────────── Persistance des presets utilisateur ───────────────────────────

function genPresetId(): string {
  const c = globalThis.crypto;
  const suffix = c && typeof c.randomUUID === "function" ? c.randomUUID() : Date.now().toString(36);
  return `user:${suffix}`;
}

function readUserPresets(): StrategiePreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as StrategiePreset[]).filter((p) => !p.builtin) : [];
  } catch {
    return [];
  }
}

function writeUserPresets(presets: StrategiePreset[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(presets));
  } catch {
    /* quota / mode privé : persistance best-effort */
  }
}

// ─────────────────────────── État du store ───────────────────────────

export type PhaseBacktest = "idle" | "chargement" | "calcul" | "done" | "error";

export interface BacktestState {
  open: boolean;
  openBacktest: () => void;
  closeBacktest: () => void;
  toggle: () => void;

  // — Builder —
  symbol: string;
  tf: Timeframe;
  plage: PlageId;
  direction: Direction;
  tailleFixe: number;
  stopPct: number | null;
  targetPct: number | null;
  stopAtr: { length: number; mult: number } | null;
  risquePct: number | null;
  fraisPct: number;
  slippagePct: number;
  capitalInitial: number;
  modeFunding: ModeFundingBacktest;
  /** Stops/objectifs sur le high/low des barres détenues (défaut : clôture seule). */
  intrabar: boolean;
  reglesEntree: Condition[];
  reglesSortie: Condition[];

  setSymbol: (s: string) => void;
  setTf: (tf: Timeframe) => void;
  setPlage: (p: PlageId) => void;
  setDirection: (d: Direction) => void;
  setTailleFixe: (v: number) => void;
  setStopPct: (v: number | null) => void;
  setTargetPct: (v: number | null) => void;
  setStopAtr: (v: { length: number; mult: number } | null) => void;
  setRisquePct: (v: number | null) => void;
  setFraisPct: (v: number) => void;
  setSlippagePct: (v: number) => void;
  setCapitalInitial: (v: number) => void;
  setModeFunding: (v: ModeFundingBacktest) => void;
  setIntrabar: (v: boolean) => void;
  appliquerConfig: (config: ConfigRun) => void;
  addEntree: () => void;
  updateEntree: (index: number, cond: Condition) => void;
  removeEntree: (index: number) => void;
  addSortie: () => void;
  updateSortie: (index: number, cond: Condition) => void;
  removeSortie: (index: number) => void;

  // — Presets —
  userPresets: StrategiePreset[];
  loadPreset: (id: string) => void;
  savePreset: (name: string) => void;
  deletePreset: (id: string) => void;

  // — Run —
  phase: PhaseBacktest;
  progress: ProgressionAccumulation;
  resultat: ResultatBacktest | null;
  /**
   * Signature de la configuration qui a PRODUIT `resultat`. Comparée à la config
   * courante, elle dit si les stats affichées décrivent encore ce que montre le
   * builder — aucun setter n'invalidait le résultat, et il y en a quatorze
   * (cf. store/backtestSignature.ts).
   */
  signatureRun: string | null;
  configRunResultat: ConfigRun | null;
  /** Entrée exacte du dernier calcul réussi, en mémoire uniquement. */
  requeteLab: WorkerRequest | null;
  error: string | null;
  note: string | null;
  couvertureFunding: CouvertureFundingBacktest | null;
  /** Dernier nombre de bougies accumulées (run ou précharge 2a/1d) ; null = jamais. */
  nbBougiesChargees: number | null;
  run: () => void;
  /** Précharge 2 ans de 1d pour le symbole courant (cache daemon + REST). */
  charger2ans1d: () => void;
  cancel: () => void;
}

// ─────────────────────────── Cycle de vie run/worker ───────────────────────────

let worker: Worker | null = null;
let abort: AbortController | null = null;
let currentRunId = 0;

function terminateWorker(): void {
  if (worker !== null) {
    worker.terminate();
    worker = null;
  }
}

/** Extrait de l'état la configuration qui décide du résultat d'un run. */
export function configCourante(s: BacktestState): ConfigRun {
  return {
    symbol: s.symbol,
    tf: s.tf,
    plage: s.plage,
    direction: s.direction,
    tailleFixe: s.tailleFixe,
    stopPct: s.stopPct,
    targetPct: s.targetPct,
    stopAtr: s.stopAtr,
    risquePct: s.risquePct,
    fraisPct: s.fraisPct,
    slippagePct: s.slippagePct,
    capitalInitial: s.capitalInitial,
    modeFunding: s.modeFunding,
    intrabar: s.intrabar,
    reglesEntree: s.reglesEntree,
    reglesSortie: s.reglesSortie,
  };
}

export const backtestStore = createStore<BacktestState>((set, get) => ({
  open: false,
  openBacktest: () => windowManagerStore.getState().openWindow("backtest"),
  closeBacktest: () => windowManagerStore.getState().closeWindow("backtest"),
  toggle: () => windowManagerStore.getState().toggleWindow("backtest"),

  symbol: "BTCUSDT",
  tf: "1h",
  plage: "6m",
  direction: "long",
  tailleFixe: 1000,
  stopPct: null,
  targetPct: null,
  stopAtr: null,
  risquePct: null,
  fraisPct: 0.05,
  slippagePct: 0.02,
  capitalInitial: 10_000,
  modeFunding: "aucun",
  intrabar: false,
  reglesEntree: [condEntreeDefaut()],
  reglesSortie: [condSortieDefaut()],

  setSymbol: (s) => set({ symbol: s.trim().toUpperCase() }),
  setTf: (tf) => set({ tf }),
  setPlage: (plage) => set({ plage }),
  setDirection: (direction) => set({ direction }),
  setTailleFixe: (v) => set({ tailleFixe: v }),
  setStopPct: (v) => set({ stopPct: v, stopAtr: v !== null ? null : get().stopAtr }),
  setTargetPct: (v) => set({ targetPct: v }),
  setStopAtr: (v) => set({ stopAtr: v, stopPct: v !== null ? null : get().stopPct }),
  setRisquePct: (v) => set({ risquePct: v }),
  setFraisPct: (v) => set({ fraisPct: v }),
  setSlippagePct: (v) => set({ slippagePct: v }),
  setCapitalInitial: (v) => set({ capitalInitial: v }),
  setModeFunding: (modeFunding) => set({ modeFunding }),
  setIntrabar: (v) => set({ intrabar: v }),
  appliquerConfig: (source) => {
    const config = copierConfigRun(source);
    set({ ...config });
  },

  addEntree: () => set((s) => ({ reglesEntree: [...s.reglesEntree, condEntreeDefaut()] })),
  updateEntree: (index, cond) =>
    set((s) => ({ reglesEntree: s.reglesEntree.map((c, i) => (i === index ? cond : c)) })),
  removeEntree: (index) =>
    set((s) => ({ reglesEntree: s.reglesEntree.filter((_, i) => i !== index) })),
  addSortie: () => set((s) => ({ reglesSortie: [...s.reglesSortie, condSortieDefaut()] })),
  updateSortie: (index, cond) =>
    set((s) => ({ reglesSortie: s.reglesSortie.map((c, i) => (i === index ? cond : c)) })),
  removeSortie: (index) =>
    set((s) => ({ reglesSortie: s.reglesSortie.filter((_, i) => i !== index) })),

  userPresets: readUserPresets(),

  loadPreset: (id) => {
    const preset = [...BUILTIN_STRATEGIES, ...get().userPresets].find((p) => p.id === id);
    if (preset === undefined) return;
    set({
      tf: preset.tf,
      direction: preset.direction,
      tailleFixe: preset.tailleFixe,
      stopPct: preset.stopPct,
      targetPct: preset.targetPct,
      stopAtr: preset.stopAtr ?? null,
      risquePct: preset.risquePct ?? null,
      reglesEntree: clonerConditions(preset.reglesEntree),
      reglesSortie: clonerConditions(preset.reglesSortie),
    });
  },
  savePreset: (name) => {
    const nom = name.trim();
    if (nom.length === 0) return;
    const s = get();
    const preset: StrategiePreset = {
      id: genPresetId(),
      name: nom,
      tf: s.tf,
      direction: s.direction,
      tailleFixe: s.tailleFixe,
      stopPct: s.stopPct,
      targetPct: s.targetPct,
      stopAtr: s.stopAtr,
      risquePct: s.risquePct,
      reglesEntree: clonerConditions(s.reglesEntree),
      reglesSortie: clonerConditions(s.reglesSortie),
    };
    const userPresets = [...s.userPresets, preset];
    writeUserPresets(userPresets);
    set({ userPresets });
  },
  deletePreset: (id) => {
    const userPresets = get().userPresets.filter((p) => p.id !== id);
    writeUserPresets(userPresets);
    set({ userPresets });
  },

  phase: "idle",
  progress: { recuperees: 0, cible: 0 },
  resultat: null,
  signatureRun: null,
  configRunResultat: null,
  requeteLab: null,
  error: null,
  note: null,
  couvertureFunding: null,
  nbBougiesChargees: null,

  run: () => {
    // Un seul run à la fois : annuler l'accumulation + le worker précédents.
    abort?.abort();
    terminateWorker();
    const runId = ++currentRunId;
    const config = copierConfigRun(configCourante(get()));
    const regles = [...config.reglesEntree, ...config.reglesSortie];
    // Paramètre « unité » (SUG-1, phase 1 : graphe seul) : un preset importé qui le porte
    // calculerait sur l'intervalle du run en l'ignorant. Refus motivé plutôt qu'un faux run.
    const unite = uniteImbriquee(regles);
    const incompatibilite = unite !== null
      ? motifUniteHorsGraphe(unite, "backtest")
      : raisonTimeframeBacktest(regles, config.tf);
    if (incompatibilite) {
      set({ phase: "error", error: incompatibilite, resultat: null, requeteLab: null, note: null });
      return;
    }
    set({
      phase: "chargement",
      progress: { recuperees: 0, cible: 0 },
      resultat: null,
      requeteLab: null,
      error: null,
      note: null,
      couvertureFunding: null,
    });

    const ctrl = new AbortController();
    abort = ctrl;
    const maintenant = Date.now();

    void (async () => {
      // Chunk « funding réel » chargé à la demande (archives mensuelles + klins
      // perp) : hors du budget initial, seul un run binance-reel le justifie.
      let bf: typeof import("../data/backtestFunding");
      try {
        bf = await import("../data/backtestFunding");
      } catch {
        if (runId !== currentRunId) return;
        set({ phase: "error", error: "Module de funding indisponible (chargement)." });
        return;
      }
      if (runId !== currentRunId) return;
      // Les archives mensuelles constituent l'attestation des échéances. Une
      // fenêtre perp s'arrête donc avant le mois courant, encore non publié.
      const jusqua = config.modeFunding === "binance-reel"
        ? bf.finFenetreFundingArchivee(maintenant)
        : maintenant;
      const plage = PLAGES.find((p) => p.id === config.plage) ?? PLAGES[1]!;
      const depuis = jusqua - plage.ms;
      const dureeBougie = dureeTimeframeMs(config.tf);
      // Amorce : bougies chargées avant `depuis`, lues par les indicateurs, jamais remplies ni
      // mesurées. `Math.max(0, …)` : 3 000 bougies 1w remontent avant 1970.
      const amorce = dureeBougie === null ? 0 : amorceRun(config);
      const debutChargement = amorce === 0 || dureeBougie === null
        ? depuis
        : Math.max(0, depuis - amorce * dureeBougie);

      let candles: Candle[];
      try {
        candles = config.modeFunding === "binance-reel"
          ? await bf.accumulerKlinesPerpBinance(config.symbol, config.tf, debutChargement, jusqua, {
              signal: ctrl.signal,
              onProgress: (recuperees) => {
                if (runId === currentRunId) set({ progress: { recuperees, cible: 0 } });
              },
            })
          : await accumulerKlines(config.symbol, config.tf, debutChargement, jusqua, {
              signal: ctrl.signal,
              onProgress: (p) => {
                if (runId === currentRunId) set({ progress: p });
              },
            });
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return; // annulation propre
        if (runId !== currentRunId) return;
        set({ phase: "error", error: "Historique indisponible (Binance)." });
        return;
      }
      if (runId !== currentRunId) return;
      // Sans amorce demandée, tout ce qui est chargé est mesuré : chemin d'avant, inchangé.
      // Sinon la mesure commence à la première bougie ouverte à partir de `depuis` ; s'il n'y
      // en a aucune, tout est de l'amorce et rien n'est mesuré.
      const indexDebut = amorce === 0 ? 0 : candles.findIndex((c) => c.time >= depuis);
      const nbAmorce = indexDebut < 0 ? candles.length : indexDebut;
      const nbMesurees = candles.length - nbAmorce;
      const premiereMesuree = candles[nbAmorce];
      if (premiereMesuree === undefined || nbMesurees < MIN_BOUGIES) {
        set({
          phase: "error",
          nbBougiesChargees: nbMesurees,
          error:
            `Trop peu de bougies (${nbMesurees} < ${MIN_BOUGIES}). ` +
            `Utilise « Charger 2 ans 1d », élargis la plage ou change de TF.`,
        });
        return;
      }

      const derniere = candles.at(-1);
      const finDonneesMs = dureeBougie === null || derniere === undefined
        ? null
        : derniere.time + dureeBougie;
      let historiqueFunding: HistoriqueFundingBacktest | null = null;
      if (config.modeFunding === "binance-reel") {
        if (finDonneesMs === null) {
          set({ phase: "error", error: "Fin réelle des bougies indéterminable : funding non calculé." });
          return;
        }
        try {
          // Depuis la première bougie MESURÉE : aucune position n'est tenue pendant l'amorce,
          // et ses mois n'ont pas à être archivés (le run échouerait sur un mois manquant).
          historiqueFunding = await bf.fetchReglementsFundingBinance(config.symbol, premiereMesuree.time, finDonneesMs, fetch, {
            signal: ctrl.signal,
            maintenantMs: maintenant,
          });
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") return;
          if (runId !== currentRunId) return;
          set({
            phase: "error",
            error: `Funding historique indisponible : ${err instanceof Error ? err.message : String(err)}`,
            couvertureFunding: null,
          });
          return;
        }
      }
      if (runId !== currentRunId) return;

      // Référence du garde-fou de régime (AXIS, défaut 100 depuis le 10 octobre 2026) :
      // si une règle lit un indicateur déclarant `refClose`, la série est chargée sur
      // toutes les bougies du run, amorce comprise (comme sur le graphe), et alignée par
      // ouverture ; échec réseau → run sans aux, note explicite (positions de la v2).
      let aux: ParamsBacktest["aux"];
      let noteRef: string | null = null;
      if (strategieVeutRefClose(config)) {
        const ref = await chargerRefCloseBacktest(config.tf, candles.map((c) => c.time));
        if (runId !== currentRunId) return;
        if (ref === undefined) {
          noteRef = "référence BTC indisponible : garde-fou de régime non appliqué (signaux de la v2)";
        } else {
          aux = { refClose: ref.refClose };
          noteRef = `référence ${ref.symbole} chargée (${ref.bougies} bougies)`;
        }
      }

      // Comptes de bougies seulement : la note ne porte aucun chiffre de performance.
      const profondeurFaible = nbMesurees < SEUIL_PROFONDEUR_BT;
      const source = config.modeFunding === "binance-reel" ? "Binance perp" : "Binance spot";
      const noteBase = amorce === 0
        ? `${nbMesurees} bougies · ${config.symbol} ${config.tf} · ${source}`
        : `${nbMesurees} bougies mesurées · ${config.symbol} ${config.tf} · ${source} · ${texteAmorceBt(nbAmorce, amorce)}`;
      const noteRun =
        (profondeurFaible
          ? `${noteBase} · profondeur faible (< ${SEUIL_PROFONDEUR_BT}) — « Charger 2 ans 1d » recommandé`
          : noteBase) + (noteRef === null ? "" : ` · ${noteRef}`);
      set({
        phase: "calcul",
        nbBougiesChargees: nbMesurees,
        note: noteRun,
        couvertureFunding: historiqueFunding?.couverture ?? null,
      });

      // Instanciation À LA DEMANDE (jamais à l'import) → Vite bundle le worker en chunk.
      terminateWorker();
      const w = new Worker(new URL("../workers/backtest.worker.ts", import.meta.url), {
        type: "module",
      });
      worker = w;
      w.onmessage = (event: MessageEvent) => {
        if (runId !== currentRunId) return;
        const msg = event.data as WorkerResponse;
        if (msg.type === "result") {
          backtestHistoryStore.getState().ajouterRun({
            id: "", creeMs: Date.now(), schemaVersion: 1, moteurVersion: VERSION_MOTEUR_BT,
            config, signature: signatureRun(config),
            source: config.modeFunding === "binance-reel" ? "binance-perp" : "binance-spot",
            fenetreDemandee: { debutMs: depuis, finMs: jusqua },
            donnees: { premiereBougieMs: premiereMesuree.time, derniereBougieMs: derniere!.time,
              finDonneesMs, nbBougies: msg.resultat.nbBougies },
            funding: { modele: historiqueFunding === null ? "aucun" : "perp-lineaire",
              couverture: historiqueFunding?.couverture ?? null, total: msg.resultat.fundingTotal ?? null },
            stats: msg.resultat.stats,
          });
          // Règle de NIVEAU déjà vraie à la clôture de la dernière bougie de l'amorce : le
          // moteur remplit à l'ouverture de la première bougie mesurée. Ce trade n'a pas de
          // signal visible dans la plage ; la note le dit.
          const entreeOuverture = nbAmorce > 0 && msg.resultat.trades[0]?.tempsEntree === premiereMesuree.time;
          set({
            phase: "done",
            resultat: msg.resultat,
            requeteLab: request,
            signatureRun: signatureRun(config),
            configRunResultat: config,
            ...(entreeOuverture
              ? { note: `${noteRun} · 1re entrée à l'ouverture de la plage : règle déjà vraie à la clôture précédente` }
              : {}),
          });
          terminateWorker();
        } else if (msg.type === "error") {
          set({ phase: "error", error: `Moteur : ${msg.message}` });
          terminateWorker();
        }
        // "progress" (phase calcul) : déjà reflété par la phase, rien à faire.
      };
      w.onerror = () => {
        if (runId !== currentRunId) return;
        set({ phase: "error", error: "Worker du backtest en échec." });
        terminateWorker();
      };

      const strat: StrategieDef = {
        reglesEntree: config.reglesEntree,
        reglesSortie: config.reglesSortie,
        direction: config.direction,
        tailleFixe: config.tailleFixe,
        ...(config.stopAtr !== null ? { stopAtr: config.stopAtr } : config.stopPct !== null ? { stopPct: config.stopPct } : {}),
        ...(config.targetPct !== null ? { targetPct: config.targetPct } : {}),
        ...(config.risquePct !== null ? { risquePct: config.risquePct } : {}),
      };
      // `candles` porte l'amorce (et `aux.refClose`, aligné sur elles) : le moteur calcule
      // les indicateurs sur toutes, décide à la clôture, remplit à l'ouverture suivante, et
      // ne garde que les fills, l'équité et les stats à partir de `debutEvaluationMs`.
      const params: ParamsBacktest = {
        timeframe: config.tf,
        ...(amorce > 0 ? { debutEvaluationMs: depuis } : {}),
        ...(aux !== undefined ? { aux } : {}),
        fraisPct: config.fraisPct,
        slippagePct: config.slippagePct,
        capitalInitial: config.capitalInitial,
        ...(config.intrabar ? { intrabar: true } : {}),
        ...(finDonneesMs !== null ? { finDonneesMs } : {}),
        ...(historiqueFunding !== null && finDonneesMs !== null ? {
          funding: { modele: "perp-lineaire" as const, reglements: historiqueFunding.reglements },
        } : {}),
      };
      const request: WorkerRequest = { type: "run", runId, candles, strat, params };
      w.postMessage(request);
    })();
  },

  charger2ans1d: () => {
    abort?.abort();
    terminateWorker();
    const runId = ++currentRunId;
    const s = get();
    // Figé le builder sur la config d'acceptation C3 (2a / 1d).
    set({
      tf: "1d",
      plage: "2a",
      phase: "chargement",
      progress: { recuperees: 0, cible: 0 },
      resultat: null,
      requeteLab: null,
      error: null,
      note: `Précharge 2 ans 1d · ${s.symbol}…`,
    });

    const ctrl = new AbortController();
    abort = ctrl;
    void (async () => {
      let candles: Candle[];
      try {
        candles = await precharger2ans1d(s.symbol, {
          signal: ctrl.signal,
          onProgress: (p) => {
            if (runId === currentRunId) set({ progress: p });
          },
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (runId !== currentRunId) return;
        set({ phase: "error", error: "Précharge 2 ans 1d indisponible (Binance)." });
        return;
      }
      if (runId !== currentRunId) return;
      const ok = candles.length >= SEUIL_PROFONDEUR_BT;
      set({
        phase: ok ? "idle" : "error",
        nbBougiesChargees: candles.length,
        progress: { recuperees: candles.length, cible: candles.length },
        note: ok
          ? `${candles.length} bougies 1d en cache · ${s.symbol} (2 ans) — prêt pour le backtest`
          : null,
        error: ok
          ? null
          : `Série encore trop courte (${candles.length} < ${SEUIL_PROFONDEUR_BT}). ` +
            `Vérifie le symbole ou relance « Charger 2 ans 1d ».`,
      });
    })();
  },

  cancel: () => {
    currentRunId++; // invalide les messages en vol
    abort?.abort();
    terminateWorker();
    set({ phase: "idle", requeteLab: null });
  },
}));

mirrorOpenState("backtest", backtestStore);

// ─────────────────────────── Action dérivée ───────────────────────────

/** Pré-remplit le symbole/TF du builder depuis le graphe courant (source Binance figée). */
export function importerDepuisChart(): void {
  const m = marketStore.getState();
  backtestStore.getState().setSymbol(m.symbol);
  const tf = m.timeframe;
  if (BACKTEST_TIMEFRAMES.includes(tf)) backtestStore.getState().setTf(tf);
}
