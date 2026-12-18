/**
 * Pont @axiom/indicators ↔ KLineChart.
 *
 * Principe (BUILD-CONTRACT) : @axiom/indicators est la SOURCE DE VÉRITÉ du calcul.
 * KLineChart ne refait AUCUNE math. Pour chaque instance active, on enregistre un
 * indicateur KLineChart générique dont le `calc` se borne à MAPPER la série déjà
 * calculée par `computeIndicator(def, candles, params)` — stockée dans
 * `extendData` — sur les points du graphe, alignée par index.
 *
 * MULTI-INSTANCES : l'identité d'un indicateur KLineChart est son `name` (par pane).
 * Pour afficher EMA(20) ET EMA(50) simultanément (mêmes `def`/outputs, params
 * différents), chaque INSTANCE reçoit donc un `name` KLineChart unique dérivé de
 * son `instanceId`. Les indicateurs à pane séparé reçoivent en plus un `paneId`
 * suffixé par l'instanceId. Le `shortName` du pane porte le libellé « EMA (20) ».
 *
 * Cycle de vie :
 *  - activation        -> `createIndicator` (overlay sur `candle_pane`, ou pane
 *    séparé `axiom_<instanceId>` pour RSI/MACD/Volume…) ;
 *  - backfill / clôture -> `computeIndicator` puis `overrideIndicator` avec un
 *    `extendData` NEUF (KLineChart compare extendData par référence => recalcul) ;
 *  - édition des params -> `overrideIndicator` en place (instanceId stable) ;
 *  - désactivation      -> `removeIndicator`.
 *
 * API vérifiée sur le bundle v9.8.12 (index.d.ts) :
 *  - `createIndicator(value, isStack?, paneOptions?) => string | null` ;
 *  - `overrideIndicator(override, paneId?) => void` (cible par `override.name` + paneId) ;
 *  - `removeIndicator(paneId, name?) => void` ;
 *  - `extendData` comparé par RÉFÉRENCE -> un objet neuf force le recalcul.
 */
import { registerIndicator, IndicatorSeries, LineType } from "klinecharts";
import type { Bounding, Chart, Crosshair, IndicatorFigure, IndicatorFigureStyle, IndicatorStyle, IndicatorTooltipData } from "klinecharts";
import type { AnnotationsIndicateur, AuxSeriesId, Candle, ExchangeId, IndicatorDef, IndicatorResult, Timeframe } from "@axiom/types";
import { computeIndicator, getIndicator, resolveParams } from "@axiom/indicators";
import { couleurDeclaree, lireTokenCanvas, serieCanvas } from "../lib/canvasTokens";
import { estFluxLiquidations, LARGEUR_LEGENDE, MONTANTS_USD, valeurLegende } from "./legendeValeurs";
import { hauteursCorrigees, paneMax } from "./paneBudget";
import { chartCapaciteStore } from "../store/chartCapacite";
import { dessinerAnnotationsPane } from "./annotationsPane";
import { AnnotationsPrix, masquerTooltipAnnotation } from "./annotationsPrix";
import { auxProvider } from "./auxProvider";
import { auxFacultativesServies, raisonUnusableIndicateur, VOLUME_REEL } from "../lib/indicatorUsability";
import {
  computeKey,
  formatInstanceLabel,
  indicatorsStore,
  type ActiveIndicator,
} from "../store/indicators";
import { uniteDemandee } from "./uniteParam";

/** Point d'indicateur côté KLineChart : clé d'output -> valeur finie. */
type AxiomPoint = Record<string, number>;

function sortieFinie(def: IndicatorDef, result: IndicatorResult): boolean {
  // Les sorties masquées (masquee === true) ne comptent pas : calculées pour
  // les alertes/BT, elles ne sont jamais tracées — sinon une stratégie à plat
  // dont l'état vaut 0 passerait de « vide » à « tracé ».
  return def.outputs.some((output) =>
    output.masquee !== true &&
    result.series[output.key]?.some((value) => typeof value === "number" && Number.isFinite(value)) === true
  );
}

/** Résultat sans aucun point tracé (même forme qu'un calcul : une série par sortie). */
function seriesVides(def: IndicatorDef, n: number): IndicatorResult {
  const series: IndicatorResult["series"] = {};
  for (const output of def.outputs) series[output.key] = new Array<number | undefined>(n).fill(undefined);
  return { series };
}

/**
 * Statut d'affichage d'une instance quand RIEN n'est tracé (jamais de pane muet,
 * BUILD-CONTRACT) : « unusable » = contexte incompatible ou source en échec ;
 * « vide » = calcul légitime mais aucune valeur sur ce buffer ; « chargement » = données
 * auxiliaires attendues. Seule exception, « partiel » : des valeurs sont tracées, mais une
 * partie du graphe reste sans valeur (instance calculée sur une unité supérieure : début
 * non couvert par l'historique ou l'amorce, rechargement en échec ; cf. bougiesUnite.ts).
 * `null` = valeurs tracées, ou rien à signaler (buffer en cours de chargement, stratégie
 * overlay restée à plat).
 */
export interface StatutIndicateur {
  etat: "unusable" | "vide" | "chargement" | "partiel";
  raison: string;
}

/** Inputs qui fixent une profondeur d'historique (longueur, période, fenêtre, horizon). */
const CLE_HORIZON = /length|period|window|fenetre|horizon/i;

/**
 * Raison d'un résultat sans valeur finie. « Historique insuffisant » quand un input de
 * profondeur (résolu : défaut + clamp) dépasse le buffer — cas des TF mensuels, où
 * Binance ne sert que 13 à 110 bougies pour un horizon de 96 —, sinon le constat brut.
 */
function raisonSansValeur(def: IndicatorDef, params: ActiveIndicator["params"], nbBougies: number): string {
  const resolus = resolveParams(def, params);
  let horizon: number | null = null;
  for (const input of def.inputs) {
    const v = resolus[input.key];
    if (input.type === "number" && CLE_HORIZON.test(input.key) && typeof v === "number" && (horizon === null || v > horizon)) {
      horizon = v;
    }
  }
  if (horizon !== null && horizon > nbBougies) return `Historique insuffisant : ${nbBougies} bougies, horizon ${horizon}`;
  return "Aucune valeur calculable sur cet historique";
}

/**
 * Libellé d'une instance sur le graphe (légendes, `shortName`) : « EMA (50) », suffixé
 * « [1d] » quand l'instance est calculée sur une unité supérieure (`params.unite`).
 */
export function libelleInstance(def: IndicatorDef, params: ActiveIndicator["params"]): string {
  return formatInstanceLabel(def, params); // suffixe d'unité compris
}

type ModuleUnite = typeof import("./bougiesUnite");
/** Module de l'unité supérieure, chargé à la première instance qui le demande (budget d'entrée). */
let moduleUnite: ModuleUnite | null = null;
let chargementUnite: Promise<ModuleUnite> | null = null;
/** Instant du dernier échec de chargement du module (nouvel essai après 30 s). */
let echecModuleUnite = 0;

/** Module chargé, `null` pendant le chargement (puis `relancer`), ou "echec" récent. */
function obtenirModuleUnite(relancer: () => void): ModuleUnite | null | "echec" {
  if (moduleUnite !== null) return moduleUnite;
  if (chargementUnite === null) {
    if (Date.now() - echecModuleUnite < 30_000) return "echec";
    chargementUnite = import("./bougiesUnite").then(
      (m) => (moduleUnite = m),
      (err: unknown) => {
        echecModuleUnite = Date.now();
        chargementUnite = null;
        throw err;
      },
    );
  }
  chargementUnite.then(relancer, relancer);
  return null;
}

/** Canal des statuts d'UN graphe : écrit par son `ChartIndicators`, lu par ses légendes DOM. */
interface CanalStatuts {
  statuts: Map<string, StatutIndicateur>;
  ecouteurs: Set<(instanceId: string) => void>;
}

/**
 * Indexé par l'objet `Chart` : les légendes (paneHeaders, overlayLegend) retrouvent le
 * canal sans câblage supplémentaire, quel que soit l'ordre de construction. Aucune
 * donnée haute fréquence : une notification par CHANGEMENT de statut, hors React.
 */
const canaux = new WeakMap<Chart, CanalStatuts>();

function canal(chart: Chart): CanalStatuts {
  let c = canaux.get(chart);
  if (c === undefined) {
    c = { statuts: new Map(), ecouteurs: new Set() };
    canaux.set(chart, c);
  }
  return c;
}

/** Statut courant d'une instance sur ce graphe (`null` = valeurs tracées). */
export function statutIndicateur(chart: Chart, instanceId: string): StatutIndicateur | null {
  return canaux.get(chart)?.statuts.get(instanceId) ?? null;
}

/** Abonnement aux changements de statut de ce graphe ; renvoie le désabonnement. */
export function abonnerStatutsIndicateurs(chart: Chart, ecouteur: (instanceId: string) => void): () => void {
  const c = canal(chart);
  c.ecouteurs.add(ecouteur);
  return () => {
    c.ecouteurs.delete(ecouteur);
  };
}

function publierStatut(chart: Chart, instanceId: string, statut: StatutIndicateur | null): void {
  const c = canal(chart);
  const avant = c.statuts.get(instanceId) ?? null;
  if (avant?.etat === statut?.etat && avant?.raison === statut?.raison) return;
  if (statut === null) c.statuts.delete(instanceId);
  else c.statuts.set(instanceId, statut);
  for (const ecouteur of c.ecouteurs) ecouteur(instanceId);
}

/**
 * Defs dont la légende et l'axe ABRÈGENT les grands nombres (`shouldFormatBigNumber`) :
 * le volume piégé est en unités de BASE, à 13 chiffres sur PEPE, les stablecoins en milliards
 * de dollars, et la largeur de l'axe Y est le maximum sur TOUS les panes. Liste locale : `@axiom/types` est figé.
 */
const ABREGER_GRANDS_NOMBRES: ReadonlySet<string> = new Set([
  ...MONTANTS_USD, "trappedVolume", "volume", "volumeMa", "volumeDelta", "netVolume", "cvd", "cvdSpotPerp", "obv", "adLine",
]);

/**
 * `customApi.formatBigNumber` de chaque graphe (installé à `init`, commun à tous ses panes
 * `shouldFormatBigNumber` : volume piégé, CVD, OI, macro, revenus). Le défaut de KLineChart
 * 9.8.12 n'abrège que `v > 1000` : « 16.301B » à côté de « -67,795,267,738.99 », axe Y élargi
 * de tout le graphe. Les multiples exacts passent à l’unité supérieure
 * (1M et non 1000K), avec le même arrondi pour les deux signes ; un zéro arrondi (« -0.00 ») perd son signe. Reçoit la valeur déjà passée par la
 * précision (légende) ou la graduation brute (axe).
 */
export function formatGrandNombre(valeur: string | number): string {
  const v = +valeur;
  if (!Number.isFinite(v)) return `${valeur}`;
  const a = Math.abs(v);
  const signe = v < 0 ? "-" : "";
  if (a >= 1_000_000_000) return `${signe}${+(a / 1_000_000_000).toFixed(3)}B`;
  if (a >= 1_000_000) return `${signe}${+(a / 1_000_000).toFixed(3)}M`;
  if (a >= 1_000) return `${signe}${+(a / 1_000).toFixed(3)}K`;
  return v === 0 ? `${valeur}`.replace(/^-/, "") : `${valeur}`;
}

/** Id du pane prix (constante interne KLineChart, vérifiée dans le bundle). */
const CANDLE_PANE_ID = "candle_pane";

/**
 * Panes séparés créés HORS de ce contrôleur (OrderflowController, DerivativesChart-
 * Controller, CompareController, RevenueController, MacroController) : créés sans
 * minHeight ni budget, ils échappaient au filet de hauteur — ces panes annexes
 * suffisaient à écraser le pane prix sans que le filet ne voie rien à corriger. Liste
 * exhaustive (grep `createIndicator(` hors indicators.ts) : ids déterministes, miroir
 * des constantes de leurs modules (orderflow.ts, derivatives.ts, compare.ts,
 * revenue.ts:30, macro.ts:12).
 */
const PANES_HORS_CONTROLEUR: readonly string[] = [
  "axiom_orderflow_cvd",
  "axiom_orderflow_cvd_sp",
  "axiom_deriv_oi",
  "axiom_deriv_funding",
  "axiom_compare",
  "axiom_revenue",
  "axiom_macro",
];

/** Période du throttle leading+trailing de `recomputeThrottled` (recalcul intra-bougie). */
const RECOMPUTE_THROTTLE_MS = 500;

/**
 * Nom KLineChart d'une INSTANCE (identité par pane). Préfixe `AXIOM_` = aucune
 * collision avec les indicateurs natifs (MA/BOLL/RSI…) ; `instanceId` (unique)
 * garantit qu'EMA(20) et EMA(50) coexistent sur le même pane. Exportée : qui lit l'indicateur
 * monté d'une instance (`getIndicatorByPaneId`) n'a pas à recopier le préfixe.
 */
export function axiomName(instanceId: string): string {
  return `AXIOM_${instanceId}`;
}

/** Id de pane séparé déterministe pour une instance non-overlay. Exportée : réutilisée
 * par `chart/paneHeaders.tsx` pour positionner l'en-tête de fermeture/réordonnancement. */
export function axiomPaneId(instanceId: string): string {
  return `axiom_${instanceId}`;
}

/** Enregistrement idempotent (module-scope) : survit aux remounts StrictMode. */
const registered = new Set<string>();

/**
 * Distance verticale (px) entre l'ordonnée finie `y` du crosshair et une bande dont les bords sont
 * aux ordonnées `yA` et `yB` (dans n'importe quel ordre) : 0 dans la bande. Mesurée en pixels, elle
 * suit l'écran quelle que soit l'échelle de l'axe (linéaire, log, %). Bord non fini → +∞ : en dernier.
 */
function distanceVerticale(y: number, yA: number, yB: number): number {
  const dessus = Math.min(yA, yB);
  const dessous = Math.max(yA, yB);
  if (!Number.isFinite(dessus) || !Number.isFinite(dessous)) return Infinity;
  return y < dessus ? dessus - y : y > dessous ? y - dessous : 0;
}

/**
 * Index de couleur COURANT d'une instance, lu dans le store au moment du dessin.
 * Repli 0 si l'instance a disparu entre deux frames (le template survit brièvement
 * à son instance) — jamais d'exception dans un callback de rendu.
 */
function couleurInstance(instanceId: string): number {
  const inst = indicatorsStore.getState().indicators.find((i) => i.instanceId === instanceId);
  return inst?.couleurIdx ?? 0;
}

/** Série KLineChart : prix pour les overlays, volume pour le Volume, normal sinon. */
function seriesFor(def: IndicatorDef): IndicatorSeries {
  if (def.pane === "overlay") return IndicatorSeries.Price;
  // Le graphe impose zéro décimale aux séries de type Volume. L'appliquer à
  // toute la famille arrondissait aussi les ratios, CMF et z-scores à l'entier.
  if (def.id === "volume") return IndicatorSeries.Volume;
  return IndicatorSeries.Normal;
}

/**
 * Enregistre (une seule fois par `name`) un template KLineChart générique pour `def`.
 * Le `calc` est clos sur les clés d'output et lit la série pré-calculée d'extendData.
 * Chaque instance a son `name` propre : le template est donc réenregistré par
 * instanceId, mais son contenu (figures + calc générique) ne dépend que de `def`.
 */
function ensureRegistered(def: IndicatorDef, name: string, instanceId: string): void {
  if (registered.has(name)) return;

  // Pane hôte de l'instance (même règle que `sync`) : le crosshair n'y a d'ordonnée utile
  // que s'il le survole (tri des rubans de `createTooltipDataSource`).
  const paneHote = def.pane === "overlay" ? CANDLE_PANE_ID : axiomPaneId(instanceId);

  // Sorties masquées (masquee === true, ex. etat/score d'AXIS) : présentes dans
  // extendData pour les alertes et le BT, mais ni figures ni points tracés —
  // elles ne pèsent ni sur l'auto-scale ni sur les jetons de couleur.
  const liquidations = estFluxLiquidations(def.id);
  const sortiesTracees = def.outputs.filter((o) => o.masquee !== true);
  const outputKeys = sortiesTracees.map((o) => o.key);

  const couleur = (i: number) =>
    couleurDeclaree(sortiesTracees[i]?.color, lireTokenCanvas, () => serieCanvas(couleurInstance(instanceId) + i));
  const figures: Array<IndicatorFigure<AxiomPoint>> = sortiesTracees.map((o, i) => {
    // Couleur lue AU RENDU (callback rappelé par KLineChart), pour DEUX raisons :
    //  - le thème peut changer sans re-registration (pattern orderflow.ts CVD S/P) ;
    //  - l'index de couleur appartient à l'INSTANCE et peut être réalloué (suppression
    //    d'une voisine, duplication) : le capturer ici figerait une couleur périmée,
    //    car `registered` interdit de réenregistrer ce `name`.
    // La couleur suit donc l'ENTITÉ ; `i` (rang de la sortie) ne fait que décaler les
    // sorties d'un même indicateur multi-séries (MACD, BOLL) autour de SA teinte.
    // Une sortie peut déclarer une couleur sémantique du thème (`--up`/`--down`)
    // via `IndicatorOutput.color` : le cycle de série reste le repli.
    // Les 12 EMA de Guppy partagent six teintes. Distinguer les deux faisceaux par le trait.
    // En v9, IndicatorFigureStyle restreint à tort « style » au PolygonType du texte.
    const longGmma = def.id === "gmma" && o.key.startsWith("l");
    const styles = () => longGmma
      ? { color: couleur(i), style: LineType.Dashed, dashedValue: [4, 3] } as unknown as IndicatorFigureStyle
      : { color: couleur(i) };
    // Mapping déclaratif PlotStyle (@axiom/types) -> figure KLineChart :
    //  - histogram -> barres (référence 0) ;
    //  - points    -> marqueurs circulaires (SAR, fractals, pivotHighLow…) ;
    //  - line/area/band et tout style inconnu -> ligne (dégradation propre, jamais cassante).
    if (o.style === "histogram") {
      // Volume brut seulement : la couleur reprend le sens de la bougie, pas un flux acheteur/vendeur.
      if (def.id === "volume") {
        return { key: o.key, type: "bar", baseValue: 0,
          styles: ({ current }, _indicator, { ohlc }) => {
            const c = current.kLineData;
            return { color: !c || c.close === c.open ? ohlc.noChangeColor : c.close > c.open ? ohlc.upColor : ohlc.downColor };
          },
        };
      }
      return { key: o.key, type: "bar", baseValue: 0, styles };
    }
    if (o.style === "points") {
      return { key: o.key, type: "circle", styles };
    }
    return { key: o.key, type: "line", styles };
  });

  // Seules les deux barres participent à l’échelle tant que les courbes
  // complémentaires ne sont pas demandées. Les séries restent calculées.
  const barres = liquidations ? figures.filter(f => f.type === "bar") : figures;
  registerIndicator<AxiomPoint>({
    name,
    shortName: def.name, // repli ; le libellé « EMA (20) » est passé par instance à create/override.
    series: seriesFor(def),
    // Précision d'axe/légende par def (undefined => défaut KLineChart = 4) : évite les
    // décimales absurdes des oscillateurs bornés comme le RSI « 66.0000 » (audit #9).
    precision: def.id === "fundingRate" ? 6 : def.id === "liquidationsOi" ? 5 : def.precision,
    // Abréviation K/M/B réservée aux defs listés : les autres gardent l'affichage par défaut.
    ...(ABREGER_GRANDS_NOMBRES.has(def.id) ? { shouldFormatBigNumber: true } : {}),
    figures: barres,
    ...(liquidations ? { regenerateFigures: ([courbes]: boolean[]) => courbes ? figures : barres } : {}),
    // calc PUR de mapping : lit la série calculée par @axiom/indicators (extendData),
    // alignée index-par-index sur dataList. Aucune math n'est refaite ici.
    calc: (dataList, indicator) => {
      const result = indicator.extendData as IndicatorResult | undefined;
      const series = result?.series;
      return dataList.map((_candle, i) => {
        const point: AxiomPoint = {};
        if (series) {
          for (const key of outputKeys) {
            const arr = series[key];
            const v = arr?.[i];
            // On n'émet que des valeurs finies ; undefined/NaN => trou (pas de tracé).
            if (typeof v === "number" && Number.isFinite(v)) point[key] = v;
          }
        }
        return point;
      });
    },
    // Rendu des annotations du calc (segments de divergence, rubans…) sur CE pane.
    // Un def overlay vit sur candle_pane → cible "prix" ; un def séparé → cible
    // "pane" (ses annotations "prix" passent par les overlays, cf. annotationsPrix).
    // `return false` : KLineChart dessine ensuite les figures séries PAR-DESSUS
    // (comportement prod des triangles CVD S/P, orderflow.ts).
    draw: ({ ctx, visibleRange, xAxis, yAxis, indicator, barSpace, bounding }) => {
      const resultat = indicator.extendData as IndicatorResult | undefined;
      if (liquidations) {
        const y = Math.round(yAxis.convertToPixel(0)) + 0.5;
        ctx.save();
        ctx.strokeStyle = lireTokenCanvas("--text-dim", "#999");
        ctx.globalAlpha = 0.75;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(bounding.width, y);
        ctx.stroke();
        ctx.restore();
      }
      // La compression et le régime sont des états, sans unité commune
      // avec la courbe. Les plages actives restent visibles en fond.
      const hash = def.id === "hashRibbons";
      const etats = hash ? resultat?.series.regime : def.id === "ttmSqueeze" && resultat?.series.on;
      if (etats) {
        const positif = hash ? lireTokenCanvas("--up", "#10b981") : lireTokenCanvas("--ui-amber", "#f59e0b");
        const negatif = hash ? lireTokenCanvas("--down", "#f43f5e") : "";
        ctx.save();
        ctx.globalAlpha = 0.18;
        for (let i = visibleRange.from; i < visibleRange.to; i++) {
          if (!etats[i]) continue;
          ctx.fillStyle = etats[i] === 1 ? positif : negatif;
          const x = xAxis.convertToPixel(i) - barSpace.halfBar;
          ctx.fillRect(x, 0, barSpace.bar, bounding.height);
        }
        ctx.restore();
      }
      const annotations = resultat?.annotations;
      if (annotations === undefined) return false;
      dessinerAnnotationsPane(
        ctx,
        annotations,
        def.pane === "overlay" ? "prix" : "pane",
        {
          convertirX: (idx) => xAxis.convertToPixel(idx),
          convertirY: (v) => yAxis.convertToPixel(v),
        },
        { de: visibleRange.from, a: visibleRange.to },
      );
      return false;
    },
    // Priorité aux annotations sous le réticule (trois rangées au plus). Sinon,
    // repère dans la teinte de la série, puis nom et chiffre dans l'encre du thème.
    createTooltipDataSource: ({ indicator, crosshair, yAxis, bounding, defaultStyles }) => {
      const { series, annotations } = (indicator.extendData as IndicatorResult | undefined) ?? {};
      const infos = annotations ? infosSousReticule(annotations, crosshair, paneHote, (v) => yAxis.convertToPixel(v)).infos : [];
      if (infos.length > 0) {
        return { values: rangeesMesurees(infos, bounding, defaultStyles).map((value) => ({ title: "", value })) } as IndicatorTooltipData;
      }
      const idx = crosshair.dataIndex;
      const values: IndicatorTooltipData["values"] = [];
      if (series && idx !== undefined && crosshair.kLineData) {
        sortiesTracees.forEach((o, i) => {
          if (liquidations && o.style === "line" && !indicator.calcParams?.[0]) return;
          const value = valeurLegende(def, o, series, idx, indicator.precision, formatGrandNombre, bounding.width < LARGEUR_LEGENDE);
          if (value === null) return;
          const color = def.id === "volume" ? defaultStyles.tooltip.text.color : couleur(i);
          const text = liquidations ? (o.key === "shorts" ? "▲ " : o.key === "longs" ? "▼ " : "━ ")
            : def.id === "gmma" && o.key.startsWith("l") ? "┄ " : "● ";
          const mesure = { title: { text, color }, value };
          // Le haut de l’histogramme (shorts) se lit en premier sur les deux panneaux.
          if (liquidations && o.key === "shorts") values.unshift(mesure);
          else values.push(mesure);
        });
      }
      return { values } as IndicatorTooltipData;
    },
  });

  registered.add(name);
}

/**
 * Textes d'infobulle des annotations d'un indicateur du pane `paneHote` sous le réticule. PURE.
 *
 * `infos`, 3 au plus : d'abord les segments et marqueurs dont l'arrivée est à 3 bougies ou moins,
 * dans l'ordre de leur tableau ; puis les rubans qui couvrent la bougie, la bande sous le réticule
 * en tête (cf. `distanceVerticale`). Réticule DANS une bande : une ligne lui est réservée, segments
 * et marqueurs n'en prennent que deux. Vide quand le réticule est hors données.
 *
 * `vise`, le texte de CE qui est sous le doigt (encart du téléphone, cf. `texteVise`), seulement
 * quand le réticule est sur le pane hôte :
 *  a. le marqueur à 1 bougie ou moins dont le point est à 24 px ou moins de l'ordonnée, le plus
 *     proche en bougies puis dans l'ordre du tableau — un triangle creux est dessiné DANS la
 *     bande sur laquelle il réagit, il passe donc avant elle ;
 *  b. sinon la bande qui contient le réticule ;
 *  c. sinon le premier segment ou marqueur à 3 bougies ou moins ;
 *  d. sinon rien.
 * `rang` classe `vise` entre plusieurs indicateurs du même pane (`texteVise`), le plus petit
 * d'abord : 0 ou 1 pour (a), l'écart en bougies du marqueur ; 2 pour (b) ; 3 pour (c) et (d).
 */
export function infosSousReticule(
  annotations: AnnotationsIndicateur,
  { dataIndex: idx, paneId, y }: Pick<Crosshair, "dataIndex" | "paneId" | "y">,
  paneHote: string,
  convertirY: (valeur: number) => number,
): { infos: string[]; vise?: string; rang: number } {
  const infos: string[] = [];
  // `dataIndex` est renseigné en même temps que `kLineData` (bundle 9.8.12) : absent = réticule
  // hors données, donc rien à afficher.
  if (idx === undefined || idx < 0) return { infos, rang: 3 };
  // Le `y` du réticule est relatif au pane survolé (bundle 9.8.12, `_makeWidgetEvent`) : sur un
  // autre pane, ou sans `y`, il n'y a pas d'ordonnée.
  const yCrosshair = paneId === paneHote && Number.isFinite(y) ? y : undefined;
  // Dédup par chaîne `info` : une divergence produit DEUX segments porteurs de la
  // même info (utils-annotations.ts:82-83 — un « prix », un « pane », dont les
  // pivots d'arrivée sont distants de ≤ 3 barres). Sans ce filtre, la ligne
  // s'affiche deux fois et consomme 2 des 3 lignes du budget.
  const ajouter = (info: string, max = 3) => {
    if (infos.length < max && !infos.includes(info)) infos.push(info);
  };
  // Rubans couvrant la bougie (zones d'AXIS S/R, prime spot/perp), rangés par distance verticale
  // de leur bande, à CETTE bougie, au réticule : la bande survolée d'abord. Sans ordonnée, toutes
  // les distances valent 0 et l'ordre du tableau reste (tri stable).
  const couvrants: Array<{ info: string; distance: number }> = [];
  for (const r of annotations.rubans ?? []) {
    const haut = r.hauts[idx - r.deIdx];
    if (r.info === undefined || idx < r.deIdx || haut === undefined) continue;
    const distance =
      yCrosshair === undefined ? 0 : distanceVerticale(yCrosshair, convertirY(haut), convertirY(r.bas[idx - r.deIdx] ?? haut));
    couvrants.push({ info: r.info, distance });
  }
  couvrants.sort((a, b) => a.distance - b.distance);
  // Bande sous le réticule (distance 0, ordonnée connue) : sa ligne est réservée.
  const bande = yCrosshair !== undefined && couvrants[0]?.distance === 0 ? couvrants[0].info : undefined;
  const max = bande === undefined ? 3 : 2;
  const pousser = (a: number, info: string | undefined) => {
    if (info !== undefined && Math.abs(a - idx) <= 3) ajouter(info, max);
  };
  for (const s of annotations.segments ?? []) pousser(s.aIdx, s.info);
  let marqueur: string | undefined;
  let ecart = 2;
  for (const m of annotations.marqueurs ?? []) {
    pousser(m.idx, m.info);
    const e = Math.abs(m.idx - idx);
    // Sans ordonnée, l'écart vertical est NaN : jamais « ≤ 24 », aucun marqueur n'est visé.
    if (m.info !== undefined && e < ecart && Math.abs(convertirY(m.valeur) - yCrosshair!) <= 24) {
      marqueur = m.info;
      ecart = e;
    }
  }
  const proche = infos[0];
  for (const { info } of couvrants) ajouter(info);
  // `ecart` vaut encore 2 quand aucun marqueur n'est sous le doigt : c'est le rang de la bande.
  return { infos, vise: yCrosshair === undefined ? undefined : (marqueur ?? bande ?? proche), rang: (marqueur ?? bande) === undefined ? 3 : ecart };
}

/**
 * Coupe `info` à la rangée : le plus long préfixe de MOTS ENTIERS de largeur ≤ `largeur`, suivi de
 * « … » ; le texte tel quel s'il tient. Avant, le bord du canvas coupait net, au milieu d'un nombre
 * (« bord à +1 » pour +11.7 %, « > 11302 » pour 113028.30). Un mot entièrement visible sous la coupe
 * nette n'est JAMAIS retiré pour faire place à « … » : c'est « … » qui dépasse et que le bord rogne
 * (« non mesuré » reste lisible partout où il l'était). Les séparateurs restés seuls en fin (« — »,
 * « · », « ; », « : », et « > » sans le niveau qu'il annonce) sont retirés ; un premier mot plus
 * large que la rangée est rendu seul. LIMITE : une unité peut être coupée de son nombre (« bord à
 * -1.3… » pour -1.3 %) : le nombre est entier, « % » ne tenait pas dans la rangée.
 * `mesurer` : largeur d'un texte, dans l'unité de `largeur`. Dichotomie sur le nombre de mots (la
 * largeur d'un préfixe croît avec lui). PURE.
 */
export function couperInfo(info: string, largeur: number, mesurer: (texte: string) => number): string {
  if (mesurer(info) <= largeur) return info;
  const mots = info.split(" ");
  const prefixe = (n: number): string => mots.slice(0, n).join(" ");
  let n = 1;
  let trop = mots.length;
  while (trop - n > 1) {
    const milieu = (n + trop) >> 1;
    if (mesurer(prefixe(milieu)) <= largeur) n = milieu;
    else trop = milieu;
  }
  return `${prefixe(n).replace(/( [—·;:>])+$/, "")}…`;
}

/** Espace insécable : aucun moteur de rendu ne le replie ni ne le retire en fin de texte. */
const INSECABLE = "\u00a0";

/**
 * Rangées de l'infobulle pour une rangée large de `largeur`. Rien à couper : les textes tels quels,
 * la disposition du moteur ne change pas (deux textes courts restent côte à côte). Sinon un texte
 * par rangée, coupé par `couperInfo`. KLineChart 9.8.12 ne change de rangée qu'ENTRE deux légendes,
 * quand elles ne tiennent pas ensemble (`drawStandardTooltipLegends`) : chaque rangée sauf la
 * dernière est donc complétée d'espaces insécables jusqu'à dépasser `largeur` à elle seule. Espace
 * de largeur nulle : pas de complément. PURE.
 */
export function rangeesInfobulle(infos: string[], largeur: number, mesurer: (texte: string) => number): string[] {
  const coupees = infos.map((info) => couperInfo(info, largeur, mesurer));
  if (coupees.every((rangee, i) => rangee === infos[i])) return infos;
  const espace = mesurer(INSECABLE);
  return coupees.map((rangee, i) => {
    const manque = largeur - mesurer(rangee);
    return i === coupees.length - 1 || !(espace > 0) || manque < 0 ? rangee : rangee + INSECABLE.repeat(Math.floor(manque / espace) + 1);
  });
}

/** Contexte 2D hors écran qui mesure les textes de l'infobulle, créé au premier besoin (`null` : indisponible). */
let toileMesure: CanvasRenderingContext2D | null | undefined;
/** Rangées déjà calculées, par police, largeur et textes : le rappel est relu à chaque dessin du réticule. */
const memoRangees = new Map<string, string[]>();

/**
 * `rangeesInfobulle` mesurée dans la police de l'infobulle (celle de `createFont` du moteur), pour
 * le pane de bornes `pane`. Le premier texte d'une rangée est dessiné à `offsetLeft + marginLeft`
 * (12 px) et le bord droit du canvas le rogne : c'est la largeur d'une rangée. Le décalage lu est
 * celui de `indicator.tooltip` ; sur le pane des prix le moteur lit celui de `candle.tooltip` : les
 * deux valent 4 par défaut, l'application ne les change pas. Sans bornes ni styles (rappel appelé
 * hors du moteur, tests), sans largeur ou sans contexte de mesure : textes inchangés.
 */
function rangeesMesurees(infos: string[], pane: Bounding | undefined, styles: IndicatorStyle | undefined): string[] {
  if (!pane || !styles) return infos;
  const ctx = (toileMesure ??= document.createElement("canvas").getContext("2d"));
  const { offsetLeft, text } = styles.tooltip;
  const largeur = pane.width - offsetLeft - text.marginLeft;
  if (!ctx || !(largeur > 0)) return infos;
  const police = `${text.weight} ${text.size}px ${text.family}`;
  const cle = `${police}|${largeur}|${infos.join("\n")}`;
  let rangees = memoRangees.get(cle);
  if (rangees === undefined) {
    if (memoRangees.size > 255) memoRangees.clear();
    ctx.font = police;
    rangees = rangeesInfobulle(infos, largeur, (t) => ctx.measureText(t).width);
    memoRangees.set(cle, rangees);
  }
  return rangees;
}

/** Métadonnées d'une instance montée sur le graphe. */
interface MountedIndicator {
  /** Id du pane hôte (renvoyé par createIndicator). */
  paneId: string;
  /** Nom KLineChart unique de l'instance. */
  name: string;
  /** Dernière clé de calcul appliquée (defId::hashParams) — détecte une édition de params. */
  key: string;
}

/**
 * Contrôleur d'indicateurs lié à UNE instance de Chart KLineChart.
 * Réconcilie la liste d'instances actives et pousse les recalculs.
 */
export class ChartIndicators {
  private readonly chart: Chart;
  /** instanceId -> métadonnées de l'indicateur monté. */
  private readonly active = new Map<string, MountedIndicator>();
  /**
   * Cache de calcul par config (defId::hashParams). Mémorise la RÉFÉRENCE des
   * candles ayant produit le résultat : tant que les candles n'ont pas changé
   * (même référence), on NE recalcule PAS — deux instances de config identique
   * partagent le calcul, et un recompute redondant est un no-op.
   */
  private readonly computeCache = new Map<
    string,
    { candles: Candle[]; timeframe: Timeframe | undefined; result: IndicatorResult }
  >();

  /**
   * Throttle dédié de `recomputeThrottled` (leading+trailing, `RECOMPUTE_THROTTLE_MS`).
   * PAS `createRafThrottle` (rafThrottle.ts) : ce helper ne transmet aucun argument au
   * flush (adapté à `updateData`, qui relit le store) — ici `recompute` a besoin des
   * DERNIERS `instances/candles/exchange` reçus, d'où des champs privés dédiés.
   */
  private lastRun = 0;
  private pending: ReturnType<typeof setTimeout> | null = null;
  private latestArgs: [ActiveIndicator[], Candle[], ExchangeId] | null = null;

  /**
   * Symbole/TF courants du slot (Task 14) — nécessaires à `auxProvider.getAligned`
   * pour les defs déclarant `aux`. Renseignés par `setMarket`, appelé par
   * `ChartInstance` à chaque run de l'effet DONNÉES ; indépendants du throttle
   * (Task 6, signatures de `sync`/`recompute`/`recomputeThrottled` inchangées).
   */
  private symbol = "";
  private timeframe: Timeframe | null = null;

  /** Overlays d'annotations cible "prix" des defs à pane séparé (rejeu par instance). */
  private readonly annotationsPrix: AnnotationsPrix;

  /** Seul le graphe maître publie sa capacité en panes (cf. store/chartCapacite.ts). */
  private readonly estMaitre: boolean;

  /**
   * Rappel posé par `ChartInstance`, appelé après chaque montage, retrait ou recalcul (`sync`,
   * `recompute`, arrivée d'une série auxiliaire) : les annotations du pane des prix ont pu changer,
   * et le moteur ne le notifie pas. L'encart du téléphone y relit son texte visé (`texteVise`).
   */
  apresCalcul: (() => void) | null = null;

  constructor(chart: Chart, estMaitre = false) {
    this.chart = chart;
    this.estMaitre = estMaitre;
    this.annotationsPrix = new AnnotationsPrix(chart);
  }

  /** Renseigne le symbole/TF courants (voir `symbol`/`timeframe` ci-dessus). */
  setMarket(symbol: string, timeframe: Timeframe): void {
    this.symbol = symbol;
    this.timeframe = timeframe;
  }

  /**
   * Calcul mémoïsé : recalcule si la référence des candles OU l'unité de temps a changé
   * (un def peut lire `ctx.timeframe` : même buffer, autre unité = autre résultat).
   */
  private compute(def: IndicatorDef, params: ActiveIndicator["params"], candles: Candle[]): IndicatorResult {
    const key = computeKey(def.id, params);
    const timeframe = this.timeframe ?? undefined;
    const cached = this.computeCache.get(key);
    if (cached && cached.candles === candles && cached.timeframe === timeframe) return cached.result;
    const result = computeIndicator(def, candles, params, undefined, timeframe);
    this.computeCache.set(key, { candles, timeframe, result });
    return result;
  }

  /**
   * Calcul d'UNE instance, aux-AWARE (Task 14) : si `def.aux` et `def.auxFacultatives`
   * sont vides, délègue au calcul mémoïsé `compute` (inchangé, non aux-aware). Sinon,
   * résout le statut via `auxProvider.getAligned` (Task 12) — `onReady` re-déclenche
   * UNIQUEMENT le recalcul de CETTE instance (`onAuxReady`), jamais un re-sync/re-création
   * de pane. Pas de memoïsation ici (les 6 defs dérivés sont bon marché à recalculer ;
   * l'objet `aux` renvoyé par `getAligned` est réaligné à CHAQUE appel — le mettre
   * en clé de cache viderait le cache à chaque passage). Les séries facultatives sont
   * demandées à part : seules les requises décident du statut (pending/UNUSABLE).
   *
   * Renvoie aussi le SUFFIXE de statut à ajouter au libellé du pane — même canal
   * que le nom normal (`shortName`, cf. `formatInstanceLabel`) : "" (ready/aux
   * absent), " …" (pending), " (UNUSABLE)" (contexte impossible/error/vide). Ce
   * suffixe reste INVISIBLE (légende native `showName: false`) : la raison lisible
   * passe par le `statut`, publié sur le canal du graphe (cf. `statutIndicateur`).
   *
   * Contexte UNUSABLE : séries VIDES, aucun calcul. Tracer quand même dessinait des
   * valeurs fausses sans avertissement (Coinbase : 1 à 2 barres sur une fenêtre partielle).
   */
  private computeForInstance(
    def: IndicatorDef,
    inst: ActiveIndicator,
    candles: Candle[],
    exchange: ExchangeId
  ): { result: IndicatorResult; suffix: string; statut: StatutIndicateur | null } {
    const calcul = this.calculerInstance(def, inst, candles, exchange);
    // Buffer vide = backfill en cours (`startDataLoad` vide le buffer) : l'overlay de
    // chargement du graphe parle déjà, « Historique insuffisant : 0 bougies » serait faux.
    return candles.length === 0 && calcul.statut !== null ? { ...calcul, statut: null } : calcul;
  }

  /** Corps de `computeForInstance`, statut compris (hors cas du buffer vide). */
  private calculerInstance(
    def: IndicatorDef,
    inst: ActiveIndicator,
    candles: Candle[],
    exchange: ExchangeId
  ): { result: IndicatorResult; suffix: string; statut: StatutIndicateur | null } {
    const unite = uniteDemandee(inst.params);
    if (unite !== null) return this.calculerSurUnite(def, inst, unite, candles, exchange);
    const raison = this.timeframe === null
      ? null
      : raisonUnusableIndicateur(def, { exchange, symbol: this.symbol, timeframe: this.timeframe });
    if (raison !== null) {
      return { result: seriesVides(def, candles.length), suffix: " (UNUSABLE)", statut: { etat: "unusable", raison } };
    }
    // Aucune valeur finie, avec ou sans aux : raison explicite plutôt qu'un pane muet.
    // Sauf stratégie OVERLAY restée à plat : « aucun trade » est un résultat valide et le
    // pane prix reste tracé (les « stratégies » de divergence, en pane séparé, gardent la raison).
    const verifier = (result: IndicatorResult, suffixSiVide: string) => {
      if (sortieFinie(def, result)) return { result, suffix: "", statut: null };
      if (def.category === "strategy" && def.pane === "overlay") return { result, suffix: "", statut: null };
      return {
        result,
        suffix: suffixSiVide,
        statut: { etat: "vide" as const, raison: raisonSansValeur(def, inst.params, candles.length) },
      };
    };
    const requises = def.aux ?? [];
    // Séries facultatives : seules celles que le contexte peut servir sont demandées
    // (`auxFacultativesServies`) ; les autres manquent simplement dans `ctx.aux`.
    const facultatives = this.timeframe === null
      ? []
      : auxFacultativesServies(def, { exchange, symbol: this.symbol, timeframe: this.timeframe });
    if (requises.length === 0 && facultatives.length === 0) {
      return verifier(this.compute(def, inst.params, candles), "");
    }
    if (this.timeframe === null) {
      // `setMarket` pas encore appelé : ne devrait pas arriver en pratique (l'effet
      // DONNÉES l'appelle avant tout sync/recompute) — dégradation gracieuse.
      return verifier(computeIndicator(def, candles, inst.params), "");
    }
    const candleTimes = candles.map((c) => c.time);
    const symbol = this.symbol;
    const timeframe = this.timeframe;
    // Réponse d'un ancien symbole jetée : entre `setMarket` et le sync du backfill, `latestArgs`
    // porte encore la source de l'ancien graphe, qu'`onAuxReady` lirait avec le nouveau symbole.
    const aligner = (ids: AuxSeriesId[]) =>
      auxProvider.getAligned({ exchange, symbol, timeframe, ids, candleTimes }, () => {
        if (this.symbol === symbol) this.onAuxReady(inst.instanceId);
      });
    // Demande séparée pour les facultatives : leur attente ou leur échec ne change
    // jamais le verdict du def, complet sans elles — il s'enrichit si elles arrivent.
    const bonus = facultatives.length > 0 ? aligner(facultatives) : undefined;
    const auxBonus = bonus?.status === "ready" ? bonus.aux : undefined;
    if (requises.length === 0) {
      return verifier(computeIndicator(def, candles, inst.params, auxBonus, timeframe), "");
    }
    const status = aligner(requises);
    if (status.status === "ready") {
      const result = computeIndicator(def, candles, inst.params, { ...auxBonus, ...status.aux }, timeframe);
      return verifier(result, " (UNUSABLE)");
    }
    // `pending`/`error` : aux absent -> le def dégrade en séries all-undefined (garde Task 13).
    const result = computeIndicator(def, candles, inst.params, auxBonus, timeframe);
    if (status.status === "pending") {
      const statut = sortieFinie(def, result)
        ? null
        : { etat: "chargement" as const, raison: "Chargement des données auxiliaires…" };
      return { result, suffix: " …", statut };
    }
    return {
      result,
      suffix: " (UNUSABLE)",
      statut: { etat: "unusable", raison: `Données auxiliaires indisponibles : ${status.message}` },
    };
  }

  /**
   * Instance calculée sur une UNITÉ SUPÉRIEURE (`params.unite`, SUG-1) : le module paresseux
   * `bougiesUnite.ts` vérifie l'éligibilité, charge les bougies supérieures closes, calcule
   * et projette à la clôture. Ses arrivées passent par `onAuxReady` (recalcul de CETTE
   * instance seulement), comme les séries auxiliaires. Le contexte du graphe ne décide pas
   * ici : c'est celui de l'unité supérieure qui compte (contrôlé par le module).
   */
  private calculerSurUnite(
    def: IndicatorDef,
    inst: ActiveIndicator,
    unite: string,
    candles: Candle[],
    exchange: ExchangeId
  ): { result: IndicatorResult; suffix: string; statut: StatutIndicateur | null } {
    const vide = seriesVides(def, candles.length);
    const timeframe = this.timeframe;
    if (timeframe === null) return { result: vide, suffix: "", statut: null };
    const symbol = this.symbol;
    // Réponse d'un ancien symbole jetée, comme pour les séries auxiliaires.
    const relancer = () => {
      if (this.symbol === symbol) this.onAuxReady(inst.instanceId);
    };
    const chargement = { result: vide, suffix: " …", statut: { etat: "chargement" as const, raison: `Chargement des bougies ${unite}…` } };
    const module = obtenirModuleUnite(relancer);
    if (module === null) return chargement;
    const etat = module === "echec"
      ? { status: "error" as const, raison: "Module de l'unité supérieure introuvable (réseau ?)" }
      : module.calculerSurUnite({ def, params: inst.params, unite, exchange, symbol, timeframe, candles }, relancer);
    if (etat.status === "pending") return chargement;
    // Refus (éligibilité, alignement) ou échec du chargement : raison rédigée par le module.
    if (etat.status !== "ready") return { result: vide, suffix: " (UNUSABLE)", statut: { etat: "unusable", raison: etat.raison } };
    if (!sortieFinie(def, etat.result)) {
      const raison = `${unite} : ${raisonSansValeur(def, inst.params, etat.nbBougies)}`;
      return { result: etat.result, suffix: " (UNUSABLE)", statut: { etat: "vide", raison } };
    }
    return { result: etat.result, suffix: "", statut: etat.partiel === null ? null : { etat: "partiel", raison: etat.partiel } };
  }

  /**
   * Rappel de `auxProvider.getAligned` une fois le fetch aux résolu (ou en échec) :
   * recalcule et pousse UNIQUEMENT cette instance via `overrideIndicator` — jamais
   * `createIndicator`/`removeIndicator` (pas de re-création de pane). No-op si
   * l'instance a été retirée entre-temps, ou si aucun sync/recompute n'a encore eu
   * lieu (pas d'arguments connus).
   */
  private onAuxReady(instanceId: string): void {
    const args = this.latestArgs;
    const info = this.active.get(instanceId);
    if (!info || !args) return;
    const [instances, candles, exchange] = args;
    const inst = instances.find((i) => i.instanceId === instanceId);
    if (!inst) return;
    const def = getIndicator(inst.defId);
    if (!def) return;
    const { result, suffix, statut } = this.computeForInstance(def, inst, candles, exchange);
    this.chart.overrideIndicator(
      { name: info.name, shortName: `${libelleInstance(def, inst.params)}${suffix}`, extendData: result },
      info.paneId
    );
    this.annotationsPrix.appliquer(inst.instanceId, def, result.annotations, candles);
    publierStatut(this.chart, inst.instanceId, statut);
    this.apresCalcul?.();
  }

  /** Restreint le cache aux clés de calcul encore référencées (borne mémoire). */
  private pruneCache(keep: Set<string>): void {
    for (const key of this.computeCache.keys()) {
      if (!keep.has(key)) this.computeCache.delete(key);
    }
  }

  /**
   * Réconcilie le graphe avec la liste voulue : retire les instances disparues,
   * ajoute les nouvelles, ré-override celles dont les PARAMS ont changé (édition),
   * et laisse intactes celles inchangées (aucun recalcul superflu) — SAUF si
   * `forceRecompute` (backfill/changement d'actif) : `candles` a alors changé de
   * RÉFÉRENCE mais une instance à params inchangés serait sinon jamais recalculée
   * (son `key` ne dépend que de defId/params, pas des candles) et garderait
   * l'`extendData` calculée sur l'ANCIEN actif — valeurs à une échelle de prix
   * totalement différente, qui faussent l'auto-scale de l'axe Y (`calcRange` inclut
   * les figures de tout indicateur du pane prix), au point de rendre les nouvelles
   * bougies invisibles.
   */
  sync(
    instances: ActiveIndicator[],
    candles: Candle[],
    exchange: ExchangeId,
    forceRecompute = false,
  ): void {
    // Dernier tuple connu (Task 14) : lu par `onAuxReady` pour retrouver l'instance,
    // les candles et l'exchange lors d'une résolution aux asynchrone.
    this.latestArgs = [instances, candles, exchange];
    const effectiveInstances = exchange === "synthetic"
      ? instances.filter((i) => !VOLUME_REEL.has(i.defId))
      : instances;
    const wanted = new Set(effectiveInstances.map((i) => i.instanceId));

    // Retrait des instances désactivées.
    for (const [instanceId, info] of this.active) {
      if (!wanted.has(instanceId)) {
        this.chart.removeIndicator(info.paneId, info.name);
        this.active.delete(instanceId);
        this.annotationsPrix.retirer(instanceId);
        publierStatut(this.chart, instanceId, null);
      }
    }

    // Détection d'un changement d'ORDRE des panes séparés (même jeu d'instanceId,
    // position différente) : KLineChart n'a pas de setter d'ordre natif (PaneOptions
    // n'a pas de champ `order` en v9.8.12) — seul l'ordre de CRÉATION détermine
    // l'empilement visuel. On retire les panes concernés pour les laisser être
    // recréés dans le bon ordre par la boucle ci-dessous (coût : recréation de pane,
    // PAS recalcul — `computeCache` est conservé).
    const ordreVoulu = effectiveInstances
      .filter((i) => {
        const def = getIndicator(i.defId);
        return def && def.pane !== "overlay";
      })
      .map((i) => i.instanceId);
    const ordreMonte = [...this.active.entries()]
      .filter(([, info]) => info.paneId !== CANDLE_PANE_ID)
      .map(([instanceId]) => instanceId);
    if (ordreVoulu.length === ordreMonte.length && ordreVoulu.join(",") !== ordreMonte.join(",")) {
      for (const instanceId of ordreVoulu) {
        const info = this.active.get(instanceId);
        if (info) {
          this.chart.removeIndicator(info.paneId, info.name);
          this.active.delete(instanceId);
          this.annotationsPrix.retirer(instanceId);
        }
      }
    }

    for (const inst of effectiveInstances) {
      const def = getIndicator(inst.defId);
      if (!def) continue; // defId inconnu (persistance obsolète) : ignoré.

      const name = axiomName(inst.instanceId);
      const key = computeKey(inst.defId, inst.params);
      const existing = this.active.get(inst.instanceId);

      if (existing) {
        if (existing.key === key && !forceRecompute) continue; // params inchangés : rien à faire.
        // Édition des params, OU backfill/changement d'actif forcé (instanceId
        // stable) : recalcul + override + libellé.
        const { result, suffix, statut } = this.computeForInstance(def, inst, candles, exchange);
        this.chart.overrideIndicator(
          { name, shortName: `${libelleInstance(def, inst.params)}${suffix}`, extendData: result },
          existing.paneId
        );
        existing.key = key;
        this.annotationsPrix.appliquer(inst.instanceId, def, result.annotations, candles);
        publierStatut(this.chart, inst.instanceId, statut);
        continue;
      }

      // Nouvelle instance.
      ensureRegistered(def, name, inst.instanceId);
      const { result, suffix, statut } = this.computeForInstance(def, inst, candles, exchange);
      const paneId = def.pane === "overlay" ? CANDLE_PANE_ID : axiomPaneId(inst.instanceId);
      const created = this.chart.createIndicator(
        { name, shortName: `${libelleInstance(def, inst.params)}${suffix}`, extendData: result },
        true, // isStack : coexistence des overlays sur le pane prix.
        // 35 px de marge avant mise à l'échelle donnent 24 px au-dessus
        // de la courbe pour un panneau de 100 px, 21 px à son minimum de 60.
        { id: paneId, dragEnabled: true, minHeight: 60, ...(estFluxLiquidations(def.id) ? { height: 152 } : {}), ...(def.pane === "separate" ? { gap: { top: 35 } } : {}) }
      );
      if (created) this.active.set(inst.instanceId, { paneId: created, name, key });
      if (created) this.annotationsPrix.appliquer(inst.instanceId, def, result.annotations, candles);
      publierStatut(this.chart, inst.instanceId, statut);
    }

    this.pruneCache(new Set(effectiveInstances.map((i) => computeKey(i.defId, i.params))));
    this.equilibrerHauteurs();
    this.apresCalcul?.();
  }

  /**
   * Redonne au pane des PRIX une part garantie de la hauteur. klinecharts sert les panes
   * séparés en premier et laisse au prix le reste, sans plancher : à sept oscillateurs, le
   * canvas du prix tombait à 4 px CSS — plus une bougie à l'écran (revue § 3.4).
   * Idempotent et sans recalcul : `setPaneOptions` ne touche qu'à la géométrie.
   */
  /**
   * Filet de hauteur : n'intervient QUE si le pane des prix est étouffé, et se contente
   * alors de rogner les panes d'indicateurs proportionnellement (cf. paneBudget.ts).
   * Tant que le prix a sa part, aucune écriture — c'est ce qui laisse tenir le
   * redimensionnement manuel à la poignée (`dragEnabled: true`), y compris au-delà de la
   * hauteur par défaut.
   */
  private equilibrerHauteurs(): void {
    // Panes séparés DISTINCTS : `this.active` est indexé par instance, et toutes les
    // instances overlay partagent `candle_pane` — les compter ferait un doublon (et
    // gonflerait la hauteur utile d'autant, au point de neutraliser le filet).
    const separes = [...new Set([...this.active.values()].map((i) => i.paneId))].filter(
      (paneId) => paneId !== CANDLE_PANE_ID
    );
    // Panes annexes réellement montés (getSize → null quand le pane n'existe pas) :
    // ils consomment la même hauteur que les panes @axiom et entrent au même budget.
    for (const paneId of PANES_HORS_CONTROLEUR) {
      if (!separes.includes(paneId) && (this.chart.getSize(paneId)?.height ?? 0) > 0) {
        separes.push(paneId);
      }
    }
    const hauteurs: number[] = [];
    let utile = this.chart.getSize(CANDLE_PANE_ID)?.height ?? 0;
    for (const paneId of separes) {
      const h = this.chart.getSize(paneId)?.height ?? 0;
      hauteurs.push(h);
      utile += h;
    }
    // Le maître publie sa capacité pour que le menu puisse refuser en amont (le rognage
    // seul ne peut pas sauver le prix au-delà du plafond, cf. paneBudget.test.ts).
    if (this.estMaitre) chartCapaciteStore.getState().setPaneMax(paneMax(utile));

    const corrigees = hauteursCorrigees(utile, hauteurs);
    if (corrigees === null) return; // cas courant : rien à faire, aucune écriture.
    separes.forEach((paneId, i) => {
      const h = corrigees[i];
      if (h !== undefined && h !== hauteurs[i]) {
        this.chart.setPaneOptions({ id: paneId, height: h });
      }
    });
  }

  /**
   * Rejoue le filet quand la géométrie change (création de pane, redimensionnement de la
   * fenêtre). Appelé par `ChartInstance` sur `OnDataReady` : au premier `sync()`, les
   * panes viennent d'être créés et leur hauteur n'est pas encore mesurable — sans ce
   * rattrapage, le filet ne s'appliquait jamais.
   *
   * NB : volontairement PAS abonné à `OnPaneDrag`. Y répondre annulait le geste avant
   * même le relâchement de la souris ; le filet se déclenchera au prochain OnDataReady
   * si — et seulement si — le drag a réellement étouffé le pane des prix.
   */
  rafraichirHauteurs(): void {
    this.equilibrerHauteurs();
  }

  /**
   * Texte complet de l'annotation que le réticule vise sur le pane des prix ; `undefined` quand le
   * réticule est sur un autre pane, hors données ou sans ordonnée, ou ne vise rien. Sert l'encart
   * du téléphone : la rangée du canvas est coupée au bord, l'encart rend le texte entier.
   *
   * La règle de `infosSousReticule` (marqueur sous le doigt, sinon bande, sinon voisin à 3 bougies)
   * vaut pour l'ENSEMBLE des indicateurs montés sur ce pane : le `vise` de plus petit `rang` ; à
   * rang égal, l'ordre de montage. Sans cela, le voisin à 3 bougies d'un indicateur monté d'abord
   * (un signal d'AXIS, 370 px plus haut) masquait la zone d'AXIS S/R que le doigt touchait.
   */
  texteVise(reticule: Crosshair): string | undefined {
    const convertirY = (valeur: number): number =>
      (this.chart.convertToPixel({ value: valeur }, { paneId: CANDLE_PANE_ID }) as { y?: number }).y ?? Number.NaN;
    let texte: string | undefined;
    let meilleur = 4;
    for (const monte of this.active.values()) {
      if (monte.paneId !== CANDLE_PANE_ID) continue;
      const annotations = (this.chart.getIndicatorByPaneId(CANDLE_PANE_ID, monte.name) as { extendData?: IndicatorResult } | null)?.extendData?.annotations;
      const { vise, rang } = infosSousReticule(annotations ?? {}, reticule, CANDLE_PANE_ID, convertirY);
      if (vise !== undefined && rang < meilleur) {
        texte = vise;
        meilleur = rang;
      }
    }
    return texte;
  }

  /**
   * Recalcule (via @axiom/indicators) toutes les instances actives et pousse le
   * résultat. Appelé au backfill et à CHAQUE bougie clôturée (cf. BUILD-CONTRACT).
   * Le cache mémoïse les configs identiques : une seule passe de calcul par
   * (defId, params), même si plusieurs instances les partagent.
   */
  recompute(instances: ActiveIndicator[], candles: Candle[], exchange: ExchangeId): void {
    // Dernier tuple connu (Task 14) : lu par `onAuxReady`, cf. `sync`.
    this.latestArgs = [instances, candles, exchange];
    const effectiveInstances = exchange === "synthetic"
      ? instances.filter((i) => !VOLUME_REEL.has(i.defId))
      : instances;
    for (const inst of effectiveInstances) {
      const info = this.active.get(inst.instanceId);
      if (!info) continue;
      const def = getIndicator(inst.defId);
      if (!def) continue;
      const { result, suffix, statut } = this.computeForInstance(def, inst, candles, exchange);
      // Le libellé (shortName) est renvoyé pour les defs aux-aware et les instances sur
      // unité supérieure, dont le suffixe peut changer sans édition de params, ainsi que
      // pour tout def contextuellement UNUSABLE ; les autres gardent celui posé par `sync`.
      const override = (def.aux && def.aux.length > 0) || suffix !== "" || uniteDemandee(inst.params) !== null
        ? { name: info.name, shortName: `${libelleInstance(def, inst.params)}${suffix}`, extendData: result }
        : { name: info.name, extendData: result };
      this.chart.overrideIndicator(override, info.paneId);
      this.annotationsPrix.appliquer(inst.instanceId, def, result.annotations, candles);
      publierStatut(this.chart, inst.instanceId, statut);
    }
    this.apresCalcul?.();
  }

  /**
   * Recalcule au FIL DE L'EAU (bougie en formation, ticks intra-bougie), throttlée
   * leading+trailing sur `RECOMPUTE_THROTTLE_MS` : si la garde est expirée, exécute
   * `recompute` tout de suite (leading) ; sinon programme un UNIQUE trailing à
   * `lastRun + RECOMPUTE_THROTTLE_MS`, avec les DERNIERS arguments reçus (la bougie
   * a pu bouger entre-temps). Complète `recompute`, appelé tel quel à la clôture
   * (flush exact, hors throttle).
   */
  recomputeThrottled(instances: ActiveIndicator[], candles: Candle[], exchange: ExchangeId): void {
    const now = Date.now();
    this.latestArgs = [instances, candles, exchange];
    if (now - this.lastRun >= RECOMPUTE_THROTTLE_MS) {
      this.lastRun = now;
      this.recompute(instances, candles, exchange);
      return;
    }
    if (this.pending !== null) return; // un trailing est déjà programmé, il lira `latestArgs`
    const delay = this.lastRun + RECOMPUTE_THROTTLE_MS - now;
    this.pending = setTimeout(() => {
      this.pending = null;
      this.lastRun = Date.now();
      const args = this.latestArgs;
      if (args) this.recompute(args[0], args[1], args[2]);
    }, delay);
  }

  /** Annule un trailing en attente (cleanup de l'effet DONNÉES, cf. `disposeThrottle`). */
  disposeThrottle(): void {
    if (this.pending !== null) {
      clearTimeout(this.pending);
      this.pending = null;
    }
  }

  /**
   * Teardown complet du contrôleur (cleanup de l'effet DONNÉES) : trailing annulé,
   * overlays d'annotations retirés et tooltip flottant masqué. Les overlays doivent
   * partir tant que le chart est VIVANT — `teardownData` s'exécute avant `dispose(chart)`.
   * Appelé aussi à chaque changement exchange/symbole/TF (l'effet DONNÉES rejoue) :
   * les annotations de l'ancien actif disparaissent, le recompute suivant les repose.
   * Le tooltip est une div singleton au niveau du document, jamais retirée par
   * `removeOverlay` : sans ce masquage elle resterait affichée après le démontage.
   * Les statuts publiés sont effacés aussi : les instances (`active`) survivent au
   * changement d'actif, et le badge de l'ancien actif restait affiché pendant le
   * chargement du suivant — indéfiniment si ce chargement échouait.
   */
  dispose(): void {
    this.disposeThrottle();
    this.annotationsPrix.retirerTout();
    masquerTooltipAnnotation();
    for (const instanceId of this.active.keys()) publierStatut(this.chart, instanceId, null);
  }
}
