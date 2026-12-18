/**
 * SymbolBanner — bandeau d'en-tête du graphe (monté DANS le conteneur du chart,
 * en surimpression haut-gauche). Affiche : dernier prix, variation 24 h, haut/bas
 * 24 h, volume 24 h et le COMPTE À REBOURS de clôture de la bougie courante.
 *
 * Contrat de perf (comme Watchlist) : AUCUN re-render React sur tick. Le symbole et
 * le timeframe (basse fréquence) viennent d'un sélecteur Zustand (re-render admis à
 * leur changement) ; TOUT le reste (haute fréquence) est écrit IMPÉRATIVEMENT dans le
 * DOM via des refs. Deux sources :
 *  - variation 24 h : abonnement `subscribeTickers` existant (data/ticker.ts) ;
 *  - prix / H-L / volume : dérivés du buffer de bougies (marketStore), fenêtre 24 h.
 */
import { createPortal } from "react-dom";
import { MarketHeader } from "./MarketHeader";
import { lazy, Suspense, useContext, useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import type { Candle, ExchangeId, Timeframe, Unsubscribe } from "@axiom/types";
import { marketStore, sansMarchePerp } from "../store/market";
import { DensiteLiquidations } from "./DensiteLiquidations";
import { syntheticsStore } from "../store/synthetics";
import { denominateurStore } from "../store/denominateur";
import {
  classifyTradfi,
  isMarketOpen,
  isTickerSource,
  subscribeTickers,
  type TickerUpdate,
} from "../data/ticker";
import { formatSyntheticLabel, parseSyntheticSymbol } from "../data/synthetic";
import { COMPOSITION_DOMINANCE_STABLECOINS, estSerieEnPourcentage, estSymboleCapitalisation } from "../data/mcap";
import { sourcesCapitalisationStore, type SourceCapitalisation } from "../data/mcapCandles";
import {
  baseDuRatio,
  DENOMINATEURS_CRYPTO,
  DENOMINATEURS_DEVISES,
  DENOMINATEURS_INDICES,
  DENOMINATEURS_MATIERES,
  detailDenominateur,
  estRatio,
  libelleBandeauRatio,
  libelleDenominateur,
  noteDollar,
  symboleRatio,
  type DenominateurId,
} from "../data/ratio";
import { supportedTimeframesFor, timeframeProche } from "../data/adapters";
import { MenuDeroulant } from "./ui";
import { ErrorBoundary } from "./ErrorBoundary";
import { formatCompact, formatCountdown, formatPct, formatPourcentage, formatPrice } from "../lib/format";
import { useMobileLayout } from "../hooks/useMobileLayout";

/** Sélecteur « Autre actif… » : chargé à la demande, hors du chargement initial (chunk séparé). */
const ChoixDiviseur = lazy(() => import("./ChoixDiviseur").then((m) => ({ default: m.ChoixDiviseur })));

/** Durée (ms) d'une bougie pour les timeframes à pas FIXE. */
export const TF_DURATION_MS: Partial<Record<Timeframe, number>> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
  "1w": 604_800_000,
};

/**
 * Horodatage (ms) de clôture de la bougie ouverte à `openTime` pour le timeframe `tf`.
 * Pas fixe : `openTime + durée`. TF calendaires (1M/3M/6M/12M) : début du bucket
 * calendaire suivant en UTC (gère le passage d'année). PURE & testée.
 */
export function nextCloseTs(openTime: number, tf: Timeframe): number {
  const ms = TF_DURATION_MS[tf];
  if (ms !== undefined) return openTime + ms;
  const months = tf === "1M" ? 1 : tf === "3M" ? 3 : tf === "6M" ? 6 : tf === "12M" ? 12 : 0;
  if (months > 0) {
    const d = new Date(openTime);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1);
  }
  return openTime; // timeframe inconnu : pas de rebours (rebours nul).
}

/** Statistiques haut/bas/volume sur les 24 dernières heures. */
export interface Rolling24h {
  high: number;
  low: number;
  volume: number;
}

/**
 * Haut/bas/volume sur les bougies dont l'ouverture est ≥ `referenceMs − 24 h`. Le buffer
 * étant trié par temps croissant, on parcourt depuis la fin et on s'arrête au franchissement
 * de la borne. Renvoie null si aucune bougie dans la fenêtre. PURE & testée.
 *
 * APPROXIMATION (documentée) : si le buffer couvre MOINS de 24 h (ex. 500 bougies 1 m ≈ 8 h
 * avant pagination), la fenêtre se réduit aux bougies disponibles — les valeurs sont alors
 * « sur l'historique chargé », pas strictement 24 h.
 */
export function rolling24h(candles: Candle[], referenceMs: number): Rolling24h | null {
  const cutoff = referenceMs - 86_400_000;
  let high = -Infinity;
  let low = Infinity;
  let volume = 0;
  let count = 0;
  for (let i = candles.length - 1; i >= 0; i--) {
    const c = candles[i];
    if (c === undefined) continue;
    if (c.time < cutoff) break; // buffer trié croissant : tout ce qui précède est hors fenêtre.
    if (c.high > high) high = c.high;
    if (c.low < low) low = c.low;
    volume += c.volume;
    count++;
  }
  return count === 0 ? null : { high, low, volume };
}

/**
 * Libellé de provenance d'une série de capitalisation, à partir de la source RÉELLEMENT
 * servie par `capitalisationAdapter.fetchKlines` (jamais re-devinée par disponibilité).
 * `undefined` (fetch pas encore abouti) → null : le bandeau se tait plutôt que de mentir.
 * PURE & testée.
 */
export function libelleSourceCapitalisation(
  source: SourceCapitalisation | undefined,
  timeframe: Timeframe,
): string | null {
  if (source === undefined) return null;
  if (source === "cmc") {
    return `CoinMarketCap · ${timeframe === "1h" || timeframe === "4h" ? timeframe : "daily"}`;
  }
  return source === "ccdata" ? "CCData · daily" : "CoinGecko · local";
}

/** Prix et haut/bas du bandeau : « 9.53 % » pour une série en % (STABLE.D), prix adaptatif sinon. PURE & testée. */
export function formatValeurBandeau(valeur: number, enPourcentage: boolean): string {
  return enPourcentage ? formatPourcentage(valeur) : formatPrice(valeur);
}

/**
 * Remet la variation 24 h à l'état neutre (« — », couleur de texte par défaut).
 * Le texte est écrit IMPÉRATIVEMENT dans le DOM (aucun re-render sur tick) : React ne
 * le rétablit pas au changement d'identité — sans ce reset, la variation de l'ANCIEN
 * symbole restait affichée indéfiniment sur un symbole SANS ticker (ratio ÷BTC, SYN,
 * TOTAL — isTickerSource("synthetic") est faux, l'abonnement est un no-op).
 * PURE (élément injecté), testée sans DOM.
 */
export function resetVariation24h(
  el: { textContent: string | null; style: { color: string } } | null,
): void {
  if (el === null) return;
  el.textContent = "—";
  el.style.color = "var(--text)";
}

/** Souscription ticker du bandeau, explicitement liée à la source du marché affiché. */
export function subscribeSymbolBannerTicker(
  exchange: ExchangeId,
  symbol: string,
  cb: (update: TickerUpdate) => void,
): Unsubscribe {
  if (!isTickerSource(exchange)) return () => {};
  return subscribeTickers([symbol], cb, { source: exchange });
}

/** Classes d'un bouton de ratio (état actif = teinte pleine, comme le ÷BTC d'origine). */
function classeBouton(actif: boolean, mobile = false): string {
  return `pointer-events-auto rounded border px-2 py-1 text-xs ${mobile ? "min-h-11 min-w-11" : ""} ${
    actif
      ? "border-emerald-500 bg-emerald-500 text-accent-ink"
      : "border-neutral-700 bg-neutral-900 text-neutral-300 hover:border-neutral-500"
  }`;
}

/**
 * Boutons de ratio du bandeau :
 *  - « ÷BTC », bouton fixe : un clic pose le ratio, un second revient à la jambe A ;
 *  - un bouton SCINDÉ « ÷ETH ▾ » pour les autres dénominateurs fixes, choisis dans un menu
 *    groupé : crypto (ETH, SOL), indices (Nasdaq 100, S&P 500), matières premières (or,
 *    argent, cuivre, pétrole… et paniers d'ETF) et devises (« en CHF », « en JPY »…) ;
 *  - un ratio LIBRE actif (posé par « Autre actif… », ou tout SYN « A / B » que ce sélecteur
 *    aurait composé) s'affiche « ÷<jambe B> » enfoncé sur le bouton scindé ; un clic revient
 *    à la jambe A ;
 *  - « Autre actif… », dernière entrée du menu, ouvre le sélecteur `ChoixDiviseur` (chargé à
 *    la demande) : n'importe quel actif du catalogue commun divise la jambe A. Échap y rend le
 *    focus au bouton ▾ ; un changement de marché le ferme.
 *
 * Composant ENFANT à dessein : ses états de menu et de sélecteur (useState) ne doivent pas
 * re-rendre le bandeau, dont le prix / H-L / volume sont écrits IMPÉRATIVEMENT dans le DOM.
 *
 * Trois règles :
 *  - le ratio ACTIF se déduit du symbole seul (`estRatio`) — c'est lui qui décide quel
 *    bouton est en teinte pleine et vers quelle jambe le détoggle revient ;
 *  - quand un ratio est actif, les AUTRES dénominateurs se composent depuis sa jambe A
 *    (`baseDuRatio` : le symbole SYN courant, de source `synthetic`, n'est pas basculable
 *    tel quel) — d'où ÷BTC ⇄ ÷ETH ⇄ ÷Or ⇄ en CHF en un clic chacun ;
 *  - le bouton scindé suit le ratio actif quand celui-ci n'est pas ÷BTC (sinon il
 *    deviendrait impossible de le détoggler), sinon la préférence persistée — qui ne retient
 *    jamais un diviseur libre.
 */
function BoutonsRatio({
  exchange,
  symbol,
  timeframe,
}: {
  exchange: ExchangeId;
  symbol: string;
  timeframe: Timeframe;
}) {
  const mobile = useMobileLayout();
  const choisi = useStore(denominateurStore, (s) => s.denominateur);
  const setChoisi = useStore(denominateurStore, (s) => s.setDenominateur);
  const [autreActif, setAutreActif] = useState(false);
  const ancre = useRef<HTMLSpanElement>(null);
  // Tout changement de marché (choix posé, watchlist, raccourci…) ferme le sélecteur.
  useEffect(() => setAutreActif(false), [exchange, symbol]);

  const actif = estRatio(symbol, exchange);
  // Base de composition : la jambe A du ratio actif, sinon le marché courant.
  const { symbol: baseSym, exchange: baseEx } = baseDuRatio(actif, symbol, exchange);
  const libre = actif !== null && actif.denom === null;

  /**
   * Pose le ratio ÷denom (sans jamais détoggler). Sans cible composable : rien. Unité de temps
   * absente du ratio (ex. 4h, dont la grille Twelve Data diffère) : la suivante proposée, sinon
   * la plus longue — jamais une chute vers la minute.
   */
  const poser = (denom: DenominateurId): void => {
    const cible = symboleRatio(baseSym, baseEx, denom);
    if (cible === null) return;
    const tf = timeframeProche(supportedTimeframesFor("synthetic", cible), timeframe) ?? timeframe;
    syntheticsStore.getState().addRecent(cible);
    marketStore.getState().setMarket({ exchange: "synthetic", symbol: cible, timeframe: tf });
  };

  /** Clic sur un bouton : détoggle si CE dénominateur est actif, sinon pose son ratio. */
  const basculer = (denom: DenominateurId): void => {
    if (actif !== null && actif.denom === denom) {
      marketStore.getState().setMarket({
        exchange: baseEx,
        symbol: baseSym,
        timeframe,
      });
      return;
    }
    poser(denom);
  };

  const disponible = (denom: DenominateurId): boolean =>
    actif?.denom === denom || symboleRatio(baseSym, baseEx, denom) !== null;
  /** Infobulle : jambe réellement divisée, stablecoin compté pour 1 USD s'il y a lieu. */
  const note = noteDollar(baseSym, baseEx);
  const detail = (denom: DenominateurId, prefixe = "Ratio vs"): string => {
    const tradfi = !(DENOMINATEURS_CRYPTO as readonly string[]).includes(denom);
    return `${prefixe} ${detailDenominateur(denom)}${tradfi && note ? ` — ${note}` : ""}`;
  };
  const raison = (denom: DenominateurId): string =>
    (DENOMINATEURS_CRYPTO as readonly string[]).includes(denom)
      ? `${libelleDenominateur(denom)} indisponible : l'actif est déjà ${denom} ou coté en ${denom}`
      : `${libelleDenominateur(denom)} indisponible : actif non coté en dollar, ou déjà cette référence`;
  // Puce du menu : le ratio affiché, sinon la préférence du bouton scindé.
  const marque = actif === null ? choisi : actif.denom;

  // Bouton scindé : tout sauf BTC, qui garde son bouton propre. Si le dénominateur
  // préféré n'est pas composable ici (ex. ÷ETH sur ETHUSDT, ÷Or sur BTCEUR), on retombe
  // sur le premier disponible plutôt que de faire disparaître le bouton.
  const groupes: Array<[titre: string, cle: string, liste: DenominateurId[]]> = [
    ["Crypto", "crypto", DENOMINATEURS_CRYPTO.filter((d) => d !== "BTC")],
    ["Indices", "indices", [...DENOMINATEURS_INDICES]],
    ["Matières premières", "matieres", [...DENOMINATEURS_MATIERES]],
    ["Devises", "devises", [...DENOMINATEURS_DEVISES]],
  ];
  const candidats = groupes.flatMap(([, , liste]) => liste);
  const disponibles = candidats.filter(disponible);
  const denomScinde: DenominateurId | undefined =
    actif !== null && actif.denom !== null && actif.denom !== "BTC"
      ? actif.denom
      : disponibles.includes(choisi)
        ? choisi
        : disponibles[0];

  return (
    <>
      {disponible("BTC") && (
        <button
          type="button"
          title={actif?.denom === "BTC" ? `Revenir à ${actif.spec.legA}` : "Ratio vs BTC"}
          onClick={() => basculer("BTC")}
          aria-pressed={actif?.denom === "BTC"}
          className={classeBouton(actif?.denom === "BTC", mobile)}
        >
          ÷BTC
        </button>
      )}

      {(denomScinde !== undefined || libre) && (
        <span ref={ancre} className="pointer-events-auto relative inline-flex">
          <button
            type="button"
            title={
              libre || actif?.denom === denomScinde
                ? `Revenir à ${baseSym}`
                : detail(denomScinde as DenominateurId)
            }
            onClick={() => (libre
              ? marketStore.getState().setMarket({ exchange: baseEx, symbol: baseSym, timeframe })
              : basculer(denomScinde as DenominateurId))}
            aria-pressed={libre || actif?.denom === denomScinde}
            className={`${classeBouton(libre || actif?.denom === denomScinde, mobile)} rounded-r-none border-r-0`}
          >
            {libre ? `÷${actif.spec.legB}` : libelleDenominateur(denomScinde as DenominateurId)}
          </button>
          <MenuDeroulant
            declencheur="▾"
            chevron={false}
            ariaLabel="Choisir l'actif de comparaison"
            titre="Choisir l'actif de comparaison"
            align="right"
            classePanneau="w-56"
            declencheurClasse={`${classeBouton(false, mobile)} rounded-l-none px-1`}
          >
            {(fermer) => <>{groupes.map(([titre, cle, liste]) => (
              <div key={cle} role="group" aria-labelledby={`ratio-groupe-${cle}`} className="flex flex-col">
                <span id={`ratio-groupe-${cle}`} className="px-2 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-text-dim">
                  {titre}
                </span>
                {liste.map((denom) => (
                  <button
                    key={denom}
                    type="button"
                    role="menuitem"
                    disabled={!disponible(denom)}
                    title={disponible(denom) ? detail(denom, "Comparer vs") : raison(denom)}
                    onClick={() => {
                      setChoisi(denom);
                      poser(denom);
                      fermer();
                    }}
                    className={`flex ${mobile ? "min-h-11" : ""} items-center gap-1.5 px-2 py-1 text-left text-xs ${
                      disponible(denom)
                        ? "text-text hover:bg-neutral-800 focus:bg-neutral-800 focus:outline-none"
                        : "cursor-not-allowed text-text-dim"
                    }`}
                  >
                    <span aria-hidden className="w-2 text-accent">{marque === denom ? "•" : ""}</span>
                    <span>{libelleDenominateur(denom)}</span>
                  </button>
                ))}
              </div>
            ))}
              <div role="separator" className="my-1 border-t border-border" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  fermer();
                  setAutreActif(true);
                }}
                className={`flex ${mobile ? "min-h-11" : ""} w-full items-center gap-1.5 px-2 py-1 text-left text-xs text-text hover:bg-neutral-800 focus:bg-neutral-800 focus:outline-none`}
              >
                <span aria-hidden className="w-2 text-accent">{libre ? "•" : ""}</span>
                <span>Autre actif…</span>
              </button>
            </>}
          </MenuDeroulant>
          {/* Chunk introuvable (hash périmé, hors ligne) : seul le sélecteur tombe, pas la grille des graphiques. */}
          {autreActif && (
            <ErrorBoundary scope="Autre actif" compact recovery="reload">
              <Suspense fallback={null}>
                <ChoixDiviseur
                  base={{ symbol: baseSym, exchange: baseEx }}
                  timeframe={timeframe}
                  fermer={(rendreFocus) => {
                    setAutreActif(false);
                    if (rendreFocus) ancre.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus();
                  }}
                />
              </Suspense>
            </ErrorBoundary>
          )}
        </span>
      )}
    </>
  );
}

export function SymbolBanner({ onClotures }: { onClotures?: (bouton: HTMLButtonElement) => void } = {}) {
  const marketHeader = useContext(MarketHeader);
  const [statsOpen, setStatsOpen] = useState(false);
  const headerPrice = useRef<HTMLSpanElement>(null);
  const headerChange = useRef<HTMLSpanElement>(null);
  const mobile = useMobileLayout();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const exchange = useStore(marketStore, (s) => s.exchange);
  const symbol = useStore(marketStore, (s) => s.symbol);
  const timeframe = useStore(marketStore, (s) => s.timeframe);
  useStore(marketStore, (s) => s.dataLoad.status);
  const syntheticSpec = exchange === "synthetic" ? parseSyntheticSymbol(symbol) : null;
  // Ratio fixe Twelve Data ou libre : « BTCUSDT ÷Or », « BTCUSD ÷ BTCUSDT » ; sinon le libellé SYN.
  const ratioActif = syntheticSpec ? estRatio(symbol, exchange) : null;
  const bannerSymbol = (ratioActif && libelleBandeauRatio(ratioActif))
    ?? (syntheticSpec ? formatSyntheticLabel(syntheticSpec) : symbol);
  const estCapitalisation =
    estSymboleCapitalisation(symbol) || syntheticSpec?.exA === "mcap" || syntheticSpec?.exB === "mcap";
  // Pour un ratio, la jambe mcap porte la provenance (fetchKlines est appelé avec elle).
  const cleSource = syntheticSpec?.exA === "mcap"
    ? syntheticSpec.legA
    : syntheticSpec?.exB === "mcap"
      ? syntheticSpec.legB
      : symbol;
  const sourceServie = useStore(
    sourcesCapitalisationStore,
    (s) => s.sources[`${cleSource}:${timeframe}`],
  );
  const sourceCapitalisation = estCapitalisation
    ? libelleSourceCapitalisation(sourceServie, timeframe)
    : null;
  // Dominance (en %) : composition en infobulle, « Vol » masqué (toujours nul), valeurs en %.
  const enPourcentage = estSerieEnPourcentage(exchange, symbol);
  const hasClosedTradfiLeg = syntheticSpec !== null && (
    (syntheticSpec.exA === "twelvedata" && !isMarketOpen(classifyTradfi(syntheticSpec.legA), new Date())) ||
    (syntheticSpec.exB === "twelvedata" && !isMarketOpen(classifyTradfi(syntheticSpec.legB), new Date()))
  );

  const priceRef = useRef<HTMLSpanElement>(null);
  const changeRef = useRef<HTMLSpanElement>(null);
  const highRef = useRef<HTMLSpanElement>(null);
  const lowRef = useRef<HTMLSpanElement>(null);
  const volRef = useRef<HTMLSpanElement>(null);
  const countdownRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    // Dernière variation 24 h connue (source ticker) : sert au texte ET à la couleur du prix.
    let changePct = Number.NaN;
    const pct = estSerieEnPourcentage(exchange, symbol);

    /** Applique la teinte up/down (token de thème) au prix et à la variation. */
    const applyColor = (): void => {
      const color = !Number.isFinite(changePct)
        ? "var(--text)"
        : changePct >= 0
          ? "var(--up)"
          : "var(--down)";
      if (priceRef.current) priceRef.current.style.color = color;
      if (changeRef.current) changeRef.current.style.color = color;
      if (headerChange.current) headerChange.current.style.color = color;
    };

    /** Recalcule prix + H/L/volume 24 h depuis le buffer de bougies (écritures DOM directes). */
    const updateFromCandles = (): void => {
      const candles = marketStore.getState().candles;
      const last = candles.at(-1);
      if (last === undefined) {
        if (priceRef.current) priceRef.current.textContent = "—";
        if (headerPrice.current) headerPrice.current.textContent = "—";
        if (highRef.current) highRef.current.textContent = "—";
        if (lowRef.current) lowRef.current.textContent = "—";
        if (volRef.current) volRef.current.textContent = "—";
        return;
      }
      const close = formatValeurBandeau(last.close, pct);
      if (priceRef.current) priceRef.current.textContent = close;
      if (headerPrice.current) headerPrice.current.textContent = close;
      const stats = rolling24h(candles, Date.now());
      if (highRef.current) highRef.current.textContent = stats ? formatValeurBandeau(stats.high, pct) : "—";
      if (lowRef.current) lowRef.current.textContent = stats ? formatValeurBandeau(stats.low, pct) : "—";
      if (volRef.current) volRef.current.textContent = stats ? formatCompact(stats.volume) : "—";
      applyColor();
    };

    /** Recalcule le compte à rebours de clôture de la bougie courante. */
    const updateCountdown = (): void => {
      const last = marketStore.getState().candles.at(-1);
      if (countdownRef.current) {
        countdownRef.current.textContent = last
          ? formatCountdown(nextCloseTs(last.time, timeframe) - Date.now())
          : "—";
      }
    };

    // Nouvelle identité : la variation de l'ancien symbole est effacée AVANT toute
    // souscription (elle ne sera ré-écrite que si la nouvelle source a un ticker).
    resetVariation24h(changeRef.current);
    resetVariation24h(headerChange.current);

    // État initial (le backfill a pu déjà remplir le buffer avant ce montage).
    updateFromCandles();
    updateCountdown();

    // Variation 24 h : ticker existant (routé par source dans data/ticker.ts).
    // Une série synthétique n'a pas de ticker natif ; sa variation viendra d'une
    // dérivation dédiée plus tard, pas du flux d'une jambe arbitraire.
    const unsubTicker = subscribeSymbolBannerTicker(exchange, symbol, (u) => {
      changePct = u.changePercent;
      if (changeRef.current) changeRef.current.textContent = formatPct(u.changePercent);
      if (headerChange.current) headerChange.current.textContent = formatPct(u.changePercent);
      applyColor();
    });

    // Prix / H-L / volume : chaque tick du buffer marché (haute fréquence, DOM impératif).
    const unsubMarket = marketStore.subscribe(updateFromCandles);

    // Compte à rebours : 1 Hz.
    const timer = window.setInterval(updateCountdown, 1000);

    return () => {
      unsubTicker();
      unsubMarket();
      window.clearInterval(timer);
    };
  // `exchange` est une partie de l'identité : un changement de source à symbole égal doit
  // aussi remplacer l'abonnement ticker, sinon la variation 24 h resterait celle de l'ancienne.
  }, [exchange, symbol, timeframe, marketHeader]);

  const stats = <>
    <span><span>{marketHeader ? "Haut 24 h" : "H "}</span><span ref={highRef} className="text-text">—</span></span>
    <span><span>{marketHeader ? "Bas 24 h" : "L "}</span><span ref={lowRef} className="text-text">—</span></span>
    {!enPourcentage && <span><span>{marketHeader ? "Volume 24 h" : "Vol "}</span><span ref={volRef} className="text-text">—</span></span>}
  </>;

  return (
    <div data-chart-banner data-chart-entete className={`pointer-events-none absolute top-2 z-10 flex flex-wrap items-center gap-x-3 gap-y-1 rounded border border-border bg-surface/80 text-xs tabular-nums text-text-dim backdrop-blur-sm ${mobile ? "left-1 right-1 px-2" : "left-2 px-2.5 py-1"}`}>
      <span title={enPourcentage ? COMPOSITION_DOMINANCE_STABLECOINS : bannerSymbol} className={`font-semibold text-text ${mobile ? "min-w-0 max-w-[28%] truncate" : ""}`}>{bannerSymbol}</span>
      <span className="text-text-dim">{timeframe}</span>
      <span ref={priceRef} className="min-w-0 font-semibold text-text">
        —
      </span>
      <span ref={changeRef} className={mobile && !detailsOpen ? "hidden min-[390px]:inline" : ""}>—</span>
      {mobile && <button type="button" aria-expanded={detailsOpen} aria-controls="chart-banner-details"
        aria-label="Détails du marché et ratios"
        onClick={() => setDetailsOpen((open) => !open)}
        className="pointer-events-auto ml-auto min-h-11 shrink-0 rounded px-2 text-text"
      >Détails {detailsOpen ? "▴" : "▾"}</button>}
      <div id="chart-banner-details" className={mobile
        ? `${detailsOpen ? "flex" : "hidden"} pointer-events-auto max-h-[35dvh] w-full flex-wrap items-center gap-x-3 gap-y-2 overflow-y-auto overscroll-contain border-t border-border py-2`
        : "contents"}>
      {sourceCapitalisation !== null && (
        <span className="text-text-dim">{sourceCapitalisation}</span>
      )}
      {hasClosedTradfiLeg && (
        <span className="text-text-dim">jambe tradfi : dernier close (marché fermé)</span>
      )}
      {!sansMarchePerp(exchange, symbol) && <DensiteLiquidations onClotures={onClotures && (bouton => {
        onClotures(bouton);
        setDetailsOpen(false);
      })} />}
      <BoutonsRatio exchange={exchange} symbol={symbol} timeframe={timeframe} />
      {marketHeader ? createPortal(<>
        <span ref={headerPrice} className="terminal-price">—</span>
        <span ref={headerChange} className="terminal-change" title="Variation sur 24 h">—</span>
        <div className="terminal-summary">
          <button type="button" aria-label="Statistiques sur 24 h" aria-expanded={statsOpen}
            aria-controls="stats-24h" onBlur={() => setStatsOpen(false)}
            onKeyDown={(event) => {
              if (event.key === "Escape") { event.preventDefault(); setStatsOpen(false); }
            }}
            onClick={() => setStatsOpen(!statsOpen)}>24 h ▾</button>
          <div id="stats-24h" className="terminal-stats">{stats}</div>
        </div>
      </>, marketHeader) : stats}
      <span>
        ⏱ <span ref={countdownRef} className="text-text">—</span>
      </span>
      </div>
    </div>
  );
}
