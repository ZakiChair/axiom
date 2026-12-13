/**
 * Store des indicateurs actifs — Zustand VANILLA (hors render-loop React).
 *
 * Contient la liste des instances d'indicateurs (`ActiveIndicator`) actuellement
 * affichées sur le graphe. Lu en BASSE fréquence par le panneau « Indicateurs »
 * et par le contrôleur d'indicateurs du Chart (souscription impérative).
 *
 * Modèle MULTI-INSTANCES : le même `defId` peut apparaître plusieurs fois avec des
 * `params` différents (ex. EMA(20) + EMA(50)). Chaque instance porte un
 * `instanceId` STABLE (figé à la création) qui sert de clé d'identité côté chart
 * (nom KLineChart + pane) et de clé React. Ajout/duplication/édition/suppression
 * se font par `instanceId`.
 *
 * IMPORTANT : ce store ne stocke QUE la SÉLECTION. La source de vérité du CALCUL
 * reste @axiom/indicators (cf. BUILD-CONTRACT).
 */
import { createStore } from "zustand/vanilla";
import type { IndicatorDef, IndicatorInstance } from "@axiom/types";
import { getIndicator, modeSignalAxis, resolveParams } from "@axiom/indicators";
import { suffixeUnite } from "../chart/uniteParam";

/** Jeu de paramètres d'un indicateur (miroir du type des `params` d'IndicatorInstance). */
type IndicatorParams = Record<string, number | boolean | string>;

/**
 * Instance active d'un indicateur : `IndicatorInstance` (defId + params) enrichi
 * d'un `instanceId` stable. Le type `IndicatorInstance` de @axiom/types est FIGÉ
 * (pas d'`instanceId`) ; on l'étend donc localement côté app.
 */
export interface ActiveIndicator extends IndicatorInstance {
  /** Masquage visuel du calque uniquement. Les réglages et les alertes restent actifs. */
  masque?: boolean;
  /** Identité stable de l'instance (base « defId-hashParams » + suffixe d'unicité). */
  instanceId: string;
  /**
   * Index de couleur de l'instance dans le cycle `--serie-1…6` du thème (0-based).
   * Attribué à l'ACTIVATION et figé ensuite : la couleur suit l'ENTITÉ, jamais son
   * rang d'affichage — réordonner les panes ou éditer les params ne repeint rien.
   * Le chart le lit AU MOMENT DU DESSIN (cf. chart/indicators.ts).
   */
  couleurIdx: number;
}

/** Nombre de tokens de série du thème (`--serie-1` … `--serie-6`). */
export const NB_COULEURS_SERIE = 6;

/**
 * Nombre de jetons de couleur qu'une instance CONSOMME : une par sortie tracée, car
 * le chart peint la sortie `i` avec `serieCanvas(couleurIdx + i)`. Une instance à trois
 * sorties (Bollinger) occupe donc trois jetons consécutifs, et la suivante doit
 * commencer après — sinon son unique ligne reprend exactement la couleur d'une des
 * bandes, sur le même pane. Borné à la taille du cycle : au-delà, les couleurs se
 * répètent de toute façon à l'intérieur de l'instance.
 */
export function jetonsConsommes(defId: string): number {
  // Les sorties masquées ne sont jamais tracées : aucun jeton consommé.
  const n = getIndicator(defId)?.outputs.filter((o) => o.masquee !== true).length ?? 1;
  return Math.max(1, Math.min(n, NB_COULEURS_SERIE));
}

/**
 * Index de couleur le MOINS chargé, en tenant compte de l'ARITÉ de chaque instance
 * (à charge égale, le plus petit index). PURE.
 *
 * `pris` liste les instances déjà placées sous la forme `[indexDeDépart, nbJetons]` :
 * chacune marque `nbJetons` index consécutifs à partir de son départ. Le comptage,
 * plutôt qu'un « premier libre sinon 0 », vient de deux cas observés : six panes
 * occupant déjà les six tokens faisaient ressortir toutes les EMA suivantes en
 * --serie-1 ; et une instance multi-sorties non déclarée faisait recouvrir ses bandes
 * par l'overlay suivant.
 */
export function prochainIndexCouleur(
  pris: ReadonlyArray<number | undefined | readonly [number, number]>
): number {
  const comptes = new Array<number>(NB_COULEURS_SERIE).fill(0);
  const marquer = (depart: number, jetons: number): void => {
    if (!Number.isInteger(depart) || depart < 0 || depart >= NB_COULEURS_SERIE) return;
    for (let k = 0; k < jetons; k++) {
      const idx = (depart + k) % NB_COULEURS_SERIE;
      comptes[idx] = (comptes[idx] ?? 0) + 1;
    }
  };
  for (const entree of pris) {
    if (typeof entree === "number") marquer(entree, 1);
    else if (Array.isArray(entree)) marquer(entree[0], Math.max(1, entree[1]));
  }
  let meilleur = 0;
  for (let i = 1; i < NB_COULEURS_SERIE; i++) {
    if ((comptes[i] ?? 0) < (comptes[meilleur] ?? 0)) meilleur = i;
  }
  return meilleur;
}

/** Occupation courante d'une liste d'instances, prête pour `prochainIndexCouleur`. */
export function occupationCouleurs(
  instances: ReadonlyArray<{ defId: string; couleurIdx: number }>
): Array<readonly [number, number]> {
  return instances.map((i) => [i.couleurIdx, jetonsConsommes(i.defId)] as const);
}

/** Paramètres par défaut déclarés dans les `inputs` d'une définition. */
export function defaultParams(defId: string): IndicatorParams {
  const def = getIndicator(defId);
  const params: IndicatorParams = {};
  if (!def) return params;
  for (const input of def.inputs) params[input.key] = input.default;
  return params;
}

/**
 * Hash court et DÉTERMINISTE d'un jeu de params (FNV-1a 32 bits en base36).
 * Clés triées → indépendant de l'ordre d'insertion. Sert à composer l'instanceId
 * lisible et à indexer le cache de calcul côté chart.
 */
export function shortHash(params: IndicatorParams): string {
  const keys = Object.keys(params).sort();
  let serial = "";
  for (const k of keys) serial += `${k}=${String(params[k])};`;
  let h = 0x811c9dc5; // offset basis FNV-1a
  for (let i = 0; i < serial.length; i++) {
    h ^= serial.charCodeAt(i);
    h = Math.imul(h, 0x01000193); // prime FNV
  }
  return (h >>> 0).toString(36);
}

/** Clé de calcul « defId::hashParams » — deux instances de même config la partagent. */
export function computeKey(defId: string, params: IndicatorParams): string {
  return `${defId}::${shortHash(params)}`;
}

/**
 * Libellé lisible d'une instance : « EMA (20) », « MACD (12, 26, 9) », « VWAP »…
 * Params RÉSOLUS (clamp [min,max], NaN → défaut — même chemin que le calcul via
 * computeIndicator→resolveParams) : le libellé doit montrer la valeur EFFECTIVE de la
 * courbe, pas la saisie brute (ex. « EMA (-3) » mentait, courbe clampée à 1).
 * On n'affiche que les clés effectivement posées dans `params` (comportement
 * historique : « EMA (20) », jamais les défauts non touchés comme la source).
 * Utilisé comme `shortName` de pane KLineChart et dans la section « Actifs » du menu.
 */
export function formatInstanceLabel(def: IndicatorDef, params: IndicatorParams): string {
  const resolus = resolveParams(def, params);
  const mode = def.id === "stratAxis" ? modeSignalAxis(resolus) : "classique";
  const nom = mode === "repli" ? "AXIS · Sur repli" : mode === "persistance" ? "AXIS · 3 clôtures" : def.name;
  // Une instance complète aux réglages usuels n'a pas besoin d'une suite de seize nombres.
  if (def.id === "stratAxis" && "seuil" in params && def.inputs.every(i =>
    i.key === "repliConfirme" || i.key === "troisClotures" || resolus[i.key] === i.default)) return nom + suffixeUnite(params);
  const parts: string[] = [];
  for (const input of def.inputs) {
    if (!(input.key in params)) continue;
    const v = resolus[input.key];
    if (typeof v === "number") parts.push(String(v));
    else if (typeof v === "string") parts.push(v);
  }
  // Suffixe « [4h] » d'une instance calculée sur une unité supérieure (SUG-1) : la liste
  // « Actifs » des menus et les légendes du graphe la distinguent ainsi de l'instance native.
  return `${parts.length > 0 ? `${nom} (${parts.join(", ")})` : nom}${suffixeUnite(params)}`;
}

/** Rend `base` unique vis-à-vis de `used` en suffixant « -2 », « -3 »… si besoin. */
function uniqueId(base: string, used: Set<string>): string {
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** Élément entrant potentiellement déjà identifié (persistance) ou non (défaut). */
type MaybeIdentified = IndicatorInstance & { instanceId?: string; couleurIdx?: number; masque?: boolean };

/**
 * Attribue un `instanceId` stable et UNIQUE à chaque élément : réutilise
 * l'instanceId fourni s'il existe (état déjà migré), sinon le compose depuis
 * `defId-hashParams`. Les collisions (duplicatas de config) reçoivent un suffixe.
 * Même traitement pour `couleurIdx` : préservé s'il est déjà là (session restaurée,
 * la couleur d'une EMA ne doit pas changer d'un lancement à l'autre), sinon alloué.
 */
function assignInstanceIds(list: ReadonlyArray<MaybeIdentified>): ActiveIndicator[] {
  const couleurPersistee = (item: MaybeIdentified): number | null =>
    typeof item.couleurIdx === "number" &&
    Number.isInteger(item.couleurIdx) &&
    item.couleurIdx >= 0 &&
    item.couleurIdx < NB_COULEURS_SERIE
      ? item.couleurIdx
      : null;

  // Un état enregistré AVANT l'allocation par instance a toutes ses instances sur la
  // même couleur : rien dans l'UI ne permettrait de le réparer, on réalloue donc tout.
  // C'est le SEUL cas de réattribution — hors de là, ce qui est persisté fait foi.
  // Une règle plus fine (« garder sauf si une autre couleur est moins chargée »)
  // paraissait plus juste mais n'était pas idempotente : recharger une liste comportant
  // un doublon inévitable décalait les couleurs de toutes les instances suivantes, et
  // l'agencement changeait de teintes à chaque ouverture.
  const persistees = list.map(couleurPersistee);
  const toutesPersistees = persistees.every((c) => c !== null);
  const degenere =
    list.length > 1 && toutesPersistees && new Set(persistees).size === 1;

  const used = new Set<string>();
  const placees: Array<{ defId: string; couleurIdx: number }> = [];
  const out: ActiveIndicator[] = [];
  list.forEach((item, i) => {
    const base =
      typeof item.instanceId === "string" && item.instanceId.length > 0
        ? item.instanceId
        : `${item.defId}-${shortHash(item.params)}`;
    const instanceId = uniqueId(base, used);
    used.add(instanceId);
    const persistee = degenere ? null : persistees[i] ?? null;
    const couleurIdx = persistee ?? prochainIndexCouleur(occupationCouleurs(placees));
    placees.push({ defId: item.defId, couleurIdx });
    out.push({ instanceId, defId: item.defId, params: item.params, couleurIdx, ...(item.masque === true ? { masque: true } : {}) });
  });
  return out;
}

/**
 * Migration/validation PURE de l'état persisté (liste hétérogène `defId(+params)`
 * potentiellement ancienne) vers des `ActiveIndicator`. Filtre les `defId`
 * disparus du registre, normalise les params manquants/invalides et attribue les
 * instanceId. Exposée pour que la consolidation future de `persist.ts` s'appuie
 * dessus (cf. vigilance) — elle ne touche à aucun store (fonction pure).
 */
export function migratePersistedIndicators(raw: unknown): ActiveIndicator[] {
  if (!Array.isArray(raw)) return [];
  const valid: MaybeIdentified[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as {
      defId?: unknown;
      params?: unknown;
      instanceId?: unknown;
      couleurIdx?: unknown;
      masque?: unknown;
    };
    if (typeof e.defId !== "string" || getIndicator(e.defId) === undefined) continue;
    const params: IndicatorParams =
      e.params && typeof e.params === "object"
        ? (e.params as IndicatorParams)
        : defaultParams(e.defId);
    const identified: MaybeIdentified = { defId: e.defId, params };
    if (typeof e.instanceId === "string" && e.instanceId.length > 0) {
      identified.instanceId = e.instanceId;
    }
    if (typeof e.couleurIdx === "number") identified.couleurIdx = e.couleurIdx;
    if (e.masque === true) identified.masque = true;
    valid.push(identified);
  }
  return assignInstanceIds(valid);
}

export interface IndicatorsState {
  indicators: ActiveIndicator[];
  /** Ajoute une NOUVELLE instance du `defId` aux params par défaut. */
  add: (defId: string) => void;
  /** Ajoute un groupe en une publication, sans réattribuer les identités/couleurs existantes. */
  append: (instances: readonly IndicatorInstance[]) => string[];
  /** Retire l'instance identifiée. */
  remove: (instanceId: string) => void;
  /** Conserve l'instance en place dans la sélection et dans les sauvegardes. */
  basculerVisibilite: (instanceId: string) => void;
  /** Duplique une instance (params clonés, nouvel instanceId), insérée juste après. */
  duplicate: (instanceId: string) => void;
  /** Remplace les params d'une instance (instanceId INCHANGÉ → override en place). */
  updateParams: (instanceId: string, params: IndicatorParams) => void;
  /**
   * Bascule « rapide » par defId (utilisée par la command palette) : retire TOUTES
   * les instances du defId si au moins une est présente, sinon en ajoute une aux
   * params par défaut. Pratique pour un raccourci « activer / désactiver ».
   */
  toggle: (defId: string) => void;
  /**
   * Remplace toute la liste (restauration depuis localStorage) ; réattribue les
   * instanceId, et les couleurs manquantes (celles déjà persistées sont gardées).
   */
  setAll: (indicators: MaybeIdentified[]) => void;
  /** Réordonne les instances selon l'ordre d'instanceId fourni (drag des en-têtes de
   * pane, cf. chart/paneHeaders.tsx). Toute instance absente de `order` est ajoutée
   * en fin (garde-fou anti-perte). */
  reorder: (order: string[]) => void;
}

export const indicatorsStore = createStore<IndicatorsState>((set, get) => ({
  indicators: [],

  append: (instances) => {
    const current = get().indicators;
    const used = new Set(current.map((i) => i.instanceId));
    const next = [...current];
    const ids: string[] = [];
    for (const instance of instances) {
      const def = getIndicator(instance.defId);
      if (!def) continue;
      const params = resolveParams(def, instance.params);
      const instanceId = uniqueId(`${def.id}-${shortHash(params)}`, used);
      used.add(instanceId);
      next.push({ instanceId, defId: def.id, params, couleurIdx: prochainIndexCouleur(occupationCouleurs(next)) });
      ids.push(instanceId);
    }
    if (ids.length > 0) set({ indicators: next });
    return ids;
  },

  add: (defId) => {
    const def = getIndicator(defId);
    if (!def) return; // defId inconnu au registre : ignoré.
    const params = defaultParams(defId);
    const current = get().indicators;
    const used = new Set(current.map((i) => i.instanceId));
    const instanceId = uniqueId(`${defId}-${shortHash(params)}`, used);
    const couleurIdx = prochainIndexCouleur(occupationCouleurs(current));
    set({ indicators: [...current, { instanceId, defId, params, couleurIdx }] });
  },

  remove: (instanceId) => {
    set({ indicators: get().indicators.filter((i) => i.instanceId !== instanceId) });
  },

  basculerVisibilite: (instanceId) => {
    set({ indicators: get().indicators.map((i) => {
      if (i.instanceId !== instanceId) return i;
      const { masque, ...instance } = i;
      return masque ? instance : { ...instance, masque: true };
    }) });
  },

  reorder: (order) => {
    const current = get().indicators;
    const byId = new Map(current.map((i) => [i.instanceId, i]));
    const reordered = order
      .map((id) => byId.get(id))
      .filter((i): i is ActiveIndicator => i !== undefined);
    const missing = current.filter((i) => !order.includes(i.instanceId));
    set({ indicators: [...reordered, ...missing] });
  },

  duplicate: (instanceId) => {
    const current = get().indicators;
    const idx = current.findIndex((i) => i.instanceId === instanceId);
    if (idx < 0) return;
    const src = current[idx];
    if (!src) return; // noUncheckedIndexedAccess : garde le typage strict content.
    const used = new Set(current.map((i) => i.instanceId));
    // Params identiques → même hash → uniqueId suffixe pour dédoublonner.
    const newId = uniqueId(`${src.defId}-${shortHash(src.params)}`, used);
    const copy: ActiveIndicator = {
      instanceId: newId,
      defId: src.defId,
      params: { ...src.params },
      // Couleur PROPRE à la copie : dupliquer celle de la source donnerait deux
      // courbes de mêmes params ET même couleur, donc indiscernables.
      couleurIdx: prochainIndexCouleur(occupationCouleurs(current)),
    };
    const next = current.slice();
    next.splice(idx + 1, 0, copy);
    set({ indicators: next });
  },

  updateParams: (instanceId, params) => {
    // instanceId figé : le contrôleur de chart met l'instance à jour EN PLACE
    // (override), sans recréer le pane — le libellé, lui, est recalculé.
    set({
      indicators: get().indicators.map((i) =>
        i.instanceId === instanceId
          ? { ...i, params }
          : i
      ),
    });
  },

  toggle: (defId) => {
    const current = get().indicators;
    // NON DESTRUCTIF : ne retire que la DERNIÈRE instance du def. Avant, une frappe
    // « EMA » dans ⌘K supprimait d'un coup EMA(20), EMA(50) et EMA(200) soigneusement
    // réglées, sans confirmation ni annulation, alors que le menu ajoute toujours une
    // instance à la fois (revue du 2026-08-01 § 6.2).
    let dernier = -1;
    for (let i = current.length - 1; i >= 0; i--) {
      if (current[i]?.defId === defId) {
        dernier = i;
        break;
      }
    }
    if (dernier >= 0) set({ indicators: current.filter((_, i) => i !== dernier) });
    else get().add(defId);
  },

  setAll: (indicators) => set({ indicators: assignInstanceIds(indicators) }),
}));
