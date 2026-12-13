import { useEffect, useMemo, useState } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { TICKER_24H_URL } from "../data/screenerRun";
import { mobileLayoutSnapshot } from "../hooks/useMobileLayout";
import { formatCompact, formatDateHeure, formatPct } from "../lib/format";
import { navigateTo } from "../lib/navigation";
import { watchlistStore } from "../store/watchlist";
import { windowManagerStore } from "../store/windowManager";
import { AssetIcon } from "./AssetIcon";
import { TerminalIcon } from "./TerminalIcon";
import { FILTRES, lireMarche, prixMarche, selection, type Cotation, type FiltreMarche, type TriMarche } from "./screenerMarche";
import "./screener-marche.css";

interface Instantane { lignes: Cotation[]; recu: number }
interface VueMarche {
  photo: Instantane | null;
  filtre: FiltreMarche;
  recherche: string;
  tri: TriMarche;
  page: number;
}

const PAGE = 6;
const volume: TriMarche = { colonne: "volumeUsd24h", sens: -1 };
// La réduction d'une fenêtre de bureau démonte son contenu. Garder le classement et la
// recherche pendant les allers-retours au graphe, sans les écrire dans la sauvegarde.
const vue = createStore<VueMarche>(() => ({ photo: null, filtre: "Toutes", recherche: "", tri: volume, page: 0 }));

function afficher(symbol: string) {
  const fenetres = windowManagerStore.getState();
  fenetres.propagerSymboleAuGroupe("screener", symbol);
  // Garder l'unité du graphique actif et ne pas y poser les conditions du dernier scan.
  navigateTo({ symbol, exchange: "binance", source: "eqs" });
  if (mobileLayoutSnapshot()) fenetres.minimizeAll();
  else fenetres.minimizeWindow("screener");
}

function basculerFavori(symbol: string) {
  const liste = watchlistStore.getState();
  if (liste.symbols.includes(symbol)) liste.remove(symbol);
  // Le routage automatique peut avoir déjà choisi une place pour un autre groupe.
  else liste.add(symbol, liste.sources[symbol] ?? "binance");
}

function useInstantane() {
  const [essai, reessayer] = useState(0);
  const [chargement, charger] = useState(false);
  const [erreur, signaler] = useState("");
  useEffect(() => {
    const { photo } = vue.getState();
    if (!essai && photo && Date.now() - photo.recu < 30_000) return;
    const controleur = new AbortController();
    const { signal } = controleur;
    const delai = setTimeout(() => {
      controleur.abort();
      signaler("Binance ne répond pas. Réessaie dans un instant.");
      charger(false);
    }, 12_000);
    async function actualiser() {
      charger(true);
      signaler("");
      try {
        const rep = await fetch(TICKER_24H_URL + "?symbolStatus=TRADING", { signal });
        if (signal.aborted) return;
        if (!rep.ok) {
          signaler(rep.status === 451 || rep.status === 403
            ? "Accès à Binance refusé. Ce service peut être indisponible dans ta région."
            : rep.status === 429 || rep.status === 418
              ? "Limite de requêtes Binance atteinte. Réessaie plus tard."
              : "Cotations Binance indisponibles (HTTP " + rep.status + ").");
          return;
        }
        const lignes = lireMarche(await rep.json());
        if (signal.aborted) return;
        if (lignes.length === 0) signaler("Aucune cotation Binance exploitable.");
        else vue.setState({ photo: { lignes, recu: Date.now() } });
      } catch {
        if (!signal.aborted) signaler("Cotations indisponibles. Vérifie ta connexion ou l’accès à Binance.");
      } finally {
        clearTimeout(delai);
        if (!signal.aborted) charger(false);
      }
    }
    // Le premier montage de contrôle de React est annulé avant tout accès au réseau.
    const debut = setTimeout(() => void actualiser(), 0);
    return () => { clearTimeout(debut); clearTimeout(delai); controleur.abort(); };
  }, [essai]);
  return { chargement, erreur, actualiser: () => reessayer(i => i + 1) };
}

function Repartition({ lignes }: { lignes: Cotation[] }) {
  const hausses = lignes.filter(l => l.priceChangePct24h > 0).length;
  const baisses = lignes.filter(l => l.priceChangePct24h < 0).length;
  const stables = lignes.length - hausses - baisses;
  return (
    <div className="eqs-repartition">
      <span className="eqs-positif">↑ {hausses} en hausse</span>
      <span>{stables} stables</span>
      <span className="eqs-negatif">{baisses} en baisse ↓</span>
      <div aria-hidden="true">
        <i style={{ flex: hausses, background: "var(--up)" }} />
        <i style={{ flex: stables, background: "var(--text-dim)" }} />
        <i style={{ flex: baisses, background: "var(--down)" }} />
      </div>
    </div>
  );
}

function Ligne({ ligne, favori }: { ligne: Cotation; favori: boolean }) {
  const { symbol, quote, lastPrice, volumeUsd24h, priceChangePct24h: variation, fourchette } = ligne;
  const intervalle = fourchette && "Bas " + prixMarche(fourchette.bas) + " · Haut " + prixMarche(fourchette.haut);
  const titre = (favori ? "Retirer " : "Ajouter ") + symbol + (favori ? " des favoris" : " aux favoris");
  const ecart = formatPct(variation, Math.abs(variation) < 0.01 && variation !== 0 ? 3 : 2);
  return (
    <div className="eqs-ligne">
      <button type="button" className="eqs-ouvrir" onClick={() => afficher(symbol)}
        aria-label={"Voir " + symbol + " sur le graphique"} aria-describedby={"eqs-cours-" + symbol}>
        <span className="eqs-actif">
          <AssetIcon symbol={symbol} size={22} />
          <span><b>{symbol.slice(0, -quote.length)}</b><small>/{quote}</small></span>
        </span>
        <span className="eqs-cours" id={"eqs-cours-" + symbol}>
          <span>{prixMarche(lastPrice)}</span>
          <span className={variation > 0 ? "eqs-positif" : variation < 0 ? "eqs-negatif" : ""}>{ecart}</span>
          <span className="eqs-intervalle" title={intervalle}>
            {fourchette
              ? <><span className="sr-only">{intervalle}</span><i><b style={{ left: fourchette.position * 100 + "%" }} /></i></>
              : "—"}
          </span>
          <span className="eqs-volume"><span className="sr-only">Volume </span>{formatCompact(volumeUsd24h)}</span>
        </span>
      </button>
      <button type="button" className="eqs-favori" title={titre} aria-label={titre} aria-pressed={favori}
        onClick={() => basculerFavori(symbol)}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill={favori ? "currentColor" : "none"} stroke="currentColor"
          strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
          <path d="m12 2 3.1 6.4 7 .95-5.1 5 1.2 7L12 18l-6.2 3.35 1.2-7-5.1-5 7-.95Z" />
        </svg>
      </button>
    </div>
  );
}

export function ScreenerMarche() {
  const { photo, filtre, recherche, tri, page } = useStore(vue);
  const [ouvert, ouvrir] = useState(true);
  const { chargement, erreur, actualiser } = useInstantane();
  const groupe = useStore(watchlistStore, s => s.groups.find(g => g.id === s.activeGroupId));
  const sources = useStore(watchlistStore, s => s.sources);
  const favoris = useMemo(() => new Set(groupe?.symbols), [groupe]);
  const resultat = useMemo(() => selection(photo?.lignes ?? [], filtre, recherche, favoris, tri),
    [photo, filtre, recherche, favoris, tri]);
  const derniere = Math.ceil(resultat.length / PAGE) - 1;
  const courante = Math.max(0, Math.min(page, derniere));
  const debut = courante * PAGE;
  const choisir = (filtre: FiltreMarche) => {
    const tri: TriMarche = filtre === "Hausses" || filtre === "Baisses"
      ? { colonne: "priceChangePct24h", sens: filtre === "Hausses" ? -1 : 1 }
      : volume;
    vue.setState({ filtre, tri, page: 0 });
  };
  const entete = (colonne: TriMarche["colonne"], titre: string) => {
    const active = tri.colonne === colonne;
    const libelle = colonne === "volumeUsd24h" ? "Volume sur 24 h" : colonne === "priceChangePct24h" ? "variation sur 24 h" : titre;
    const ordre = active ? (tri.sens === 1 ? "croissant" : "décroissant") : "";
    return <button type="button" className={colonne === "volumeUsd24h" ? "eqs-volume" : undefined}
      aria-label={"Trier par " + libelle + (ordre ? ", ordre " + ordre : "")}
      aria-pressed={active} onClick={() => vue.setState({ page: 0, tri: {
        colonne, sens: active ? (tri.sens === 1 ? -1 : 1) : colonne === "symbol" ? 1 : -1,
      } })}>
      {colonne === "volumeUsd24h" ? <><span>Volume</span><span>Vol.</span></> : titre}
      {active && (tri.sens === 1 ? " ↑" : " ↓")}
    </button>;
  };

  return (
    <section className="eqs-marche" aria-label="Marché 24 h">
      <header>
        <h3>
          <button type="button" onClick={() => ouvrir(!ouvert)} aria-expanded={ouvert}
            aria-label={(ouvert ? "Replier" : "Déplier") + " le marché 24 h"}>
            <TerminalIcon name="down" size={15} />
            <span>Marché</span><span>Binance</span> 24 h
          </button>
        </h3>
        <span role="status">{chargement ? "Chargement…" : photo && "Reçu le " + formatDateHeure(photo.recu)}</span>
        <button type="button" aria-label="Actualiser les cotations" title="Actualiser les cotations"
          onClick={() => { ouvrir(true); actualiser(); }} disabled={chargement}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20 10a8 8 0 1 0-.6 6M20 4v6h-6" />
          </svg>
        </button>
      </header>
      {erreur && <p role="alert">{erreur} {photo && "Dernier instantané conservé."}</p>}
      {ouvert && photo && <>
        <Repartition lignes={photo.lignes} />
        <div className="eqs-controles">
          <label>
            <TerminalIcon name="search" size={16} />
            <input type="search" aria-label="Rechercher une paire" placeholder="Rechercher une paire"
              value={recherche} onChange={e => vue.setState({ recherche: e.target.value, page: 0 })} />
          </label>
          <div role="group" aria-label="Filtrer les paires">
            {FILTRES.map(f => <button type="button" key={f} aria-pressed={filtre === f}
              onClick={() => choisir(f)}>{f}</button>)}
          </div>
        </div>
        {filtre === "Favoris" && <p>Groupe « {groupe?.name} » · Paires cotées sur Binance.
          {resultat.some(l => sources[l.symbol] && sources[l.symbol] !== "binance") &&
            " Les prix de ta liste peuvent provenir d’autres places."}</p>}
        <div className="eqs-colonnes">
          {entete("symbol", "Paire")}
          {entete("lastPrice", "Prix")}
          {entete("priceChangePct24h", "24 h")}
          <span className="eqs-intervalle" title="Position du dernier prix entre le plus bas et le plus haut des dernières 24 h">Bas · Haut</span>
          {entete("volumeUsd24h", "Volume")}
        </div>
        {resultat.slice(debut, debut + PAGE).map(ligne =>
          <Ligne key={ligne.symbol} ligne={ligne} favori={favoris.has(ligne.symbol)} />)}
        {resultat.length === 0 && <p role="status">Aucune paire pour ces filtres.{" "}
          <button type="button" onClick={() => vue.setState({ recherche: "", filtre: "Toutes", page: 0, tri: volume })}>
            Tout afficher
          </button>
        </p>}
        {resultat.length > 0 && <footer>
          <span role="status">{debut + 1}–{Math.min(debut + PAGE, resultat.length)} sur {resultat.length} · Binance spot</span>
          <button type="button" aria-label="Page précédente" disabled={courante === 0}
            onClick={() => vue.setState({ page: courante - 1 })}>‹</button>
          <button type="button" aria-label="Page suivante" disabled={courante === derniere}
            onClick={() => vue.setState({ page: courante + 1 })}>›</button>
        </footer>}
      </>}
    </section>
  );
}
