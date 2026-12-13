import { useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { Timeframe } from "@axiom/types";
import { ECHELLES_MTF, MIN_BOUGIES_MTF } from "../data/multiEchelle";
import { lancerRadar, pairesRadar, TAILLE_RADAR, type CelluleRadar, type MesureRadar } from "../data/radarMarche";
import type { ScreenerRow } from "../data/screener";
import { mobileLayoutSnapshot } from "../hooks/useMobileLayout";
import { formatDateHeure, formatDec } from "../lib/format";
import { navigateTo } from "../lib/navigation";
import { watchlistStore } from "../store/watchlist";
import { windowManagerStore } from "../store/windowManager";
import { AssetIcon } from "./AssetIcon";
import { Bouton, Segmente, Select } from "./ui";
import "./radar-marche.css";

const METRIQUES = [
  { id: "tendance", label: "Tendance", aide: "Clôture ≥ EMA 50 (▲) ou sous l’EMA 50 (▼)." },
  { id: "rsi", label: "RSI", aide: "RSI sur 14 bougies, de 0 à 100. La couleur change à 50." },
  { id: "atrPct", label: "ATR %", aide: "Amplitude moyenne sur 14 bougies (ATR), en % du dernier cours de clôture." },
  { id: "rvol", label: "Volume relatif", aide: "Volume de la bougie divisé par la moyenne des 20 dernières, bougie incluse." },
] as const;
type Metrique = typeof METRIQUES[number]["id"];
interface Photo {
  cle: string;
  instant: number;
  cellules: Record<string, CelluleRadar>;
}

// Conserver l'instantané complet quand le clic sur une cellule réduit la fenêtre du screener.
const vue = createStore<{ photo: Photo | null; metrique: Metrique; scan: boolean }>(
  () => ({ photo: null, metrique: "tendance", scan: false }),
);

function ouvrir(symbol: string, timeframe: Timeframe) {
  const fenetres = windowManagerStore.getState();
  fenetres.propagerSymboleAuGroupe("screener", symbol);
  navigateTo({ symbol, exchange: "binance", timeframe, source: "eqs" });
  if (mobileLayoutSnapshot()) fenetres.minimizeAll();
  else fenetres.minimizeWindow("screener");
}

function valeur(m: MesureRadar, metrique: Metrique) {
  const v = m[metrique];
  if (v === null) return null;
  if (v === "hausse") return { ton: "haut", texte: "▲ ≥ EMA" };
  if (v === "baisse") return { ton: "bas", texte: "▼ < EMA" };
  if (metrique === "rsi") return { ton: v >= 50 ? "haut" : "bas", texte: formatDec(v, 1) };
  if (metrique === "rvol") return { ton: v >= 1 ? "accent" : "", texte: formatDec(v) + "×" };
  return { ton: "", texte: formatDec(v) + "%" };
}

function Matrice({ symboles, cle }: { symboles: string[]; cle: string }) {
  const { metrique, photo } = useStore(vue);
  const [enCours, modifier] = useState<Photo | null>(null);
  const grille = useRef<HTMLDivElement | null>(null);
  const controleur = useRef<AbortController | null>(null);
  useEffect(() => () => controleur.current?.abort(), []);
  const courant = enCours ?? (photo?.cle === cle ? photo : null);
  const cellules = Object.values(courant?.cellules ?? {});
  const total = symboles.length * ECHELLES_MTF.length;
  const erreurs = [...new Set(cellules.filter(c => typeof c === "string"))];

  async function lancer() {
    const ctrl = new AbortController();
    controleur.current = ctrl;
    let etat: Photo = { cle, instant: Date.now(), cellules: {} };
    modifier(etat);
    if (mobileLayoutSnapshot()) grille.current?.scrollIntoView({ block: "nearest" });
    await lancerRadar(symboles, etat.instant, ctrl.signal, (symbol, tf, cellule) => {
      etat = { ...etat, cellules: { ...etat.cellules, [symbol + tf]: cellule } };
      modifier(etat);
    });
    if (!ctrl.signal.aborted) {
      vue.setState({ photo: etat });
      modifier(null);
    }
  }

  return <>
    <header>
      {enCours
        ? <Bouton onClick={() => { controleur.current?.abort(); modifier(null); }}>Annuler</Bouton>
        : <Bouton variante="primaire" onClick={lancer}>{courant ? "Actualiser le radar" : "Lancer le radar"}</Bouton>}
      <span role="status">
        {enCours ? cellules.length + " / " + total + " vérifiées"
          : courant ? "Instantané du " + formatDateHeure(courant.instant) + " · " +
              cellules.filter(c => typeof c !== "string").length + " / " + total + " mesurées"
          : "Dernières bougies closes · " + total + " requêtes"}
      </span>
    </header>

    <Segmente options={METRIQUES} actif={metrique} onChange={m => vue.setState({ metrique: m })} />
    <div role="table" ref={grille} aria-label="Radar multi-actifs">
      <div role="row"><div role="columnheader">Paire</div>
        {ECHELLES_MTF.map(tf => <div role="columnheader" key={tf}>{tf === "1d" ? "1j" : tf}</div>)}
      </div>
      {symboles.map(symbol =>
        <div role="row" key={symbol}>
          <div role="rowheader"><AssetIcon symbol={symbol} size={18} />
            <span>{symbol.slice(0, -4)}<small>/{symbol.slice(-4)}</small></span>
          </div>
          {ECHELLES_MTF.map(tf => {
            const c = courant?.cellules[symbol + tf];
            const mesure = c && typeof c !== "string" ? valeur(c, metrique) : null;
            const info = typeof c === "string" ? c : c ? "Sans valeur" : enCours ? "…" : "—";
            const id = "radar-" + symbol + tf;
            return <div role="cell" key={tf}>
              <button type="button" data-ton={mesure?.ton} disabled={!mesure}
                aria-label={"Ouvrir " + symbol + " en " + tf} aria-describedby={id}
                onClick={() => ouvrir(symbol, tf)}><span id={id}>{mesure?.texte ?? info}</span></button>
            </div>;
          })}
        </div>)}
    </div>
    {erreurs.length > 0 && <p role="alert">
      {erreurs.includes("Trop court") && "Minimum de " + MIN_BOUGIES_MTF + " bougies closes. "}
      {erreurs.includes("En retard") && "Dernière clôture manquante. "}
      {erreurs.includes("Invalide") && "Historique discontinu ou incohérent. "}
      {erreurs.includes("Indisponible") && "Paire ou source indisponible. "}
      {erreurs.includes("Limité") && "Limite Binance atteinte. Réessayez plus tard."}
    </p>}
    <p>{METRIQUES.find(m => m.id === metrique)?.aide} {courant && "Touchez une valeur pour ouvrir le graphique."}</p>
  </>;
}

export function RadarMarche({ resultats }: { resultats: ScreenerRow[] }) {
  const groupe = useStore(watchlistStore, s => s.groups.find(g => g.id === s.activeGroupId));
  const scan = useStore(vue, s => s.scan) && resultats.length > 0;
  const symboles = pairesRadar(scan ? resultats.map(r => r.symbol) : groupe?.symbols ?? []);
  const cle = symboles.join(",");
  return <section className="eqs-radar" aria-label="Radar de marché">
    <Select aria-label="Univers du radar" value={scan ? "scan" : "liste"}
      onChange={e => vue.setState({ scan: e.target.value === "scan" })}>
      <option value="liste">Liste · {groupe?.name}</option>
      <option value="scan" disabled={!resultats.length}>Résultats ({resultats.length})</option>
    </Select>
    {symboles.length ? <Matrice key={cle} cle={cle} symboles={symboles} />
      : <p>Ajoutez une paire USDT ou USDC aux favoris depuis l’onglet Filtres.</p>}
    <p>Binance au comptant · {TAILLE_RADAR} premières paires USDT ou USDC. La place peut différer de celle de la liste.</p>
  </section>;
}
