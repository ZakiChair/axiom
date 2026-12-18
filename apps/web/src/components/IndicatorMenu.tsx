/**
 * Menu « Indicateurs » — bouton de la toolbar ouvrant un panneau à DEUX ONGLETS.
 *
 * Onglet « Techniques » (catalogue du registre) :
 *  1. une section « Actifs » en tête (les INSTANCES affichées, chacune avec ses
 *     params ; boutons dupliquer / éditer / retirer, éditeur de params inline) ;
 *  2. le CATALOGUE des indicateurs du registre @axiom/indicators (compteur live),
 *     groupé par catégorie en sections repliables et filtrable par recherche.
 *     Ordre des catégories orienté crypto : Order Flow → Volume → Dérivés
 *     d'abord. Les stratégies ont leur propre menu (foyer exclusif).
 *
 * Onglet « Macro » (MacroIndicators) : les 3 mesures de liquidité (cap. crypto,
 * stablecoins, M2), chacune cochable pour tracer le pane macro du graphe. Elles
 * vivaient dans la sidebar droite ; l'onglet leur rend la place latérale. Ce ne sont
 * PAS des `IndicatorDef` — séries fetchées en async, dessinées par un contrôleur
 * dédié (chart/macro.ts) — d'où un onglet plutôt qu'une catégorie du registre.
 *
 * MULTI-INSTANCES : cliquer un indicateur du catalogue AJOUTE une nouvelle instance
 * aux params par défaut (EMA(20) puis EMA(50) coexistent). L'état vient du
 * `indicatorsStore` (vanilla) ; le Chart réagit à ses changements de façon
 * impérative (aucun re-render du canvas).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";
import { INDICATORS, getIndicator } from "@axiom/indicators";
import type { IndicatorCategory, IndicatorDef } from "@axiom/types";
import {
  indicatorsStore,
  formatInstanceLabel,
} from "../store/indicators";
import { ajouterIndicateurAvecRecent, indicatorPreferencesStore } from "../store/indicatorPreferences";
import { marketStore } from "../store/market";
import { orderflowStore } from "../store/orderflow";
import { OCN_PERIODS } from "../chart/openCloseNet.calc";
import { macroOverlayStore } from "../store/macro-overlays";
import { indicatorMenuUiStore } from "../store/indicator-menu-ui";
import { coinalyzeKeyStore } from "../store/coinalyze";
import { chartCapaciteStore, plafondPanesAtteint } from "../store/chartCapacite";
import { correspondAlias, normaliser } from "./indicateurAlias";
import { settingsUiStore } from "../store/settings-ui";
import { EnteteMenuMobile, PortailMobile, indexRoving } from "./ui";
import { TerminalIcon } from "./TerminalIcon";
import { useMobileLayout } from "../hooks/useMobileLayout";
import "./catalogues.css";
import { MacroIndicators } from "./MacroIndicators";
import { JeuxIndicateurs } from "./JeuxIndicateurs";
import { raisonUnusableIndicateur } from "../lib/indicatorUsability";
import { filtrerCatalogueIndicateurs } from "../lib/indicatorMenuFilters";
import { InstanceParamsEditor } from "./InstanceParamsEditor";
import { LectureIndicateur } from "./LectureIndicateur";

/** Catalogue du menu Indicateurs : TOUT sauf les stratégies (foyer exclusif — menu Stratégies). */
export const INDICATEURS_ANALYSE = INDICATORS.filter((d) => d.category !== "strategy");

/** Libellés FR des catégories + ordre d'affichage. */
const CATEGORY_LABELS: Partial<Record<IndicatorCategory, string>> = {
  orderflow: "Order Flow",
  volume: "Volume",
  derivatives: "Dérivés",
  trend: "Tendance",
  momentum: "Momentum",
  volatility: "Volatilité",
  statistical: "Statistiques",
  support_resistance: "Support / Résistance",
  billwilliams: "Bill Williams",
};

/**
 * Ordre DA crypto-first : l'edge (orderflow / volume / dérivés) en tête, avant
 * le catalogue technique classique — cohérent avec le positionnement AXIOM.
 * `strategy` est absent : filtré en amont par `INDICATEURS_ANALYSE`.
 * EXHAUSTIVITÉ verrouillée par test : une catégorie présente dans le catalogue
 * mais absente d'ici rendrait ses defs INVISIBLES en silence (groupByCategory
 * n'itère que cet ordre) — cf. IndicatorMenu.sousGroupes.test.ts.
 */
export const CATEGORY_ORDER: IndicatorCategory[] = [
  "orderflow",
  "volume",
  "derivatives",
  "trend",
  "momentum",
  "volatility",
  "statistical",
  "support_resistance",
  "billwilliams",
];

/**
 * Sous-groupes d'AFFICHAGE de la catégorie Dérivés (classement produit, pas un
 * type) : la catégorie mélange trois natures que le menu sépare — dérivés perp
 * (funding/OI/basis), métriques on-chain BTC et positionnement (ratios L/S).
 * Table exhaustive : un def `derivatives` absent d'ici fait échouer le test
 * jumeau (IndicatorMenu.sousGroupes.test.ts) — classer avant de câbler.
 */
export const SOUS_GROUPES_DERIVES: Record<string, "perp" | "onchain" | "positionnement"> = {
  openInterest: "perp",
  fundingRate: "perp",
  fundingZScore: "perp",
  fundingApr: "perp",
  fundingNotional: "perp",
  oiChange: "perp",
  basisPct: "perp",
  quarterlyBasis: "perp",
  nvt: "onchain",
  mvrv: "onchain",
  mvrvZScore: "onchain",
  nupl: "onchain",
  puell: "onchain",
  sopr: "onchain",
  asopr: "onchain",
  sthSopr: "onchain",
  lthSopr: "onchain",
  reserveRisk: "onchain",
  rhodlRatio: "onchain",
  cvdd: "onchain",
  balancedPrice: "onchain",
  realizedPrice: "onchain",
  ssr: "onchain",
  stablecoinSupply: "onchain",
  stablecoinPrint: "onchain",
  lsAccountRatio: "positionnement",
  lsTopTraderRatio: "positionnement",
  takerBuySellRatio: "positionnement",
  netPositioningIndex: "positionnement",
  netPositioningTopTrader: "positionnement",
  smartRetailSpread: "positionnement",
  squeezePressureIndex: "perp",
  // — Lot 2 : flux liquidations, hashrate, métriques de cycle BG, HL —
  liqParBougie: "perp",
  liquidationsOi: "perp",
  fundingDispersion: "perp",
  hashRibbons: "onchain",
  mvrvCohortes: "onchain",
  nrpl: "onchain",
  vddMultiple: "onchain",
  aviv: "onchain",
  offreEnProfit: "onchain",
  hlFunding: "perp",
  fundingSpreadHl: "perp",
  hlWhalesNet: "positionnement",
};

const LIBELLES_SOUS_GROUPES_DERIVES: Record<"perp" | "onchain" | "positionnement", string> = {
  perp: "Dérivés perp",
  onchain: "On-chain",
  positionnement: "Positionnement",
};

/**
 * Découpe une section du catalogue en sous-groupes d'affichage : seule la
 * catégorie Dérivés en a ; les autres rendent un unique groupe sans sous-titre.
 * PURE (testée) — un def derivatives non classé retombe dans « Dérivés perp ».
 */
export function groupesAffichage(
  cat: IndicatorCategory | "recent" | "exact",
  defs: IndicatorDef[],
): Array<[string | null, IndicatorDef[]]> {
  if (cat !== "derivatives") return [[null, defs]];
  const ordre = ["perp", "onchain", "positionnement"] as const;
  const groupes: Array<[string | null, IndicatorDef[]]> = [];
  for (const g of ordre) {
    const liste = defs.filter((d) => (SOUS_GROUPES_DERIVES[d.id] ?? "perp") === g);
    if (liste.length > 0) groupes.push([LIBELLES_SOUS_GROUPES_DERIVES[g], liste]);
  }
  return groupes;
}

/** Regroupe les définitions par catégorie, dans l'ordre déclaré ci-dessus. */
function groupByCategory(defs: IndicatorDef[]): Array<[IndicatorCategory, IndicatorDef[]]> {
  const map = new Map<IndicatorCategory, IndicatorDef[]>();
  for (const def of defs) {
    const list = map.get(def.category) ?? [];
    list.push(def);
    map.set(def.category, list);
  }
  const ordered: Array<[IndicatorCategory, IndicatorDef[]]> = [];
  for (const cat of CATEGORY_ORDER) {
    const list = map.get(cat);
    if (list && list.length > 0) ordered.push([cat, list]);
  }
  return ordered;
}

export function IndicatorMenu() {
  const mobile = useMobileLayout();
  // Ouverture + onglet dans un store : la commande Launchpad « MACRO » ouvre le menu
  // directement sur l'onglet Macro (cf. store/indicator-menu-ui.ts).
  const open = useStore(indicatorMenuUiStore, (s) => s.open);
  const onglet = useStore(indicatorMenuUiStore, (s) => s.onglet);
  const basculerMenu = useStore(indicatorMenuUiStore, (s) => s.basculer);
  const fermerMenu = useStore(indicatorMenuUiStore, (s) => s.fermer);
  const setOnglet = useStore(indicatorMenuUiStore, (s) => s.setOnglet);
  const instanceCible = useStore(indicatorMenuUiStore, (s) => s.instanceCible);
  const cibleConsommee = useStore(indicatorMenuUiStore, (s) => s.cibleConsommee);
  const [query, setQuery] = useState("");
  const [favorisSeulement, setFavorisSeulement] = useState(false);
  const [recentsSeulement, setRecentsSeulement] = useState(false);
  const [utilisablesSeulement, setUtilisablesSeulement] = useState(false);
  const favoris = useStore(indicatorPreferencesStore, (s) => s.favoris);
  const recents = useStore(indicatorPreferencesStore, (s) => s.recents);
  const erreurPreferences = useStore(indicatorPreferencesStore, (s) => s.erreurSauvegarde);
  const basculerFavori = useStore(indicatorPreferencesStore, (s) => s.basculerFavori);
  const reessayerPreferences = useStore(indicatorPreferencesStore, (s) => s.reessayerSauvegarde);
  // Sections repliées (set d'ids de catégorie). Par défaut : tout ouvert.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  // instanceId dont l'éditeur de params est déplié (un seul à la fois).
  const [editingId, setEditingId] = useState<string | null>(null);

  // Ouverture ciblée depuis le graphe (⚙ d'une légende, double-clic sur un pane) :
  // on déplie l'éditeur de CETTE instance, puis on accuse réception — l'intention ne
  // doit pas se rejouer à la prochaine ouverture du menu.
  useEffect(() => {
    if (instanceCible === null) return;
    setEditingId(instanceCible);
    cibleConsommee();
  }, [instanceCible, cibleConsommee]);

  const active = useStore(indicatorsStore, (s) => s.indicators);
  // Capacité en panes du graphe maître, publiée par le contrôleur d'indicateurs.
  const paneMaxCourant = useStore(chartCapaciteStore, (s) => s.paneMax);
  const panesActifs = useMemo(
    () => active.filter((i) => getIndicator(i.defId)?.pane !== "overlay").length,
    [active]
  );
  // Macros actives : elles comptent dans le badge du bouton au même titre que les
  // instances techniques (sinon, macros seules cochées, le badge afficherait le total
  // du catalogue — ce qui se lit comme « aucune active »).
  const macrosActives = useStore(macroOverlayStore, (s) => s.enabled);
  const openSettings = useStore(settingsUiStore, (s) => s.openSettings);
  const exchange = useStore(marketStore, (s) => s.exchange);
  const symbol = useStore(marketStore, (s) => s.symbol);
  const timeframe = useStore(marketStore, (s) => s.timeframe);
  const coinalyzeDisponible = useStore(coinalyzeKeyStore, (s) => s.hasKey);
  // OCN (overlay Open/Close Net) : épinglé en tête de la section Order Flow.
  // Pas un IndicatorDef (overlay canvas du contrôleur orderflow, cf. openCloseNet.ts).
  const ocnActif = useStore(orderflowStore, (s) => s.showOpenCloseNet);
  const setOcn = useStore(orderflowStore, (s) => s.setShowOpenCloseNet);
  const orderflowEnabled = useStore(orderflowStore, (s) => s.enabled);
  const setOrderflowEnabled = useStore(orderflowStore, (s) => s.setEnabled);
  const remove = useStore(indicatorsStore, (s) => s.remove);
  const duplicate = useStore(indicatorsStore, (s) => s.duplicate);
  const updateParams = useStore(indicatorsStore, (s) => s.updateParams);

  // Foyer exclusif : les instances de stratégies vivent dans le menu Stratégies.
  const activesAnalyse = useMemo(
    () => active.filter((i) => getIndicator(i.defId)?.category !== "strategy"),
    [active],
  );

  // Nombre d'instances actives par defId (badge du catalogue).
  const countByDef = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of active) m.set(i.defId, (m.get(i.defId) ?? 0) + 1);
    return m;
  }, [active]);

  const q = query.trim().toLowerCase();
  // Requête normalisée (sans accents ni tirets) pour les alias français : le catalogue
  // est en sigles anglais, « moyenne mobile » ne matchait rien dans une app 100 % FR.
  const qNorm = normaliser(query);
  const raisonIndisponibilite = (def: IndicatorDef): string | null => {
    const raison = raisonUnusableIndicateur(def, { exchange, symbol, timeframe });
    if (raison !== null) return raison;
    if (def.pane !== "overlay" && plafondPanesAtteint(panesActifs, paneMaxCourant)) {
      return `Limite de ${paneMaxCourant} panneau${paneMaxCourant > 1 ? "x" : ""} atteinte. Fermez un panneau ou agrandissez la fenêtre.`;
    }
    return null;
  };
  const filtered = useMemo(() => {
    return filtrerCatalogueIndicateurs(INDICATEURS_ANALYSE, {
      recherche: query, favorisSeulement, recentsSeulement, utilisablesSeulement, favoris, recents,
      correspondRecherche: (d, recherche) => {
        if (d.name.toLowerCase().includes(recherche) || d.id.toLowerCase().includes(recherche)) return true;
        if (qNorm && normaliser(d.name).includes(qNorm)) return true;
        const catLabel = (CATEGORY_LABELS[d.category] ?? d.category).toLowerCase();
        return catLabel.includes(recherche) || d.category.toLowerCase().includes(recherche) || correspondAlias(d.id, qNorm);
      },
      utilisable: (d) => raisonIndisponibilite(d) === null,
    });
  }, [query, qNorm, favorisSeulement, recentsSeulement, utilisablesSeulement, favoris, recents, exchange, symbol, timeframe, panesActifs, paneMaxCourant, coinalyzeDisponible]);

  // L'OCN est une pseudo-entrée épinglée HORS registre : quand la recherche le
  // matche sans matcher aucun def orderflow, on garde la section visible.
  const ocnMatch = (!q || "open/close net ocn oi positions flux".includes(q)) &&
    !favorisSeulement && !recentsSeulement &&
    (!utilisablesSeulement || (exchange === "binance" && OCN_PERIODS.has(timeframe)));
  const groups = useMemo(() => {
    // « RSI » correspond aussi à « Dispersion du funding ». Entrée doit d'abord
    // proposer le nom ou l'identifiant exact, sans le dupliquer dans sa famille.
    const exact = qNorm && filtered.find((d) => normaliser(d.id) === qNorm || normaliser(d.name) === qNorm);
    const autres = exact ? filtered.filter((d) => d !== exact) : filtered;
    const g: Array<[IndicatorCategory | "recent" | "exact", IndicatorDef[]]> = recentsSeulement
      ? (autres.length ? [["recent", autres]] : [])
      : groupByCategory(autres);
    if (q && ocnMatch && !g.some(([cat]) => cat === "orderflow")) {
      g.unshift(["orderflow", []]);
    }
    if (exact) g.unshift(["exact", [exact]]);
    return g;
  }, [filtered, ocnMatch, q, qNorm, recentsSeulement]);

  const toggleSection = (cat: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  // Navigation clavier du panneau : ↑/↓/Home/End en focus roving sur les
  // boutons d'ajout du catalogue ; Échap ferme le menu.
  const rechercheRef = useRef<HTMLInputElement | null>(null);
  const panneauRef = useRef<HTMLDivElement | null>(null);
  const editionRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    if (onglet === "macro") panneauRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
    else if (editingId) editionRef.current?.focus();
  }, [open, onglet, editingId]);

  function itemsAjout(): HTMLButtonElement[] {
    return Array.from(
      panneauRef.current?.querySelectorAll<HTMLButtonElement>("button[data-item-indicateur]:not(:disabled)") ?? [],
    );
  }

  function onKeyDownPanneau(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      fermerMenu();
      return;
    }
    // Respecter les flèches des champs numériques et des sélecteurs de paramètres.
    if (e.nativeEvent.isComposing || e.target instanceof HTMLSelectElement ||
        (e.target instanceof HTMLInputElement && e.target !== rechercheRef.current)) return;
    // Ne pas ajouter un autre indicateur par inadvertance si le résultat exact est désactivé.
    // Sans cela, même avec un unique résultat il fallait ↓ puis Entrée.
    if (e.key === "Enter" && document.activeElement === rechercheRef.current) {
      const premier = panneauRef.current?.querySelector<HTMLButtonElement>("[data-exact]") ?? itemsAjout()[0];
      if (premier) {
        e.preventDefault();
        premier.click();
        rechercheRef.current?.focus(); // on reste dans le champ pour enchaîner
      }
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    // Home/End réservés au champ de recherche : n'intercepter que hors input.
    if ((e.key === "Home" || e.key === "End") && document.activeElement === rechercheRef.current) return;
    const items = itemsAjout();
    if (items.length === 0) return;
    e.preventDefault();
    const courant = items.findIndex((b) => b === document.activeElement);
    const cible = items[indexRoving(items.length, courant, e.key)];
    cible?.focus();
  }

  // Total affiché en badge : instances techniques + mesures macro cochées.
  const totalActifs = activesAnalyse.length + macrosActives.length;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => basculerMenu()}
        aria-expanded={open}
        title={`${INDICATEURS_ANALYSE.length} indicateurs + 3 mesures macro · ${totalActifs} actif${
          totalActifs > 1 ? "s" : ""
        }`}
        className={`rounded px-2 py-1 text-xs tabular-nums ${
          open
            ? "bg-neutral-200 text-neutral-900"
            : "bg-neutral-800 text-neutral-300 hover:bg-neutral-700"
        }`}
      >
        Indicateurs
        <span className="ml-1 text-[10px] opacity-70">
          {totalActifs > 0 ? totalActifs : INDICATEURS_ANALYSE.length}
        </span>
      </button>

      {open && (
        <PortailMobile fermer={fermerMenu}>
        {/* Zone de fermeture au clic extérieur (même mécanisme que les menus de la Toolbar). */}
        <div className="fixed inset-0 z-40" onClick={() => fermerMenu()} />
        <div
          ref={panneauRef}
          onKeyDown={onKeyDownPanneau}
          className="axiom-menu-mobile axiom-indicateurs absolute top-full z-50 flex flex-col"
        >
          <EnteteMenuMobile titre="Indicateurs" fermer={fermerMenu} />
          {/* Onglets : catalogue technique | mesures macro. Les contenus sont montés
              CONDITIONNELLEMENT (pas masqués en CSS) — les items de l'onglet inactif ne
              sont donc pas dans le DOM et le focus roving ↑/↓ ne les traverse jamais. */}
          <div className="indicateurs-onglets" role="group" aria-label="Type d’indicateur">
            <button type="button" aria-pressed={onglet === "techniques"} onClick={() => setOnglet("techniques")}>
              <TerminalIcon name="indicators" size={16} /> Techniques
            </button>
            <button type="button" aria-pressed={onglet === "macro"} onClick={() => setOnglet("macro")}>
              <TerminalIcon name="flow" size={16} /> Macro{macrosActives.length > 0 && " " + macrosActives.length}
            </button>
            {!mobile && <button type="button" aria-label="Fermer Indicateurs" title="Fermer (Échap)"
              className="palette-fermer" onClick={fermerMenu}>×</button>}
          </div>

          {onglet === "macro" && (
            <MacroIndicators
              onOuvrirReglages={() => {
                // Le slide-over Réglages passerait devant un menu resté ouvert.
                fermerMenu();
                openSettings();
              }}
            />
          )}

          {onglet === "techniques" && (
          <div className="indicateurs-corps">
            <div className="indicateurs-actifs">
              {/* Section « Actifs » : les instances affichées, éditables par instance. */}
              {activesAnalyse.length > 0 && (
                <div className="indicateurs-instances">
                  <div className="catalogue-groupe">
                    Actifs <span>{activesAnalyse.length}</span>
                  </div>
                  {activesAnalyse.map((inst) => {
                    const def = getIndicator(inst.defId);
                    const label = def ? formatInstanceLabel(def, inst.params) : inst.defId;
                    const isEditing = editingId === inst.instanceId;
                    return (
                      <div key={inst.instanceId} className="rounded hover:bg-neutral-800/60">
                        <LectureIndicateur def={def} actif={label}>
                          <div className="indicateur-actif">
                            <span className="min-w-0 flex-1">
                              {label}
                              {def && <small>{def.pane === "overlay" ? "Sur le prix" : "Panneau séparé"}</small>}
                            </span>
                            <button
                              type="button"
                              title="Dupliquer"
                              aria-label="Dupliquer"
                              onClick={() => duplicate(inst.instanceId)}
                              className="rounded px-1 text-neutral-400 hover:bg-neutral-700 hover:text-neutral-100"
                            >
                              <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                                <rect x="6" y="6" width="11" height="11" rx="2" /><path d="M3 13V4q0-1 1-1h9" />
                              </svg>
                            </button>
                            {def && def.inputs.length > 0 && (
                              <button
                                type="button"
                                title="Éditer les paramètres"
                                aria-label="Éditer les paramètres"
                                aria-expanded={isEditing}
                                ref={isEditing ? editionRef : null}
                                onClick={() =>
                                  setEditingId((cur) => (cur === inst.instanceId ? null : inst.instanceId))
                                }
                                className={`rounded px-1 hover:bg-neutral-700 hover:text-neutral-100 ${
                                  isEditing ? "text-accent" : "text-neutral-400"
                                }`}
                              >
                                <TerminalIcon name="settings" size={16} />
                              </button>
                            )}
                            <button
                              type="button"
                              title="Retirer"
                              aria-label="Retirer"
                              onClick={() => {
                                if (editingId === inst.instanceId) setEditingId(null);
                                remove(inst.instanceId);
                              }}
                              className="rounded px-1 text-neutral-400 hover:bg-neutral-700 hover:text-down"
                            >
                              ×
                            </button>
                          </div>
                        </LectureIndicateur>
                        {isEditing && def && (
                          <InstanceParamsEditor
                            def={def}
                            instance={inst}
                            onChange={(params) => updateParams(inst.instanceId, params)}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Jeux nommés et préréglages d’analyse. */}
              <JeuxIndicateurs actives={activesAnalyse} />
            </div>
            <div className="indicateurs-choix">
              {/* Recherche */}
              <div>
                <div className="catalogue-recherche">
                  <TerminalIcon name="search" />
                  <input
                    ref={rechercheRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Rechercher… (CVD, RVOL, orderflow…)"
                    aria-label="Rechercher un indicateur"
                    autoComplete="off"
                    autoFocus={!mobile && !instanceCible && !editingId}
                  />
                  {query && <button type="button" aria-label="Effacer la recherche" className="palette-fermer"
                    onClick={() => { setQuery(""); rechercheRef.current?.focus(); }}>×</button>}
                </div>
                <div className="indicateurs-filtres" role="group" aria-label="Filtres du catalogue">
                  {([
                    ["Favoris", favorisSeulement, setFavorisSeulement],
                    ["Récents", recentsSeulement, setRecentsSeulement],
                    ["Utilisables ici", utilisablesSeulement, setUtilisablesSeulement],
                  ] as const).map(([label, actif, changer]) => (
                    <button key={label} type="button" aria-pressed={actif} onClick={() => changer(!actif)}>
                      {label}
                    </button>
                  ))}
                  <span role="status">{filtered.length}/{INDICATEURS_ANALYSE.length}</span>
                </div>
                {erreurPreferences && (
                  <div className="mt-1 text-[11px] text-down" role="alert">
                    {erreurPreferences}{" "}
                    <button type="button" onClick={() => reessayerPreferences()} className="underline hover:text-text">
                      Réessayer la sauvegarde
                    </button>
                  </div>
                )}
              </div>

              {/* Catalogue groupé scrollable — cliquer AJOUTE une instance. */}
              <div className="indicateurs-catalogue" key={query}>
                {groups.length === 0 && (
                  <div className="catalogue-vide">
                    Aucun indicateur trouvé.
                  </div>
                )}

                {groups.map(([cat, defs]) => {
                  // En recherche active, on ignore l'état replié (résultats toujours visibles).
                  const isCollapsed = q || favorisSeulement || recentsSeulement || utilisablesSeulement ? false : collapsed.has(cat);
                  return (
                    <div key={cat} className="mb-1">
                      <button
                        type="button"
                        disabled={Boolean(q || favorisSeulement || recentsSeulement || utilisablesSeulement)}
                        onClick={() => toggleSection(cat)}
                        className="catalogue-groupe"
                      >
                        <span>{cat === "exact" ? "Résultat exact" : cat === "recent" ? "Récents" : CATEGORY_LABELS[cat] ?? cat}</span>
                        <span className="flex items-center gap-1">
                          <span>{defs.length}</span>
                          <span aria-hidden className={isCollapsed ? "-rotate-90" : ""}><TerminalIcon name="down" size={14} /></span>
                        </span>
                      </button>

                      {/* OCN épinglé en tête d'Order Flow — overlay contrôleur, hors registre.
                          L'activer enclenche aussi l'orderflow (prérequis flux tick). */}
                      {cat === "orderflow" &&
                        !isCollapsed &&
                        ocnMatch &&
                        (() => {
                          const ocnDisabled =
                            exchange !== "binance" || !OCN_PERIODS.has(timeframe);
                          const ocnTitle =
                            exchange !== "binance"
                              ? "Intérêt ouvert disponible uniquement sur Binance"
                              : !OCN_PERIODS.has(timeframe)
                                ? "Choisissez un intervalle entre 5 min et 1 jour"
                                : ocnActif
                                  ? "Retirer l'overlay OCN"
                                  : "Afficher l'overlay OCN (active l'orderflow)";
                          return (
                            <LectureIndicateur def={{ id: "ocn", name: "Open/Close Net (OCN)" }} raison={ocnDisabled ? ocnTitle : null}>
                              <button
                                type="button"
                                data-item-indicateur=""
                                title={ocnTitle}
                                disabled={ocnDisabled}
                                onClick={() => {
                                  if (ocnDisabled) return;
                                  const suivant = !ocnActif;
                                  setOcn(suivant);
                                  if (suivant && !orderflowEnabled) setOrderflowEnabled(true);
                                }}
                                className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm ${
                                  ocnDisabled
                                    ? "cursor-not-allowed text-neutral-600"
                                    : "cursor-pointer text-neutral-200 hover:bg-neutral-800"
                                }`}
                              >
                                <span aria-hidden className="indicateur-ajout">{ocnActif ? "✓" : "+"}</span>
                                <span className="min-w-0 flex-1">Open/Close Net (OCN)</span>
                                {ocnActif && (
                                  <span className="rounded bg-accent/20 px-1 text-[10px] text-accent">
                                    actif
                                  </span>
                                )}
                                <span className="indicateur-position">prix</span>
                              </button>
                            </LectureIndicateur>
                          );
                        })()}

                      {!isCollapsed &&
                        groupesAffichage(cat, defs).map(([sousTitre, defsGroupe]) => (
                          <div key={sousTitre ?? "tous"}>
                            {sousTitre !== null && (
                              <div className="px-2 pb-0.5 pt-1.5 text-[10px] uppercase tracking-[0.12em] text-neutral-600">
                                {sousTitre}
                              </div>
                            )}
                            {defsGroupe.map((def) => {
                              const count = countByDef.get(def.id) ?? 0;
                              const raisonUnusable = raisonIndisponibilite(def);
                              const disabled = raisonUnusable !== null;
                              const favori = favoris.includes(def.id);
                              return (
                                <LectureIndicateur key={def.id} def={def} raison={raisonUnusable}>
                                  <div className="flex min-w-0 items-center gap-0.5">
                                    <button
                                      type="button" data-item-indicateur="" data-exact={cat === "exact" ? "" : undefined}
                                      aria-label={`Ajouter ${def.name}`}
                                      title={raisonUnusable ?? "Ajouter une instance"} disabled={disabled}
                                      onClick={() => { if (!disabled) ajouterIndicateurAvecRecent(def.id); }}
                                      className={`flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-1.5 text-left text-sm ${
                                        disabled ? "cursor-not-allowed text-neutral-600" : "cursor-pointer text-neutral-200 hover:bg-neutral-800"
                                      }`}
                                    >
                                      <span aria-hidden className="indicateur-ajout">+</span>
                                      <span className="min-w-0 flex-1">{def.name}</span>
                                      {count > 0 && <span className="rounded bg-accent/20 px-1 text-[10px] text-accent">{count}</span>}
                                      <span className="indicateur-position">{def.pane === "overlay" ? "prix" : "panneau"}</span>
                                    </button>
                                    <button type="button" aria-label={`${favori ? "Retirer" : "Ajouter"} ${def.name} ${favori ? "des" : "aux"} favoris`}
                                      aria-pressed={favori} onClick={() => basculerFavori(def.id)}
                                      className={`rounded px-1.5 py-1 text-sm hover:bg-neutral-700 ${favori ? "text-accent" : "text-neutral-500"}`}
                                      title={favori ? "Retirer des favoris" : "Ajouter aux favoris"}>
                                      {favori ? "★" : "☆"}
                                    </button>
                                  </div>
                                </LectureIndicateur>
                              );
                            })}
                          </div>
                        ))}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          )}
        </div>
        </PortailMobile>
      )}
    </div>
  );
}
