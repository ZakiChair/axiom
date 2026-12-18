/**
 * Fenêtre « Liquidations » (mnémonique LIQ) — l’onglet Live lit le buffer borné du
 * singleton (`liqEventsStore`, cf. chart/liquidationMarkers.ts : seed daemon/localStorage/
 * Coinalyze + live) au lieu d'ouvrir son propre WS. Le flux est retenu via
 * `retenirFluxLiq` (refcount) : il est actif sur Live et Historique ou quand la
 * heatmap du chart est ON — mêmes chiffres partout, un seul jeu de sockets.
 *
 * Trois onglets (primitive `Onglets`) :
 *  • « Futures » (commande FUT) — lecture ponctuelle de Hyperliquid par actif, isolée
 *    du marché du graphe et du flux multi-places.
 *  • « Live » — totaux/stats sur FENÊTRE GLISSANTE (5m/1h/24h), barre de dominance,
 *    histogramme par temps ou prix (shorts ↑ / longs ↓), et le feed des ~60 dernières liq du
 *    buffer avec hiérarchie de magnitude (barre de montant linéaire, ≥ $1M en gras) ; les
 *    cascades (liq consécutives de même côté espacées de < 2 s) y sont GROUPÉES en une
 *    ligne « ×N » cliquable qui déplie/replie le détail (cf. grouperCascades) ; un clic
 *    sur une ligne simple ou de détail navigue le graphe vers la liquidation (heatmap
 *    allumée au besoin, recentrage + flash de la bande de prix — cf. voirSurGraphe) ;
 *  • « Historique » — lecture PONCTUELLE de l'historique persistant du daemon axiomd
 *    (SQLite, 30 j par défaut) sur 1h/24h/7j/30j : totaux, dominance, histogramme
 *    48 buckets, top 10 des plus grosses liq. Replis honnêtes (daemon absent vs fenêtre
 *    vide) et cache module-level 60 s par (symbole, fenêtre) — pas de refetch en boucle.
 *
 * Les événements `approx` (seed Coinalyze) sont EXCLUS de la fenêtre : prix approximés
 * par bougie, pas des liquidations individuelles — ils restent réservés à la heatmap.
 * Les phases de chargement, la révision du store limitée à une mise à jour toutes les 500 ms
 * et une horloge lente pilotent React. Les événements sont lus à la volée dans le store vanilla.
 * Rendu par FloatingWindow (cadre fourni par App.tsx).
 */
import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { useClotures } from "./useClotures";
import { marketStore } from "../store/market";
import { liquidationsUiStore, type OngletLiq } from "../store/futuresHlUi";
import { okxCouvre } from "../data/liquidations";
import {
  liqEventsStore,
  liqMarksStore,
  retenirFluxLiq,
  type LiqEvent,
  type LiqHeatMode,
  type Granularite,
} from "../chart/liquidationMarkers";
import { liqEstStore, LEVIERS } from "../chart/liquidationEstimates";
import { flasherNiveau } from "../chart/liquidationHeat";
import { hlHeatStore, assurerHeat, definirCollecte } from "../data/hyperliquidHeat";
import { basePerp } from "../data/symbol";
import { orderflowStore } from "../store/orderflow";
import { getActiveChart } from "../chart/drawing";
import { liquidationsGet, santeLiquidationsDaemon, type LiqDaemon } from "../data/daemon";
import { histLiqParHeure } from "../data/referentiels";
import { referentiel, type PointSerie } from "../lib/referentiel";
import { IS_VERCEL } from "../lib/deployment";
import {
  Vide,
  NoteSource,
  Chargement,
  Onglets,
  RefBadge,
  SegmenteCompact,
  CLASSES_SEGMENT_CONTENEUR,
  classesSegmentItem,
  BoutonBascule,
  Unusable,
} from "./ui";
import {
  formatUsd,
  formatAge,
  formatHeure,
  formatHeureMinute,
  formatDateHeure,
} from "../lib/format";
import {
  bucketsTemporels,
  couvreFenetre,
  daemonVersEvenements,
  filtrerFenetre,
  grouperCascades,
  libelleCollecteHeat,
  libelleSourceHl,
  statsLiquidations,
  topLiquidations,
  type StatsLiquidations,
  type GroupeCascade,
} from "./liquidationsWindow.util";
import { LiquidationsLecture, prixLiq } from "./LiquidationsLecture";
import "./LiquidationsWindow.css";
import { DensiteLiquidations } from "./DensiteLiquidations";
import { raisonLiqSansPerp } from "./sansPerp.util";

/** Nombre max de liquidations affichées dans le feed (dernières du buffer). */
const MAX_FEED = 60;
/** Throttle du rafraîchissement React sur publication du store (~2 rendus/s max). */
const THROTTLE_MS = 500;
/** Horloge lente : fait glisser la fenêtre temporelle même quand le flux est silencieux. */
const HORLOGE_MS = 30_000;
/** Nombre de buckets du mini-histogramme temporel. */
const N_BUCKETS = 32;
/** Seuil de mise en gras d'une liquidation dans le feed. */
const SEUIL_GRAS_USD = 1_000_000;

/** Fenêtres glissantes proposées (segmented en en-tête). */
type FenetreId = "5m" | "1h" | "24h";
const FENETRES: ReadonlyArray<{ id: FenetreId; label: string; title: string }> = [
  { id: "5m", label: "5m", title: "Totaux et stats sur les 5m glissantes" },
  { id: "1h", label: "1h", title: "Totaux et stats sur les 1h glissantes" },
  { id: "24h", label: "24h", title: "Totaux et stats sur les 24h glissantes" },
];
const FENETRE_MS: Record<FenetreId, number> = {
  "5m": 5 * 60_000,
  "1h": 60 * 60_000,
  "24h": 24 * 60 * 60_000,
};

const VENUES: Record<string, string> = {
  bybit: "Bybit",
  okx: "OKX",
  binance: "Binance",
  hyperliquid: "Hyperliquid",
};

/**
 * Lien feed→chart : navigue le graphe vers une liquidation du feed — allume la heatmap si
 * elle est éteinte (setActif, relayé au contrôleur par ChartInstance), recentre le chart
 * FOCUS sur le timestamp de la liquidation (`scrollToTimestamp`, API klinecharts 9.8) puis
 * flashe la bande de prix correspondante 1,5 s (cf. chart/liquidationHeat.ts).
 */
function voirSurGraphe(ev: LiqEvent): void {
  const marks = liqMarksStore.getState();
  if (!marks.actif) marks.setActif(true);
  getActiveChart()?.scrollToTimestamp(ev.time);
  flasherNiveau(ev.price);
}

/**
 * Bascule « Sur le graphe » : active/désactive les marqueurs de liquidation sur le
 * chart (liqMarksStore, cf. chart/liquidationMarkers.ts). Rend la feature découvrable
 * depuis la fenêtre, sans passer par ⌘K LIQMARK.
 */
function ToggleChart() {
  const actif = useStore(liqMarksStore, (s) => s.actif);
  const basculer = useStore(liqMarksStore, (s) => s.basculer);
  // Footprint actif : la heatmap est atténuée ×0.5 (cf. chart/liquidationHeat.ts) — on le
  // signale d'une ligne pour expliquer la couleur plus pâle quand les deux couches coexistent.
  const footprintActif = useStore(orderflowStore, (s) => s.enabled);
  return (
    <>
      <BoutonBascule
        actif={actif}
        onClick={basculer}
        title="Afficher les liquidations sur le graphe (marqueurs)"
      >
        Sur le graphe
      </BoutonBascule>
      {actif && footprintActif && (
        <p className="text-xs text-text-dim">Carte atténuée avec le footprint actif.</p>
      )}
    </>
  );
}

/** Modes de coloration des cellules de la heatmap (segmented compact pour l'en-tête). */
const MODES_HEATMAP: ReadonlyArray<{ id: LiqHeatMode; label: string; title: string }> = [
  { id: "intensite", label: "Intensité", title: "Cellules colorées par intensité totale (rampe viridis, échelle log)" },
  { id: "dominance", label: "Par côté", title: "Cellules teintées par dominance long/short (longs = teinte baissière, shorts = haussière)" },
];

/**
 * Sélecteur segmenté du mode de coloration de la heatmap (intensité / dominance L-S).
 * Visible SEULEMENT quand « Sur le graphe » est actif (le mode ne s'applique qu'aux
 * cellules de la heatmap — cf. chart/liquidationHeat.ts, commande ⌘K LIQMODE).
 */
function SelecteurMode() {
  const actif = useStore(liqMarksStore, (s) => s.actif);
  const mode = useStore(liqMarksStore, (s) => s.mode);
  const setMode = useStore(liqMarksStore, (s) => s.setMode);
  if (!actif) return null;
  return (
    <SegmenteCompact
      options={MODES_HEATMAP}
      actif={mode}
      onChange={setMode}
      ariaLabel="Mode de coloration de la heatmap"
    />
  );
}

/**
 * Bascule « Bulles » : affiche/masque les bulles de clusters de liquidations sur le graphe
 * (rayon ∝ √notionnel, cf. `bullesDepuisGrille` dans chart/liquidationHeat.ts). Visible
 * SEULEMENT quand « Sur le graphe » est actif — comme SelecteurMode (commande ⌘K LIQBUL).
 */
function ToggleBulles() {
  const actif = useStore(liqMarksStore, (s) => s.actif);
  const bulles = useStore(liqMarksStore, (s) => s.bulles);
  const basculerBulles = useStore(liqMarksStore, (s) => s.basculerBulles);
  if (!actif) return null;
  return (
    <BoutonBascule
      actif={bulles}
      onClick={basculerBulles}
      title="Bulles de liquidations sur le graphe — clusters significatifs, rayon ∝ √notionnel"
    >
      Bulles
    </BoutonBascule>
  );
}

/**
 * Bascule « Niveaux estimés » : superpose des niveaux de liquidation ESTIMÉS (modèle de
 * levier appliqué à l'OI, liqEstStore, cf. chart/liquidationEstimates.ts). Couche INDÉPENDANTE
 * de la heatmap réelle. Étiquetée « EST. » à l'écran — approximation, PAS des liquidations
 * réelles (garde-fou BUILD-CONTRACT).
 */
function ToggleEstimes() {
  const actif = useStore(liqEstStore, (s) => s.actif);
  const basculer = useStore(liqEstStore, (s) => s.basculer);
  return (
    <BoutonBascule
      actif={actif}
      onClick={basculer}
      title="Niveaux de liquidation ESTIMÉS depuis l'OI (modèle de levier — approximation, étiquetée EST.)"
    >
      Niveaux estimés
    </BoutonBascule>
  );
}

/**
 * Ligne « Heatmap HL » de l'onglet Live : état de la collecte d'instantanés de niveaux
 * RÉELS Hyperliquid (daemon opt-in, instantané 5 min, rétention 14 j, couverture OI
 * MESURÉE — échantillon du leaderboard, jamais exhaustif) + bascule « Collecte daemon »
 * (drapeau KV `hl/heat`, cf. data/hyperliquidHeat.ts). Lit `hlHeatStore` — module
 * PARESSEUX comme cette fenêtre : rien n'est tiré dans le chunk d'entrée.
 */
function CollecteHeatmapHl({ now }: { now: number }) {
  const collecte = useStore(hlHeatStore, (s) => s.collecte);
  const nbInstantanes = useStore(hlHeatStore, (s) => s.instantanes.length);
  const couverture = useStore(
    hlHeatStore,
    (s) => s.instantanes[s.instantanes.length - 1]?.couverture ?? null,
  );

  // Demande non bloquante de la plage 14 j du coin courant — idempotente : le
  // contrôleur du chart (LIQHL) appelle la même fonction sur le même store.
  useEffect(() => {
    if (IS_VERCEL) return;
    const demander = (): void => {
      const coin = basePerp(marketStore.getState().symbol, marketStore.getState().exchange);
      if (coin !== null) {
        assurerHeat({ coin, pasMs: 5 * 60_000, depuisMs: Date.now() - 14 * 24 * 3_600_000 });
      }
    };
    demander();
    const timer = setInterval(demander, 60_000);
    return () => clearInterval(timer);
  }, []);

  if (IS_VERCEL) {
    return (
      <Unusable raison="La collecte d'instantanés HL dépend du daemon local axiomd, indisponible sur Vercel." />
    );
  }
  const actif = collecte?.actif ?? false;
  return (
    <div className="liq-actions text-text-dim">
      <span>{libelleCollecteHeat(collecte, nbInstantanes, couverture, now)}</span>
      <BoutonBascule
        actif={actif}
        onClick={() => void definirCollecte(!actif)}
        title="Collecte daemon des instantanés de niveaux HL (drapeau KV hl/heat — instantané toutes les 5 min, rétention 14 j)"
      >
        Collecte daemon
      </BoutonBascule>
    </div>
  );
}

/** Granularités proposées : facteur multiplicatif de la taille de bucket de prix. */
const GRANULARITES: ReadonlyArray<{ id: Granularite; label: string; title: string }> = [
  { id: 0.5, label: "½×", title: "Granularité des buckets de prix — ½×" },
  { id: 1, label: "1×", title: "Granularité des buckets de prix — 1×" },
  { id: 2, label: "2×", title: "Granularité des buckets de prix — 2×" },
];

/**
 * Ligne « Réglages » compacte de la couche liquidations, visible dès que « Sur le graphe »
 * OU « Niveaux estimés » est actif :
 *  • cases cochables des LEVIERS du modèle de niveaux estimés (liqEstStore) — la DERNIÈRE
 *    cochée est verrouillée (le store refuse de tout décocher) ;
 *  • segmented de granularité des buckets de prix (½× / 1× / 2×, liqMarksStore) — applique un
 *    facteur à la taille de bucket de la heatmap RÉELLE ET des niveaux estimés.
 * Stores vanilla lus directement : aucun re-render implicite hors ces sélecteurs.
 */
function ReglagesLiq() {
  const heatActif = useStore(liqMarksStore, (s) => s.actif);
  const estActif = useStore(liqEstStore, (s) => s.actif);
  const leviers = useStore(liqEstStore, (s) => s.leviers);
  const basculerLevier = useStore(liqEstStore, (s) => s.basculerLevier);
  const granularite = useStore(liqMarksStore, (s) => s.granularite);
  const setGranularite = useStore(liqMarksStore, (s) => s.setGranularite);
  if (!heatActif && !estActif) return null;

  return (
    <div className="liq-actions">
      {/* Leviers du modèle estimé : cases cochables, dernier coché non-décochable. */}
      {estActif && (
        <>
          <span>Levier</span>
          <div role="group" aria-label="Leviers du modèle de niveaux estimés" className={CLASSES_SEGMENT_CONTENEUR}>
            {LEVIERS.map((L) => {
              const coche = leviers.includes(L);
              const verrou = coche && leviers.length === 1; // dernier coché : non-décochable
              return (
                <button
                  key={L}
                  type="button"
                  onClick={() => basculerLevier(L)}
                  aria-pressed={coche}
                  disabled={verrou}
                  title={
                    verrou
                      ? `Levier ×${L} — au moins un levier doit rester coché`
                      : `${coche ? "Retirer" : "Inclure"} le levier ×${L} du modèle de niveaux estimés`
                  }
                  className={`${classesSegmentItem(coche)} ${verrou ? "cursor-not-allowed" : ""}`}
                >
                  ×{L}
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* Granularité des buckets de prix (facteur de tailleBucket). */}
      <span>Pas de prix</span>
      <SegmenteCompact
        options={GRANULARITES}
        actif={granularite}
        onChange={setGranularite}
        ariaLabel="Granularité des buckets de prix"
      />
    </div>
  );
}

/** Sélecteur segmenté de fenêtre glissante (pattern Onglets, compact pour l'en-tête). */
function SelecteurFenetre({
  fenetre,
  onChange,
}: {
  fenetre: FenetreId;
  onChange: (f: FenetreId) => void;
}) {
  return (
    <SegmenteCompact
      options={FENETRES}
      actif={fenetre}
      onChange={onChange}
      ariaLabel="Fenêtre temporelle des totaux"
    />
  );
}

function EnteteLignes() {
  return (
    <div className="liq-ligne liq-entete">
      <span>Heure locale</span>
      <span>Plateforme</span>
      <span>Position</span>
      <span>Montant</span>
      <span>Prix publié ($)</span>
    </div>
  );
}

/** La largeur colorée suit le montant de façon linéaire, sur sa propre colonne. */
function Montant({ usd, maxUsd, side }: { usd: number; maxUsd: number; side: LiqEvent["side"] }) {
  return (
    <span className={usd >= SEUIL_GRAS_USD ? "font-bold" : "font-medium"}>
      {formatUsd(usd)}
      <span className="liq-jauge" aria-hidden>
        <span className={side === "long" ? "bg-down" : "bg-up"}
          style={{ width: (maxUsd > 0 ? 100 * Math.min(1, usd / maxUsd) : 0) + "%" }} />
      </span>
    </span>
  );
}

function Plateforme({ venue }: { venue: string }) {
  return <span>{VENUES[venue] ?? venue}</span>;
}

/** Un relevé du fil ouvre le graphique. Le classement de l’historique reste en consultation. */
function LigneFeed({ ev, maxUsd, historique = false }: { ev: LiqEvent; maxUsd: number; historique?: boolean }) {
  const ligne = (
    <>
      <span title={formatDateHeure(ev.time)}>{historique ? formatDateHeure(ev.time) : formatHeure(ev.time)}</span>
      <span><Plateforme venue={ev.venue} /></span>
      <span className={ev.side === "long" ? "text-down" : "text-up"}>{ev.side === "long" ? "Long" : "Short"}</span>
      <Montant usd={ev.usd} maxUsd={maxUsd} side={ev.side} />
      <span>{prixLiq(ev.price)}</span>
    </>
  );
  return historique ? <div className="liq-ligne">{ligne}</div> : (
    <button type="button" onClick={() => voirSurGraphe(ev)} title="Voir sur le graphe" className="liq-ligne">{ligne}</button>
  );
}

function LigneGroupe({ g, maxUsd, ouvert, onToggle }: {
  g: GroupeCascade;
  maxUsd: number;
  ouvert: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <button type="button" onClick={onToggle} aria-expanded={ouvert} className="liq-ligne liq-groupe"
        title={`Cascade ${g.side} ×${g.events.length} — cliquer pour ${ouvert ? "replier" : "déplier"} le détail`}>
        <span><span aria-hidden>{ouvert ? "▾" : "▸"} </span>{formatHeureMinute(g.fin)}</span>
        <span>{g.venues.map(venue => <Plateforme key={venue} venue={venue} />)}</span>
        <span className={g.side === "long" ? "text-down" : "text-up"}>
          {g.side === "long" ? "Long" : "Short"} ×{g.events.length}
        </span>
        <Montant usd={g.sommeUsd} maxUsd={maxUsd} side={g.side} />
        <span>{prixLiq(g.prixMin)}{g.prixMax !== g.prixMin && <> – <wbr />{prixLiq(g.prixMax)}</>}</span>
      </button>
      {ouvert && (
        <div className="border-l-2 border-accent pl-1">
          {g.events.map((ev) => (
            <LigneFeed key={`${ev.time}-${ev.venue}-${ev.price}-${ev.qty}`} ev={ev} maxUsd={maxUsd} />
          ))}
        </div>
      )}
    </>
  );
}

/** Les totaux ne couvrent que les messages effectivement reçus. */
function Sources({ stats, children }: { stats: StatsLiquidations; children: ReactNode }) {
  const venues = Object.entries(stats.parVenue).sort((a, b) => b[1].usd - a[1].usd);
  return (
    <details className="liq-details">
      <summary>Sources partielles{venues.length > 0 && ` · ${venues.length} plateforme${venues.length > 1 ? "s" : ""}`}</summary>
      <div>
        {venues.map(([venue, valeur]) => (
          <div className="liq-source" key={venue}>
            <Plateforme venue={venue} /><b>{formatUsd(valeur.usd)}</b><span>× {valeur.nb}</span>
          </div>
        ))}
        {children}
        <p>Bybit et OKX publient le prix de faillite. Le flux OKX est partiel. Une interruption de collecte peut expliquer l’absence de relevés.</p>
      </div>
    </details>
  );
}

/** Onglet « Live » : TOUT le contenu temps réel de la fenêtre (source : liqEventsStore). */
function ContenuLive() {
  const symbol = useStore(marketStore, (s) => s.symbol);
  const exchange = useStore(marketStore, (s) => s.exchange);
  // Série sans marché perp (STABLE.D, SPY…) : le flux n'est pas ouvert, rien n'arrivera.
  const raisonSansPerp = raisonLiqSansPerp(exchange, symbol);
  const clotures = useClotures(exchange, symbol);
  const [fenetre, setFenetre] = useState<FenetreId>("1h");
  // Afficher le premier lot puis le bilan complet sans attendre la prochaine
  // révision throttlée. La phase est stable pendant les mises à jour du flux.
  const phase = useStore(liqEventsStore, s => !s.chargement ? "termine" : s.events.length ? "partiel" : "initial");
  const historiqueIncomplet = useStore(liqEventsStore, s => s.historiqueIncomplet) && raisonSansPerp === null;
  const chargement = phase !== "termine" && raisonSansPerp === null;
  const raisonArchive = "Impossible de charger toute l’archive antérieure à la dernière heure. Les totaux couvrent uniquement les relevés disponibles.";
  const [rev, setRev] = useState(() => liqEventsStore.getState().rev);
  // Horloge lente : force un recalcul périodique pour faire glisser la fenêtre.
  const [horloge, setHorloge] = useState(0);
  // Groupes cascade dépliés dans le feed (clé stable `debut-side`).
  const [deplies, setDeplies] = useState<Set<string>>(() => new Set());

  // Rafraîchissement throttlé sur publication du store (trailing edge ~500 ms).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsub = liqEventsStore.subscribe(() => {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        setRev(liqEventsStore.getState().rev);
      }, THROTTLE_MS);
    });
    return () => {
      unsub();
      if (timer !== null) clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setHorloge((n) => n + 1), HORLOGE_MS);
    return () => clearInterval(timer);
  }, []);

  const { stats, buckets, feed, feedMaxUsd, derniereMajTs, nowMs, filtres, couverte } = useMemo(() => {
    const nowMs = Date.now();
    const depuisMs = nowMs - FENETRE_MS[fenetre];
    // Événements RÉELS uniquement : le seed Coinalyze (approx) est réservé à la heatmap.
    const reels = liqEventsStore.getState().events.filter((ev) => ev.approx !== true && ev.time <= nowMs);
    const filtres = filtrerFenetre(reels, depuisMs);
    const couverte = couvreFenetre(reels, FENETRE_MS[fenetre], nowMs);
    const stats = statsLiquidations(filtres);
    const buckets = bucketsTemporels(filtres, depuisMs, nowMs, N_BUCKETS);
    // Feed : les MAX_FEED dernières liq du buffer (indépendant de la fenêtre choisie),
    // cascades groupées (liq consécutives de même côté espacées de < 2 s → ligne ×N).
    const feed = grouperCascades(reels.slice(-MAX_FEED).reverse());
    // Barre de magnitude à l'échelle des ITEMS : la somme d'un groupe compte comme un tout.
    let feedMaxUsd = 0;
    for (const item of feed) {
      const usd = item.type === "groupe" ? item.sommeUsd : item.ev.usd;
      if (usd > feedMaxUsd) feedMaxUsd = usd;
    }
    // Horodatage du dernier événement réel du buffer (`reels` est chronologique croissant) —
    // aucun nouvel abonnement : dérivé du même tableau que les stats.
    const derniereMajTs = reels[reels.length - 1]?.time ?? null;
    return { stats, buckets, feed, feedMaxUsd, derniereMajTs, nowMs, filtres, couverte };
  }, [rev, horloge, fenetre, symbol, phase]);

  // Dernière sonde /health en mémoire. Ne pas annoncer de collecteur local sur Vercel.
  const sante = IS_VERCEL || raisonSansPerp !== null ? null : santeLiquidationsDaemon();
  const libelleHl = libelleSourceHl(sante, nowMs);

  // Baseline : USD liquidé/heure sur 30 j (daemon). Null si daemon absent → pas de badge.
  const [serieHeure, setSerieHeure] = useState<PointSerie[] | null>(null);
  useEffect(() => {
    let vivant = true;
    setSerieHeure(null);
    void histLiqParHeure(symbol).then((s) => {
      if (vivant) setSerieHeure(s);
    });
    return () => {
      vivant = false;
    };
  }, [symbol]);

  const baseline = useMemo(() => {
    if (serieHeure === null || chargement || historiqueIncomplet) return null;
    const nowMs = Date.now();
    const reels = liqEventsStore.getState().events.filter((ev) => ev.approx !== true && ev.time <= nowMs);
    // Tant que le flux ne couvre pas une heure pleine, `total1h` sous-estime (fenêtre
    // partielle) et lirait « calme » à tort → pas de baseline.
    if (!couvreFenetre(reels, 3_600_000, nowMs)) return null;
    const total1h = statsLiquidations(filtrerFenetre(reels, nowMs - 3_600_000)).total;
    return { total1h, ref: referentiel(serieHeure, total1h, nowMs) };
  }, [serieHeure, rev, horloge, symbol, chargement, historiqueIncomplet]);

  /** Déplie/replie un groupe cascade du feed (clé `debut-side`). */
  const basculerGroupe = (cle: string): void => {
    setDeplies((prev) => {
      const suivant = new Set(prev);
      if (!suivant.delete(cle)) suivant.add(cle);
      return suivant;
    });
  };

  return (
    <div className="liq-contenu">
      <div className="liq-flex liq-marche">
        <strong>{symbol}</strong>
        <SelecteurFenetre fenetre={fenetre} onChange={setFenetre} />
        {historiqueIncomplet
          ? <span role="status" className="text-xs text-warn" title={raisonArchive}>Historique partiel<small className="sr-only">. {raisonArchive}</small></span>
          : chargement
          ? <span role="status" className="text-text-dim" title="Les montants sont provisoires pendant le chargement.">Historique en cours…</span>
          : derniereMajTs !== null && <span className="text-text-dim"><span>Dernière liquidation </span>{formatAge(derniereMajTs, nowMs)}</span>}
      </div>

      {clotures.fiche}
      {raisonSansPerp !== null ? (
        <Unusable raison={raisonSansPerp} />
      ) : stats.nb === 0 && historiqueIncomplet ? (
        <Vide>Aucun relevé disponible sur cette période. La lecture de l’archive a échoué.</Vide>
      ) : stats.nb === 0 && chargement ? (
        <Vide>Chargement des liquidations…</Vide>
      ) : stats.nb === 0 ? (
        <Vide>{feed.length === 0
          ? "En attente de liquidations…"
          : "Aucune liquidation observée sur la période choisie."}</Vide>
      ) : (
        <>
          {!chargement && !historiqueIncomplet && !couverte && <p className="text-warn">Période partielle · premier relevé après le début de la fenêtre.</p>}
          <LiquidationsLecture key={symbol + fenetre} stats={stats} events={filtres} buckets={buckets} fin={nowMs} />
        </>
      )}

      <div className="liq-options">
        <ToggleChart />
        {clotures.disponible && (
          <BoutonBascule actif={clotures.ouvert} aria-label="Clôtures hors liquidation"
            title="Shorts et longs clôturés hors liquidation sur Hyperliquid"
            onClick={e => clotures.basculer(e.currentTarget)}>Clôtures</BoutonBascule>
        )}
        <details className="liq-details">
          <summary>Réglages du graphique</summary>
          <div>
            <div className="liq-actions">
              {raisonSansPerp === null && <DensiteLiquidations />}
              <SelecteurMode />
              <ToggleBulles />
              <ToggleEstimes />
            </div>
            <ReglagesLiq />
            <p>« Pics » retient au plus une tranche de prix par bougie parmi les plus gros montants visibles. « Détail » affiche toutes les cases. Les totaux et le profil par prix restent identiques.</p>
            <p>« Niveaux estimés » simule des seuils selon le levier et l’intérêt ouvert. La collecte Hyperliquid suit séparément les seuils publiés pour un échantillon de positions.</p>
            <CollecteHeatmapHl now={nowMs} />
          </div>
        </details>
        <Sources stats={stats}>
          {baseline && (
            <div className="liq-actions">
              <span>Dernière heure · {formatUsd(baseline.total1h)}</span>
              <RefBadge referentiel={baseline.ref} sens="hausse-chaud" />
            </div>
          )}
          {raisonSansPerp === null && <p>En direct · {okxCouvre(symbol) ? "Bybit et OKX" : "Bybit"}.</p>}
          {IS_VERCEL && <p>Sur Vercel, les collecteurs locaux et leur historique sont indisponibles.</p>}
          {libelleHl && <p>{libelleHl}</p>}
          {sante?.venues.binance?.actif && <p>Binance USD-M · collecte locale partielle sur les paires configurées, au plus un relevé par seconde et par paire. Actualisation toutes les 30 s.</p>}
        </Sources>
      </div>

      {feed.length > 0 && (
        <>
          <div className="liq-flex liq-titre">
            <h3>Dernières liquidations</h3>
            <span>Jusqu’à {MAX_FEED} événements · toutes périodes</span>
          </div>
          <div className="liq-table">
            <EnteteLignes />
            {feed.map(item => {
              if (item.type === "seul") {
                const { ev } = item;
                return <LigneFeed key={`${ev.time}-${ev.venue}-${ev.price}-${ev.qty}`} ev={ev} maxUsd={feedMaxUsd} />;
              }
              const cle = `${item.debut}-${item.side}`;
              return (
                <LigneGroupe key={cle} g={item} maxUsd={feedMaxUsd}
                  ouvert={deplies.has(cle)} onToggle={() => basculerGroupe(cle)} />
              );
            })}
          </div>
          <NoteSource>
            Une ligne ×N regroupe les liquidations du même côté espacées de moins de deux secondes. Ouvrir le groupe révèle chaque liquidation. Sélectionner une liquidation la situe sur le graphique.
          </NoteSource>
        </>
      )}
    </div>
  );
}

// ─────────────────────────── Onglet « Historique » (daemon 30 j) ───────────────────────────

/** Fenêtres proposées par l'onglet Historique (borne basse de la lecture daemon). */
type FenetreHistoId = "1h" | "24h" | "7j" | "30j";
const FENETRES_HISTO: ReadonlyArray<{ id: FenetreHistoId; label: string; title: string }> = [
  { id: "1h", label: "1h", title: "Historique daemon sur les 1h écoulés" },
  { id: "24h", label: "24h", title: "Historique daemon sur les 24h écoulés" },
  { id: "7j", label: "7j", title: "Historique daemon sur les 7j écoulés" },
  { id: "30j", label: "30j", title: "Historique daemon sur les 30j écoulés" },
];
const FENETRE_HISTO_MS: Record<FenetreHistoId, number> = {
  "1h": 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7j": 7 * 24 * 60 * 60_000,
  "30j": 30 * 24 * 60 * 60_000,
};

/** Nombre de buckets de l'histogramme temporel de l'onglet Historique. */
const N_BUCKETS_HISTO = 48;
/** Taille du top des plus grosses liquidations affiché. */
const N_TOP = 10;
/** Borne haute de lecture daemon (généreuse : couvre les fenêtres les plus chargées). */
const LIMITE_HISTO = 100_000;
/** TTL du cache des lectures (pas de refetch en va-et-vient entre onglets). */
const CACHE_HISTO_MS = 60_000;

/** Une lecture d'historique mise en cache (`rows` null = daemon absent/sans capability). */
interface EntreeCacheHisto {
  t: number;
  depuis: number;
  rows: LiqDaemon[] | null;
}

/** Cache module-level par « symbole|fenêtre » : survit aux montages/démontages d'onglet. */
const cacheHisto = new Map<string, EntreeCacheHisto>();

/** Lit l'historique daemon de la fenêtre (via le cache 60 s). */
async function chargerHistorique(symbol: string, fenetre: FenetreHistoId): Promise<EntreeCacheHisto> {
  const cle = `${symbol}|${fenetre}`;
  const connue = cacheHisto.get(cle);
  if (connue !== undefined && Date.now() - connue.t < CACHE_HISTO_MS) return connue;
  const jusqua = Date.now();
  const depuis = jusqua - FENETRE_HISTO_MS[fenetre];
  const rows = await liquidationsGet(symbol, { depuis, jusqua, limite: LIMITE_HISTO });
  const entree: EntreeCacheHisto = { t: Date.now(), depuis, rows };
  cacheHisto.set(cle, entree);
  return entree;
}

/** État de l'onglet Historique : lecture en cours, daemon absent, ou données prêtes. */
type EtatHisto =
  | { statut: "chargement" }
  | { statut: "absent" }
  | { statut: "pret"; events: LiqEvent[]; depuis: number; jusqua: number };

/** Sélecteur segmenté de fenêtre de l'onglet Historique (même style que SelecteurFenetre). */
function SelecteurFenetreHisto({
  fenetre,
  onChange,
}: {
  fenetre: FenetreHistoId;
  onChange: (f: FenetreHistoId) => void;
}) {
  return (
    <SegmenteCompact
      options={FENETRES_HISTO}
      actif={fenetre}
      onChange={onChange}
      ariaLabel="Fenêtre de l'historique"
    />
  );
}

/**
 * Onglet « Historique » : lecture ponctuelle du fil persistant du daemon (SQLite 30 j)
 * sur la fenêtre choisie, puis agrégats FROIDS (totaux, dominance, histogramme, top 10)
 * via les mêmes pures que l'onglet Live. Replis honnêtes : daemon absent (null) vs
 * fenêtre vide ([]) — le daemon n'enregistre que depuis son démarrage.
 */
function ContenuHistorique({
  fenetre,
  onChangeFenetre,
}: {
  fenetre: FenetreHistoId;
  onChangeFenetre: (f: FenetreHistoId) => void;
}) {
  const symbol = useStore(marketStore, (s) => s.symbol);
  const [etat, setEtat] = useState<EtatHisto>(
    IS_VERCEL ? { statut: "absent" } : { statut: "chargement" },
  );

  // Lecture à l'activation de l'onglet et à chaque changement fenêtre/symbole (cache 60 s ;
  // garde anti-course : si les deps changent pendant l'attente, le résultat est jeté).
  useEffect(() => {
    if (IS_VERCEL) {
      setEtat({ statut: "absent" });
      return;
    }
    let annule = false;
    setEtat({ statut: "chargement" });
    void chargerHistorique(symbol, fenetre).then(({ rows, depuis }) => {
      if (annule) return;
      if (rows === null) setEtat({ statut: "absent" });
      else
        setEtat({
          statut: "pret",
          events: daemonVersEvenements(rows),
          depuis,
          jusqua: depuis + FENETRE_HISTO_MS[fenetre],
        });
    });
    return () => {
      annule = true;
    };
  }, [symbol, fenetre]);

  // Agrégats de la fenêtre — données froides : recalcul uniquement sur nouvel état.
  const derives = useMemo(() => {
    if (etat.statut !== "pret") return null;
    return {
      stats: statsLiquidations(etat.events),
      buckets: bucketsTemporels(etat.events, etat.depuis, etat.jusqua, N_BUCKETS_HISTO),
      top: topLiquidations(etat.events, N_TOP),
    };
  }, [etat]);

  return (
    <div className="liq-contenu">
      <div className="liq-flex liq-marche">
        <strong>{symbol}</strong>
        <SelecteurFenetreHisto fenetre={fenetre} onChange={onChangeFenetre} />
        {etat.statut === "pret" && <span className="text-text-dim"><span>Historique local au </span>{formatDateHeure(etat.jusqua)}</span>}
      </div>

      {etat.statut === "chargement" && <Chargement libelle="Lecture de l’historique local…" />}
      {etat.statut === "absent" && (IS_VERCEL ? (
        <Unusable raison="L'historique persistant dépend du daemon local axiomd, indisponible sur Vercel." />
      ) : (
        <Vide>Historique indisponible. Le service local axiomd est requis.</Vide>
      ))}

      {derives !== null && etat.statut === "pret" && (derives.stats.nb === 0 ? (
        <Vide>Aucune liquidation enregistrée sur la fenêtre</Vide>
      ) : (
        <>
          {derives.stats.nb === LIMITE_HISTO && <p className="text-warn">Limite de lecture atteinte. Les totaux portent sur les {LIMITE_HISTO} relevés disponibles.</p>}
          <LiquidationsLecture key={symbol + fenetre} stats={derives.stats} events={etat.events} buckets={derives.buckets} fin={etat.jusqua} />
          <Sources stats={derives.stats}>
            <p>Le service local conserve les paires archivées et garde les autres sur 30 jours.</p>
          </Sources>
          <div className="liq-flex liq-titre">
            <h3>Plus grosses liquidations</h3>
            <span>{derives.top.length} sur {derives.stats.nb} · {fenetre}</span>
          </div>
          <div className="liq-table">
            <EnteteLignes />
            {derives.top.map(ev => (
              <LigneFeed historique key={`${ev.time}-${ev.venue}-${ev.price}-${ev.qty}`} ev={ev} maxUsd={derives.stats.maxUsd} />
            ))}
          </div>
        </>
      ))}
    </div>
  );
}

// ───────────────────── Fenêtre (onglets Live / Historique / Futures) ───────────────────────

const FuturesHl = lazy(() => import("./FuturesHl"));
const ONGLETS: ReadonlyArray<{ id: OngletLiq; label: string }> = [
  { id: "live", label: "Live" },
  { id: "historique", label: "Historique" },
  { id: "futures", label: "Futures" },
];

export function LiquidationsWindow() {
  const onglet = useStore(liquidationsUiStore, (s) => s.onglet);
  // Conserver la période historique entre deux changements d’onglet.
  const [fenetre, setFenetre] = useState<FenetreHistoId>("24h");

  // Le passage Live ↔ Historique ne coupe pas la collecte. FUT n’ouvre aucune socket.
  const futures = onglet === "futures";
  useEffect(() => {
    if (!futures) return retenirFluxLiq();
  }, [futures]);
  const onglets = <Onglets options={ONGLETS} actif={onglet}
    onChange={(onglet) => liquidationsUiStore.setState({ onglet })} />;
  if (futures) {
    return (
      <Suspense fallback={<>{onglets}<Chargement /></>}>
        <FuturesHl>{onglets}</FuturesHl>
      </Suspense>
    );
  }

  return (
    <div className="liq-fenetre flex min-h-0 flex-1 flex-col">
      {onglets}
      {onglet === "live" ? (
        <ContenuLive />
      ) : (
        <ContenuHistorique fenetre={fenetre} onChangeFenetre={setFenetre} />
      )}
    </div>
  );
}
