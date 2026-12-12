/**
 * Watchlist — panneau latéral droit des favoris, façon « monitor / quote board » (roadmap 1.4).
 *
 * Grille dense par symbole : prix, Δ% 24h, et — selon les colonnes activées — Δ% 1h/7j, volume
 * 24h et une sparkline 24h. Colonnes configurables (menu ⚙) et triables (clic sur l'en-tête).
 * Les groupes et les commandes de réordonnancement sont accessibles en mode édition.
 *
 * HAUTE FRÉQUENCE : prix / Δ%24h / volume (WS/poll ticker) et Δ%1h/7j / sparkline (refresh lent
 * 5 min) sont écrits IMPÉRATIVEMENT dans le DOM via des refs (aucun state React pour ces valeurs
 * → aucun re-render sur tick, cf. BUILD-CONTRACT). Le composant ne se re-rend qu'au changement de
 * LISTE, d'onglet, de colonnes visibles ou de tri.
 *
 * TRI : par instantané (les valeurs live vivent hors React). Cliquer un en-tête fige l'ordre
 * d'après les DERNIÈRES valeurs connues ; les ticks suivants mettent à jour les cellules mais NON
 * l'ordre (re-cliquer pour re-trier). Le réordonnancement manuel n'est proposé qu'en mode « tri
 * manuel » (aucune colonne active). Un clic sur une ligne change le symbole du graphe (et restaure
 * la source d'origine de l'entrée si elle est explicite).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";
import { marketStore } from "../store/market";
import { watchlistStore, type WatchlistSource } from "../store/watchlist";
import { subscribeTickers, subscribeWatchlistBars, isTickerSource, resolveTickerSource, resolveTickerMarket, isMarketOpen, classifyTradfi } from "../data/ticker";
import type { TickerUpdate, WatchlistBars } from "../data/ticker";
import { fetchMarketCatalog, resolveMarketCandidates, subscribeMarketCatalog, type MarketCatalog, type ResolvedMarket } from "../data/marketRouting";
import { debutAccessible, mesurerProfondeurs } from "../data/profondeurHistorique";
import { isTradfiMarketSymbol } from "../data/pairs";
import { uiSectionsStore } from "../store/ui-sections";
import { AssetIcon } from "./AssetIcon";
import { SidebarSection } from "./SidebarSection";
import { MenuDeroulant } from "./ui";
import { formatCompact, formatPct, formatPrice, VALEUR_ABSENTE } from "../lib/format";
import { lireTokenCanvas } from "../lib/canvasTokens";

/** Colonnes métriques (hors prix, toujours affiché) : clés = champs de `RowCells` + snapshot. */
type MetricKey = "change24h" | "change1h" | "change7d" | "volume";
/** Clés de tri : colonnes métriques + nom de symbole. */
type SortKey = "symbol" | MetricKey;

/** Cellules DOM d'une ligne, mises à jour impérativement (hors render-loop). */
interface RowCells {
  price: HTMLSpanElement | null;
  change24h: HTMLSpanElement | null;
  change1h: HTMLSpanElement | null;
  change7d: HTMLSpanElement | null;
  volume: HTMLSpanElement | null;
  spark: HTMLCanvasElement | null;
}

/** Dernières valeurs connues par symbole (source du tri par instantané + du repaint). */
interface Snapshot {
  source?: WatchlistSource;
  price?: number;
  change24h?: number;
  change1h?: number;
  change7d?: number;
  volume?: number;
  sparkPoints?: number[];
}

/** Colonnes affichables/masquables via le menu ⚙ (le prix reste toujours visible). */
interface VisibleCols {
  change24h: boolean;
  change1h: boolean;
  change7d: boolean;
  volume: boolean;
  spark: boolean;
}

/** Libellés courts des colonnes métriques (en-tête). */
const METRIC_META: { key: MetricKey; label: string }[] = [
  { key: "change24h", label: "24 h" },
  { key: "change1h", label: "1 h" },
  { key: "change7d", label: "7 j" },
  { key: "volume", label: "Vol" },
];

/** Colonnes visibles par défaut (compact : 24h + sparkline ; le reste au choix via ⚙). */
const DEFAULT_COLS: VisibleCols = {
  change24h: true,
  change1h: false,
  change7d: false,
  volume: false,
  spark: true,
};

/** Abréviation limitée aux paires crypto homogènes. Conserver les noms complets pour une liste mixte. */
export function deviseCommune(symboles: readonly string[]): string {
  const devise = symboles[0]?.match(/^[A-Z0-9]+(USDT|USDC)$/)?.[1];
  if (!devise || !symboles.every((s) => /^[A-Z0-9]+$/.test(s) && s.length > devise.length && s.endsWith(devise))) return "";
  return devise;
}

/** Sur les panneaux étroits, la courbe cède la place au prix. */
export function colonnesWatchlistPourLargeur(largeurPx: number): { change24h: boolean; spark: boolean } {
  return {
    change24h: largeurPx >= 200,
    spark: largeurPx >= 292,
  };
}

/** Écrit une cellule de variation en % (couleur via tokens --up/--down ; « — » si absente). */
function writePctCell(el: HTMLSpanElement, pct: number | null | undefined): void {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) {
    el.textContent = VALEUR_ABSENTE;
    el.style.color = ""; // couleur neutre héritée
    return;
  }
  el.textContent = formatPct(pct);
  el.style.color = pct >= 0 ? "var(--up)" : "var(--down)";
}

/** Couleurs up/down résolues depuis les tokens du thème courant (pour le canvas). */
function readUpDownColors(): { up: string; down: string } {
  return {
    up: lireTokenCanvas("--up", "#2dc08e"),
    down: lireTokenCanvas("--down", "#f92855"),
  };
}

/** Dessine une miniature depuis des clôtures ; couleur = sens (dernier vs premier). */
function drawSparkline(
  canvas: HTMLCanvasElement,
  points: number[],
  colors: { up: string; down: string }
): void {
  const W = 52;
  const H = 25;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const finite = points.filter((p) => Number.isFinite(p));
  if (finite.length < 2) return;
  let min = Infinity;
  let max = -Infinity;
  for (const p of finite) {
    if (p < min) min = p;
    if (p > max) max = p;
  }
  const range = max - min || 1;
  const pad = 2;
  const first = finite[0] ?? 0;
  const last = finite[finite.length - 1] ?? 0;
  ctx.strokeStyle = last >= first ? colors.up : colors.down;
  ctx.lineWidth = 1.25;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let i = 0; i < finite.length; i++) {
    const p = finite[i];
    if (p === undefined) continue;
    const x = pad + (i / (finite.length - 1)) * (W - 2 * pad);
    const y = pad + (1 - (p - min) / range) * (H - 2 * pad);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

const listeParBinance = (catalog: MarketCatalog, symbol: string) =>
  catalog.instruments.some((i) => i.exchange === "binance" && i.kind === "spot" && i.symbol === symbol);
/** Un favori sans prix confirmé est réessayé : les prix peuvent revenir sans nouveau catalogue. */
const REESSAI_PROVENANCE_MS = 30_000;
/** Attente des mesures de profondeur d'un favori (une sonde de bougies est bornée à 15 s). */
const ATTENTE_PROFONDEUR_MS = 15_000;
/** Doute borné (une place reste sans mesure) : 5 min, soit 10 réessais de 30 s. */
const DUREE_DOUTE_MS = 5 * 60_000;
/** Un actif TradFi sans source attend l'ouverture de son marché : vérifiée chaque minute, sans réseau. */
const ATTENTE_OUVERTURE_TRADFI_MS = 60_000;

/** Ce que retient la session : la watchlist démontée (plein écran) ne resonde rien à son retour. */
export interface SessionProvenances {
  confirmees: Map<string, WatchlistSource>;
  /** Actifs TradFi déjà sondés (un crédit Twelve Data chacun), resondés au changement de liste. */
  tradfiSondes: Set<string>;
  /** Sondes Twelve Data en vol : un remontage ne les double pas. */
  tradfiEnVol: Set<string>;
  /** Replis confirmés pendant une panne du catalogue Binance : reclassés quand il les liste. */
  provisoires: Set<string>;
  /** Début du doute d'un favori (une place sans mesure), borné à 5 min, remontage compris ; oublié à son retrait. */
  doutes: Map<string, number>;
}
export const nouvelleSessionProvenances = (): SessionProvenances => ({ confirmees: new Map(), tradfiSondes: new Set(), tradfiEnVol: new Set(), provisoires: new Set(), doutes: new Map() });
const SESSION_PROVENANCES = nouvelleSessionProvenances();

/**
 * Provenances des favoris du groupe actif, hors React (testée à timers simulés). Une source
 * n'est retenue qu'après un vrai prix, un classement qui la met en tête ou un graphe prêt, puis
 * n'est plus sondée de la session (`session`, celle du module par défaut ; les tests en passent une neuve) :
 *  - les favoris crypto sans source confirmée sont sondés au catalogue reçu ou republié, à
 *    chaque changement de liste ou de source (réhydratation) et toutes les 30 s tant qu'il en reste ;
 *  - les synthétiques et capitalisations, sans ticker dédié, restent sans prix de favoris :
 *    ni sondés, ni réessayés ;
 *  - chaque favori est classé comme le graphe, sur le catalogue complet en 1h : la place qui
 *    affiche le plus d'historique d'abord, Binance ne départageant qu'à profondeur équivalente
 *    (ou quand toutes les mesures échouent) ; sans source, le premier candidat qui renvoie un vrai
 *    prix est retenu ;
 *  - les mesures de profondeur sont attendues 15 s (une panne revient vite), au rang des favoris :
 *    derrière celles du graphe, devant celles de la recherche ;
 *  - une place confirmée sans mesure (échec gardé 60 s, mesure encore en vol), dès que le favori en a
 *    deux, peut changer la tête. Une autre pourrait afficher plus d'historique que la place retenue ;
 *    par prudence elle compte même quand le plafond de ses bougies la classe dessous (OKX 1 440,
 *    Kraken 500 : le doute ne coûte alors qu'un report). La place retenue elle-même, en tête au
 *    bénéfice du doute, pourrait en afficher moins (binance:HYPEUSDT, sonde Binance encore en vol
 *    après 15 s : Bybit dès sa mesure). Rien n'est alors confirmé : une source enregistrée reste la
 *    sienne, sans sonde ; un favori sans source
 *    (ou démentie par son catalogue) affiche, à titre provisoire, le prix de la place retenue. Réessai
 *    à chaque passe (30 s), 5 min au plus depuis le premier doute, puis confirmation définitive :
 *    binance:HYPEUSDT, sonde Bybit en échec une fois, passe sur Bybit à la première passe après
 *    l'expiration de l'échec (60 à 90 s), jamais sur OKX entre-temps. Un favori retiré oublie son
 *    doute : rajouté, il retrouve ses 5 min ;
 *  - une source enregistrée en tête et confirmée par son catalogue l'est sans sonde : un ticker en
 *    panne ou lent ne la déplace jamais. Sinon ne sont sondées que les places classées au-dessus
 *    d'elle, puis elle, jamais une place classée dessous ; sans prix, le favori garde sa source,
 *    non confirmé, réessayé dans 30 s ou au catalogue ;
 *  - au-dessus d'elle, seules comptent les places mesurées comme elle (toutes deux connues ou
 *    inconnues) : une mesure en échec ne déplace pas un favori qui reviendrait à la session
 *    suivante. Prix de cette stabilité : une place plus profonde encore sans mesure après 5 min
 *    n'est atteinte qu'à une session suivante (binance:HYPEUSDT, Bybit en échec 5 min : OKX, puis Bybit) ;
 *  - une source que son catalogue chargé dément (actif absent, paire suspendue) n'est pas
 *    candidate : classement complet sans elle (un ticker Binance d'une paire suspendue répond
 *    encore, à un prix figé) ;
 *  - un graphe prêt ne retient la place d'un favori sans source que si elle est en tête du
 *    classement 1h, même quand aucun ticker ne répond (graphe binance:HYPEUSDT en 1s, propre à
 *    Binance : le favori va sur Bybit) ; un graphe prêt hors watchlist n'est ni classé ni mesuré. Une
 *    source enregistrée est classée comme les autres : un graphe prêt sur elle (1s, restauré à chaque
 *    session) ne prouve que son prix, retenu si aucune place au-dessus n'en a ; ailleurs (autre unité
 *    de temps : HYPEUSD OKX en 1d, Coinbase en 1h), il ne l'écrase jamais ;
 *  - une place confirmée hors Binance pendant une panne du catalogue Binance l'est à titre
 *    provisoire : reclassée dès qu'un catalogue republié la liste chez Binance ; tant qu'il en
 *    reste, le catalogue est relu toutes les 30 s pour que ce retour soit publié ;
 *  - un actif TradFi sans source n'est sondé qu'une fois par changement de liste, jamais marché
 *    fermé : il attend alors l'ouverture de son marché. Une source Twelve Data enregistrée, seule
 *    candidate possible, ne l'est jamais : ses quotes suivent déjà les heures de marché.
 * Les sondes routent sur le catalogue reçu : elles ne relancent pas le rafraîchissement commun,
 * que seule la relecture d'un catalogue partiel (au plus une par passe) déclenche.
 */
export function suivreProvenancesFavoris(session = SESSION_PROVENANCES): () => void {
  const { confirmees, tradfiSondes, tradfiEnVol, provisoires, doutes } = session;
  let catalog: MarketCatalog | undefined;
  let passe: AbortController | undefined;
  let reessai: ReturnType<typeof setInterval> | undefined;
  let attente: ReturnType<typeof setInterval> | undefined;
  let arrete = false;

  const confirmer = (symbol: string, source: WatchlistSource) => {
    doutes.delete(symbol);
    const avant = confirmees.get(symbol);
    // Notée avant l'écriture : la notification synchrone du store n'y voit pas un changement externe.
    confirmees.set(symbol, source);
    if (source !== "binance" && catalog?.unavailableSources.includes("binance")) provisoires.add(symbol);
    else provisoires.delete(symbol);
    watchlistStore.getState().setSource(symbol, source);
    if (watchlistStore.getState().sources[symbol] === source) return;
    if (avant === undefined) confirmees.delete(symbol);
    else confirmees.set(symbol, avant);
  };
  /** Oublie les confirmations que le store dément ; vrai si une source a changé ailleurs. */
  const oublierDementies = (): boolean => {
    const { symbols, sources } = watchlistStore.getState();
    let dementie = false;
    for (const symbol of symbols) {
      const confirmee = confirmees.get(symbol);
      if (confirmee !== undefined && sources[symbol] !== confirmee) { confirmees.delete(symbol); dementie = true; }
    }
    return dementie;
  };
  /** Twelve Data, seule candidate de son actif : une sonde ne pourrait que la perdre. */
  const confirmerSansSonde = () => {
    const { symbols, sources } = watchlistStore.getState();
    for (const symbol of symbols) {
      if (sources[symbol] === "twelvedata" && confirmees.get(symbol) !== "twelvedata") confirmer(symbol, "twelvedata");
    }
  };
  /** Place d'un graphe prêt sur `symbol` qui peut confirmer ce favori : sans source, ou déjà la sienne. */
  const placeDuGraphe = (symbol: string, source?: WatchlistSource) => {
    const { symbol: affiche, exchange, dataLoad } = marketStore.getState();
    return affiche === symbol && dataLoad.status === "ready" && (source ?? exchange) === exchange ? exchange : undefined;
  };
  const connue = (c: ResolvedMarket) => debutAccessible(c.exchange, c.symbol, "1h") !== undefined;
  /** Favori d'un groupe quelconque : `setSource` ignore tout autre actif. */
  const favori = (symbol: string) => watchlistStore.getState().groups.some((g) => g.symbols.includes(symbol));
  /** Doute d'un favori retiré de tous les groupes oublié : rajouté, il retrouve ses 5 min. */
  const oublierRetires = () => {
    for (const symbol of doutes.keys()) if (!favori(symbol)) doutes.delete(symbol);
  };
  /**
   * Une place du favori reste sans mesure, dès qu'il en a au moins deux :
   *  - une autre, classée au-dessus de `place` ou à égalité avec elle au palier 0, pourrait afficher
   *    plus d'historique. Par prudence, elle compte même classée dessous (le plafond de ses bougies
   *    peut l'exclure de la tête : le doute ne coûte alors qu'un report) ;
   *  - `place` elle-même, en tête au bénéfice du doute (binance:HYPEUSDT, sonde Binance encore en vol
   *    après 15 s) : rien ne prouve qu'elle passe devant Bybit, mesuré.
   * Vrai pendant 5 min depuis le premier doute (des passes rapprochées, ajouts ou catalogue
   * republié, ne l'écourtent pas) ; un essai spéculatif (catalogue en panne), jamais mesuré ici,
   * ne compte pas.
   */
  const enDoute = (symbol: string, place: WatchlistSource, classes: readonly ResolvedMarket[]): boolean => {
    const mesurables = classes.filter((c) => !c.speculative);
    if (!mesurables.some((c) => c.exchange !== place) || mesurables.every(connue)) return false;
    const depuis = doutes.get(symbol) ?? Date.now();
    doutes.set(symbol, depuis);
    return Date.now() - depuis < DUREE_DOUTE_MS;
  };
  /**
   * Place retenue par une passe : confirmée, ou seulement affichée tant qu'une place reste sans
   * mesure (`provisoire` : favori sans source valide ; une source enregistrée reste la sienne).
   */
  const retenir = (symbol: string, initialSource: WatchlistSource | undefined, place: WatchlistSource, classes: readonly ResolvedMarket[], provisoire: boolean) => {
    if (watchlistStore.getState().sources[symbol] !== initialSource) return;
    if (!enDoute(symbol, place, classes)) confirmer(symbol, place);
    else if (provisoire) watchlistStore.getState().setSource(symbol, place);
  };
  /** `tradfi` : les sondes routées vers Twelve Data, tenues à part des sondes crypto. */
  const aSonder = (tradfi: boolean): string[] => {
    const { symbols, sources } = watchlistStore.getState();
    return symbols.filter((symbol) => {
      const source = sources[symbol];
      if (!isTickerSource(resolveTickerSource(symbol, source))) return false;
      if (source !== undefined && confirmees.get(symbol) === source) return false;
      return isTradfiMarketSymbol(symbol) === tradfi;
    });
  };
  const ajusterReessai = (actif: boolean) => {
    if (actif && reessai === undefined) reessai = setInterval(lancerPasse, REESSAI_PROVENANCE_MS);
    if (!actif && reessai !== undefined) { clearInterval(reessai); reessai = undefined; }
  };
  const ajusterAttente = (actif: boolean) => {
    if (actif && attente === undefined) attente = setInterval(sonderTradfi, ATTENTE_OUVERTURE_TRADFI_MS);
    if (!actif && attente !== undefined) { clearInterval(attente); attente = undefined; }
  };

  async function sonder(symbol: string, signal?: AbortSignal, courant?: MarketCatalog): Promise<void> {
    try {
      const initialSource = watchlistStore.getState().sources[symbol];
      // Mesure lente attendue (une panne revient vite) : une place en file n'est pas « inconnue ».
      const places = courant?.instruments.filter((i) => i.kind === "spot" && i.symbol === symbol) ?? [];
      if (places.length > 1) await mesurerProfondeurs(places, ATTENTE_PROFONDEUR_MS, { priorite: "favoris", signal });
      if (signal?.aborted) return;
      const identite = { exchange: initialSource, symbol, timeframe: "1h" as const };
      // Classement du graphe, catalogue complet : une source démentie par son catalogue n'y figure pas.
      const classes = await resolveMarketCandidates(identite, courant, { priorite: "favoris" });
      if (signal?.aborted) return;
      const rang = classes.findIndex((c) => c.exchange === initialSource);
      const source = classes[rang];
      // Source enregistrée, une place encore sans mesure (elle comprise) : gardée, sans sonde, jusqu'à la passe suivante.
      if (source && enDoute(symbol, source.exchange, classes)) return;
      // Sans source (ou démentie), un graphe prêt ne vaut preuve qu'en tête du classement 1h.
      const graphe = source ? undefined : placeDuGraphe(symbol);
      // Jusqu'à la source incluse ; au-dessus d'elle, les places mesurées comme elle seulement.
      const essais = source ? [...classes.slice(0, rang).filter((c) => connue(c) === connue(source)), source] : classes;
      const resolved = graphe !== undefined && classes[0]?.exchange === graphe ? classes[0]
        : essais[0] === source && !source?.speculative ? source
        : await resolveTickerMarket(identite, signal, courant, essais);
      if (signal?.aborted) return;
      // Un vrai prix l'emporte ; sinon un graphe prêt prouve la source, ou la place d'un favori sans
      // source si elle est en tête du classement 1h (sinon, réessai dans 30 s).
      const repli = placeDuGraphe(symbol, initialSource);
      const retenue = resolved?.exchange ?? (source || repli === classes[0]?.exchange ? repli : undefined);
      if (retenue) retenir(symbol, initialSource, retenue, classes, !source);
    } catch { /* Sans prix confirmé : crypto réessayée au catalogue ou dans 30 s, TradFi à la liste. */ }
  }

  /** Graphe devenu prêt sur un favori sans source : sa place n'est retenue qu'en tête du classement 1h. */
  async function grapheEnTete(symbol: string, place: WatchlistSource, signal: AbortSignal, courant: MarketCatalog): Promise<void> {
    try {
      const classes = await resolveMarketCandidates({ symbol, timeframe: "1h" }, courant, { priorite: "favoris" });
      if (!signal.aborted && classes[0]?.exchange === place) retenir(symbol, undefined, place, classes, true);
    } catch { /* Classement indisponible : la passe en cours ou le réessai décide. */ }
  }

  /**
   * Catalogue à relire : seulement pour rendre à Binance, revenu, ses replis provisoires. Une autre
   * place en échec durable (Bybit en 403…) ne justifie pas de retélécharger les catalogues sains.
   */
  const aRelire = (courant: MarketCatalog) => courant.unavailableSources.includes("binance") && provisoires.size > 0;
  /** Réessai à 30 s : favoris sans prix confirmé, ou catalogue partiel à relire. */
  const aReessayer = (courant: MarketCatalog) => aSonder(false).length > 0 || aRelire(courant);

  function lancerPasse(): void {
    if (arrete || !catalog) return;
    const courant = catalog;
    // Relecture du catalogue partiel : son rafraîchissement ne republie que s'il change.
    if (aRelire(courant)) void fetchMarketCatalog().catch(() => {});
    confirmerSansSonde();
    passe?.abort();
    const controller = new AbortController();
    passe = controller;
    const symboles = aSonder(false);
    ajusterReessai(aReessayer(courant));
    void Promise.all(symboles.map((symbol) => sonder(symbol, controller.signal, courant)))
      .then(() => { if (!controller.signal.aborted) ajusterReessai(aReessayer(courant)); });
  }

  /**
   * Une sonde Twelve Data coûte un crédit (800/j) et un créneau 8/min partagé avec le graphe ;
   * son routage ne lit aucun catalogue, qui ne la relance donc pas. Une sonde en vol appartient à
   * la session, pas au montage : jamais doublée, même par un remontage, et sa réponse vaut pour la
   * session. Abandonnée en attente de créneau (2,5 s), elle quitte la file sans rien consommer.
   */
  function sonderTradfi(): void {
    if (arrete) return;
    confirmerSansSonde();
    const maintenant = new Date();
    let enAttente = false;
    for (const symbol of aSonder(true)) {
      if (tradfiEnVol.has(symbol) || tradfiSondes.has(symbol)) continue;
      if (!isMarketOpen(classifyTradfi(symbol), maintenant)) { enAttente = true; continue; }
      tradfiEnVol.add(symbol);
      void sonder(symbol, undefined, catalog).then(() => { tradfiEnVol.delete(symbol); tradfiSondes.add(symbol); });
    }
    ajusterAttente(enAttente);
  }

  // Démenties ou retirées pendant le démontage : oubliées avant la 1re passe.
  oublierDementies();
  oublierRetires();
  const recevoir = (value: MarketCatalog) => {
    // Catalogue Binance revenu : les replis provisoires qu'il liste sont reclassés (resondés).
    if (!value.unavailableSources.includes("binance")) {
      for (const symbol of provisoires) if (listeParBinance(value, symbol)) confirmees.delete(symbol);
      provisoires.clear();
    }
    catalog = value;
    lancerPasse();
  };
  const stopCatalogue = subscribeMarketCatalog(recevoir);
  void fetchMarketCatalog().then((value) => { if (value !== catalog) recevoir(value); }).catch(() => {});
  sonderTradfi();
  const cleListe = (symbols: readonly string[]) => symbols.slice().sort().join(",");
  let liste = cleListe(watchlistStore.getState().symbols);
  const stopListe = watchlistStore.subscribe((state) => {
    oublierRetires();
    const suivante = cleListe(state.symbols);
    // Une source confirmée changée ailleurs (réhydratation daemon, autre appareil) est resondée.
    if (!oublierDementies() && suivante === liste) return;
    if (suivante !== liste) tradfiSondes.clear();
    liste = suivante;
    lancerPasse();
    sonderTradfi();
  });
  // Graphe devenu prêt sur un favori sans source : sa place, si elle est en tête du classement 1h
  // (jamais de sonde de prix ici : celles de la passe en cours restent en vol). Un actif hors
  // watchlist n'est ni classé ni mesuré.
  const stopMarche = marketStore.subscribe((state, avant) => {
    if (!favori(state.symbol)) return;
    const place = watchlistStore.getState().sources[state.symbol] ? undefined : placeDuGraphe(state.symbol);
    const dejaPret = avant.dataLoad.status === "ready" && avant.symbol === state.symbol && avant.exchange === state.exchange;
    if (place && !dejaPret && catalog && passe) void grapheEnTete(state.symbol, place, passe.signal, catalog);
  });

  return () => {
    arrete = true;
    passe?.abort();
    ajusterReessai(false);
    ajusterAttente(false);
    stopCatalogue();
    stopListe();
    stopMarche();
  };
}

/** Enregistre/retire une cellule DOM dans la map (callback de ref). */
function registerCell(
  map: Map<string, RowCells>,
  symbol: string,
  field: keyof RowCells,
  el: HTMLElement | null
): void {
  const cells = map.get(symbol) ?? {
    price: null,
    change24h: null,
    change1h: null,
    change7d: null,
    volume: null,
    spark: null,
  };
  // Le callback de ref fournit toujours le bon type d'élément pour le champ visé.
  cells[field] = el as (HTMLSpanElement & HTMLCanvasElement) | null;
  if (Object.values(cells).every((v) => v === null)) map.delete(symbol);
  else map.set(symbol, cells);
}

export function Watchlist() {
  const groups = useStore(watchlistStore, (s) => s.groups);
  const activeGroupId = useStore(watchlistStore, (s) => s.activeGroupId);
  const symbols = useStore(watchlistStore, (s) => s.symbols);
  const sources = useStore(watchlistStore, (s) => s.sources);
  const add = useStore(watchlistStore, (s) => s.add);
  const remove = useStore(watchlistStore, (s) => s.remove);
  const move = useStore(watchlistStore, (s) => s.move);
  const setActiveGroup = useStore(watchlistStore, (s) => s.setActiveGroup);
  const addGroup = useStore(watchlistStore, (s) => s.addGroup);
  const removeGroup = useStore(watchlistStore, (s) => s.removeGroup);

  const currentSymbol = useStore(marketStore, (s) => s.symbol);

  const ouvert = useStore(uiSectionsStore, (s) => s.open.Watchlist ?? true);
  const [edition, setEdition] = useState(false);
  const [draft, setDraft] = useState("");
  const [addingGroup, setAddingGroup] = useState(false);
  const [groupDraft, setGroupDraft] = useState("");
  const [visibleCols, setVisibleCols] = useState<VisibleCols>(DEFAULT_COLS);
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" } | null>(null);
  const [largeurListe, setLargeurListe] = useState(240);
  const listeRef = useRef<HTMLDivElement>(null);

  // Cellules DOM (maj impérative) + dernières valeurs connues (tri par instantané + repaint).
  const cells = useRef(new Map<string, RowCells>());
  const latest = useRef(new Map<string, Snapshot>());

  /** Renvoie (en la créant au besoin) l'entrée de snapshot d'un symbole. */
  const snapOf = (symbol: string): Snapshot => {
    let s = latest.current.get(symbol);
    if (!s) {
      s = { source: sources[symbol] };
      latest.current.set(symbol, s);
    }
    return s;
  };

  const espace = colonnesWatchlistPourLargeur(largeurListe);
  const devise = deviseCommune(symbols);
  // Si les paires portent chacune leur devise ou un nom long, protéger le libellé complet.
  const nomLong = symbols.some((s) => s.length - devise.length > (largeurListe < 320 ? 4 : 6));
  const sparkVisible = visibleCols.spark && espace.spark && (!nomLong || largeurListe >= 355);
  const change24hVisible = visibleCols.change24h && espace.change24h;

  // Colonnes métriques réellement visibles (ordre figé de METRIC_META).
  const metricCols = useMemo(
    () =>
      METRIC_META.filter((c) => {
        if (c.key === "change24h") return change24hVisible;
        return visibleCols[c.key];
      }),
    [visibleCols, change24hVisible]
  );

  useLayoutEffect(() => {
    const el = listeRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const appliquer = (): void => setLargeurListe(el.getBoundingClientRect().width);
    appliquer();
    const obs = new ResizeObserver(appliquer);
    obs.observe(el);
    return () => obs.disconnect();
  }, [ouvert]);

  // Clé stable de l'ENSEMBLE des symboles (indépendante de l'ordre) : un simple
  // réordonnancement ne doit PAS reconnecter le flux ticker ni relancer le poller
  // (les souscriptions ne dépendent que du SET, pas de l'ordre d'affichage).
  const symbolsKey = useMemo(() => symbols.slice().sort().join(","), [symbols]);

  const sourcesKey = symbols.map((symbol) => `${symbol}:${sources[symbol] ?? ""}`).sort().join(",");

  // Un catalogue rétabli relance les prix absents ; une source confirmée n'est plus sondée.
  useEffect(() => suivreProvenancesFavoris(), []);

  // Ordre d'affichage : liste stockée en mode manuel, sinon tri par instantané des valeurs.
  const displayOrder = useMemo(() => {
    if (!sort) return symbols;
    const snap = latest.current;
    const mul = sort.dir === "asc" ? 1 : -1;
    return symbols.slice().sort((a, b) => {
      if (sort.key === "symbol") return a.localeCompare(b) * mul;
      const va = snap.get(a)?.[sort.key];
      const vb = snap.get(b)?.[sort.key];
      // Valeurs absentes (« — ») toujours reléguées en fin, quel que soit le sens.
      if (va === undefined && vb === undefined) return 0;
      if (va === undefined) return 1;
      if (vb === undefined) return -1;
      return (va - vb) * mul;
    });
    // latest.current est une ref (hors render) : le tri est un instantané volontaire.
  }, [symbols, sort]);

  // Souscription ticker (prix / Δ%24h / volume) quand la liste de symboles change.
  useEffect(() => {
    const onTicker = ({ symbol, price, changePercent, quoteVolume }: TickerUpdate) => {
      if (sources[symbol] !== watchlistStore.getState().sources[symbol]) return;
      const snap = snapOf(symbol);
      snap.price = price;
      snap.change24h = changePercent;
      if (quoteVolume !== undefined) snap.volume = quoteVolume;
      const row = cells.current.get(symbol);
      if (!row) return;
      if (row.price) row.price.textContent = formatPrice(price);
      if (row.change24h) writePctCell(row.change24h, changePercent);
      if (row.volume && quoteVolume !== undefined) row.volume.textContent = formatCompact(quoteVolume);
    };
    // La confirmation tardive d'une nouvelle place ne doit pas effacer les autres cotations.
    for (const [sym, dernier] of latest.current) {
      if (!symbols.includes(sym) || dernier.source !== sources[sym]) latest.current.delete(sym);
    }
    for (const [sym, row] of cells.current) {
      if (latest.current.has(sym)) continue;
      for (const key of ["price", "change24h", "volume", "change1h", "change7d"] as const) {
        const cell = row[key];
        if (cell) { cell.textContent = VALEUR_ABSENTE; cell.style.color = ""; }
      }
      row.spark?.getContext("2d")?.clearRect(0, 0, row.spark.width, row.spark.height);
    }
    return subscribeTickers(symbols.filter((symbol) => sources[symbol] !== undefined), onTicker);
    // Dép. sur le SET (symbolsKey), pas sur l'ordre : le réordonnancement ne reconnecte rien.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbolsKey, sourcesKey]);

  // Souscription statistiques enrichies (Δ%1h/7j + sparkline) au refresh lent (5 min).
  useEffect(() => {
    const onBars = ({ symbol, change1h, change7d, spark }: WatchlistBars) => {
      if (sources[symbol] !== watchlistStore.getState().sources[symbol]) return;
      const snap = snapOf(symbol);
      snap.change1h = change1h ?? undefined;
      snap.change7d = change7d ?? undefined;
      snap.sparkPoints = spark;
      const row = cells.current.get(symbol);
      if (!row) return;
      if (row.change1h) writePctCell(row.change1h, change1h);
      if (row.change7d) writePctCell(row.change7d, change7d);
      if (row.spark) drawSparkline(row.spark, spark, readUpDownColors());
    };
    return subscribeWatchlistBars(symbols.filter((symbol) => sources[symbol] !== undefined), onBars);
    // Dép. sur le SET (symbolsKey), pas sur l'ordre (cf. souscription ticker ci-dessus).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbolsKey, sourcesKey]);

  // Repaint depuis les dernières valeurs connues après tout re-render de structure (changement
  // de liste, d'onglet, de colonnes ou de tri) : évite le flash « — » d'une cellule qui vient
  // (ré)apparaître avant le prochain tick / refresh lent. useLayoutEffect => refs déjà attachées.
  useLayoutEffect(() => {
    if (!ouvert) return;
    cells.current.forEach((row, sym) => {
      const snap = latest.current.get(sym);
      if (!snap) return;
      if (row.price && snap.price !== undefined) row.price.textContent = formatPrice(snap.price);
      if (row.change24h) writePctCell(row.change24h, snap.change24h);
      if (row.change1h) writePctCell(row.change1h, snap.change1h);
      if (row.change7d) writePctCell(row.change7d, snap.change7d);
      if (row.volume && snap.volume !== undefined) row.volume.textContent = formatCompact(snap.volume);
    });
    const repeindre = () => {
      const colors = readUpDownColors();
      cells.current.forEach(({ spark }, sym) => {
        const points = latest.current.get(sym)?.sparkPoints;
        if (spark && points) drawSparkline(spark, points, colors);
      });
    };
    repeindre();
    const theme = new MutationObserver(repeindre);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => theme.disconnect();
  }, [ouvert, displayOrder, metricCols, sparkVisible]);

  const submitAdd = () => {
    add(draft);
    setDraft("");
  };

  const submitGroup = () => {
    addGroup(groupDraft);
    setGroupDraft("");
    setAddingGroup(false);
  };

  /** La provenance d'un prix déjà confirmé est transmise atomiquement au graphe. */
  const selectSymbol = (sym: string) => {
    const market = marketStore.getState();
    const source = watchlistStore.getState().sources[sym];
    if (source) market.setMarket({ exchange: source, symbol: sym, timeframe: market.timeframe });
    else market.setSymbol(sym);
  };

  /** Cycle de tri d'une colonne : (inactif→desc→asc→manuel) ; symbole part en asc. */
  const toggleSort = (key: SortKey) => {
    setSort((prev) => {
      if (!prev || prev.key !== key) return { key, dir: key === "symbol" ? "asc" : "desc" };
      if (key === "symbol") return prev.dir === "asc" ? { key, dir: "desc" } : null;
      return prev.dir === "desc" ? { key, dir: "asc" } : null;
    });
  };

  const sortMark = (key: SortKey): string => {
    if (!sort || sort.key !== key) return "";
    return sort.dir === "asc" ? " ▲" : " ▼";
  };

  const manual = sort === null;
  const colonnes = [
    "minmax(69px,1fr)",
    ...(sparkVisible ? ["52px"] : []),
    "minmax(75px,max-content)",
    ...metricCols.map(() => "minmax(71px,max-content)"),
  ].join(" ");

  // Menu ⚙ des colonnes — primitive MenuDeroulant (Échap, clic extérieur, ↑/↓).
  const columnsMenu = (
    <MenuDeroulant
      declencheur="Colonnes"
      titre="Colonnes"
      ariaLabel="Colonnes de la watchlist"
      align="right"
      classePanneau="w-36"
      chevron={false}
      declencheurClasse="rounded px-2 py-1 text-xs text-text-dim transition hover:text-text"
    >
      {() =>
        (
          [
            { key: "change24h" as const, label: "Δ% 24h" },
            { key: "change1h" as const, label: "Δ% 1h" },
            { key: "change7d" as const, label: "Δ% 7j" },
            { key: "volume" as const, label: "Volume 24h" },
            { key: "spark" as const, label: "Courbe 24 h" },
          ] as const
        ).map((c) => (
          <label
            key={c.key}
            role="menuitem"
            tabIndex={-1}
            className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11px] text-text hover:bg-bg"
          >
            <input
              type="checkbox"
              checked={visibleCols[c.key]}
              onChange={() => setVisibleCols((v) => ({ ...v, [c.key]: !v[c.key] }))}
              className="accent-accent"
            />
            {c.label}
          </label>
        ))
      }
    </MenuDeroulant>
  );

  return (
    <SidebarSection title="Watchlist" label="Liste de suivi" collapsible badge={devise || undefined} action={
      <button type="button" className={edition ? "axiom-side-icon is-editing" : "axiom-side-icon"}
        aria-pressed={edition} aria-label="Modifier la liste de suivi" title="Groupes, colonnes et ordre de la liste"
        onClick={() => setEdition(!edition)}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" stroke="currentColor"
          strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d={edition ? "m4 12 5 5 11-11" : "m4 16-1 5 5-1L21 7l-4-4L4 16Zm10-10 4 4"} />
        </svg>
      </button>
    }>
      {(edition || groups.length > 1) && <div className="axiom-watch-groups">
        {groups.map((g) => (
          <button
            key={g.id}
            type="button"
            onClick={() => setActiveGroup(g.id)}
            aria-pressed={g.id === activeGroupId}
            className={`shrink-0 rounded px-2 py-1 text-xs transition ${
              g.id === activeGroupId
                ? "bg-accent text-accent-ink"
                : "text-text-dim hover:text-text"
            }`}
          >
            {g.name}
          </button>
        ))}
        {edition && groups.length > 1 && (
          <button
            type="button"
            onClick={() => removeGroup(activeGroupId)}
            aria-label="Supprimer l'onglet actif"
            className="shrink-0 px-1 text-text-dim transition hover:text-down"
          >
            −
          </button>
        )}
        {edition && (addingGroup ? (
          <input
            autoFocus
            value={groupDraft}
            onChange={(e) => setGroupDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitGroup();
              if (e.key === "Escape") {
                setGroupDraft("");
                setAddingGroup(false);
              }
            }}
            onBlur={() => {
              setGroupDraft("");
              setAddingGroup(false);
            }}
            placeholder="Nom" aria-label="Nom du groupe"
            spellCheck={false}
            className="w-16 shrink-0 rounded border border-border bg-bg px-1 py-0.5 text-[10px] text-text outline-none focus:border-accent"
          />
        ) : (
          <button
            type="button"
            onClick={() => setAddingGroup(true)}
            aria-label="Nouvel onglet"
            className="shrink-0 px-1 text-text-dim transition hover:text-text"
          >
            +
          </button>
        ))}
        {edition && columnsMenu}
      </div>}

      {/* L'en-tête et les lignes partagent la grille et le défilement horizontal des colonnes facultatives. */}
      <div ref={listeRef} className="axiom-watch-table">
        <div className="axiom-watch-grid" style={{ gridTemplateColumns: colonnes }}>
          <div className="axiom-watch-head">
            <button type="button" onClick={() => toggleSort("symbol")}>Actif{sortMark("symbol")}</button>
            {sparkVisible && <span aria-hidden="true" />}
            <span>Prix</span>
            {metricCols.map((col) => (
              <button key={col.key} type="button" onClick={() => toggleSort(col.key)}>
                {col.label}{sortMark(col.key)}
              </button>
            ))}
          </div>
          {displayOrder.map((sym, i) => {
            const source = resolveTickerSource(sym, sources[sym]);
            const selected = sym === currentSymbol;
            const attente = sources[sym] === undefined && isTickerSource(source);
            return (
              <div key={sym} className="axiom-watchlist-row" data-edit={edition}>
                <button type="button" className="axiom-watch-select" onClick={() => selectSymbol(sym)}
                  aria-label={sym} aria-current={selected || undefined}
                  aria-describedby={`cours-suivi-${i}`} title={sym + " · " + (attente ? "Recherche de la source…" : source)}>
                  <span className="axiom-watch-asset">
                    <AssetIcon symbol={sym} />
                    <span>
                      {devise ? sym.slice(0, -devise.length) : sym}
                      {!isTickerSource(source) && <small>Ticker indisponible</small>}
                    </span>
                  </span>
                  {attente ? (
                    <span id={`cours-suivi-${i}`} className="axiom-watch-pending">Source en attente…</span>
                  ) : <>
                    {sparkVisible && (
                      <canvas aria-hidden="true" ref={(el) => registerCell(cells.current, sym, "spark", el)}
                        width={52} height={25} className="axiom-watch-spark" />
                    )}
                    <span id={`cours-suivi-${i}`} className="contents">
                      <span ref={(el) => registerCell(cells.current, sym, "price", el)}>—</span>
                      {metricCols.map((col) => (
                        <span key={col.key} ref={(el) => registerCell(cells.current, sym, col.key, el)}>—</span>
                      ))}
                    </span>
                  </>}
                </button>
                <div className="axiom-watch-tools">
                  <button type="button" onClick={() => remove(sym)} aria-label={`Retirer ${sym}`}>Retirer</button>
                  {manual && <>
                    <button type="button" onClick={() => move(sym, -1)} disabled={i === 0}
                      aria-label={`Monter ${sym}`}>↑</button>
                    <button type="button" onClick={() => move(sym, 1)} disabled={i === displayOrder.length - 1}
                      aria-label={`Descendre ${sym}`}>↓</button>
                  </>}
                </div>
              </div>
            );
          })}
        </div>
        {symbols.length === 0 && <p className="px-5 py-3 text-xs text-text-dim">Ajoute un premier actif à cette liste.</p>}
      </div>
      <form className="axiom-watch-add" onSubmit={(e) => { e.preventDefault(); submitAdd(); }}>
        <input value={draft} onChange={(e) => setDraft(e.target.value.toUpperCase())}
          placeholder="Ajouter (ex. BNBUSDT)" aria-label="Ajouter un actif à la liste de suivi"
          autoComplete="off" spellCheck={false} />
        <button type="submit" disabled={!draft.trim()} aria-label="Ajouter à la liste de suivi">
          <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" stroke="currentColor"
            strokeWidth="1.7" strokeLinecap="round"><path d="M5 12h14M12 5v14" /></svg>
        </button>
      </form>
    </SidebarSection>
  );
}
