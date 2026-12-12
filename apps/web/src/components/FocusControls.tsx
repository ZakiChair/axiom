import { useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import type { Timeframe } from "@axiom/types";
import { paletteStore } from "../commands/registry";
import { supportedTimeframesFor } from "../data/adapters";
import { chartLayoutStore } from "../store/chart-layout";
import { fullscreenStore } from "../store/fullscreen";
import { marketStore } from "../store/market";
import { ChartActions } from "./ChartActions";
import { TerminalIcon } from "./TerminalIcon";

/** Le sélecteur agit sur le graphique actif, comme le recentrage. */
function UniteActive() {
  const focus = useStore(chartLayoutStore, s => s.focus);
  const secondaire = useStore(chartLayoutStore, s => s.slots[focus - 1]);
  const exchange = useStore(marketStore, s => s.exchange);
  const symbol = useStore(marketStore, s => s.symbol);
  const timeframe = useStore(marketStore, s => s.timeframe);
  const cible = secondaire ?? { exchange, symbol, timeframe };
  const choix = supportedTimeframesFor(cible.exchange, cible.symbol);
  return (
    <select aria-label="Unité de temps du graphique actif" value={cible.timeframe}
      onKeyDown={event => {
        // Le répartiteur global respecte les champs de saisie, y compris ce select.
        if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
        if (event.key === "Escape" || event.key.toLowerCase() === "f") {
          event.stopPropagation();
          event.preventDefault();
          fullscreenStore.getState().definir(false);
        }
      }}
      onChange={event => {
        const tf = event.target.value as Timeframe;
        if (secondaire) chartLayoutStore.getState().setSlotTimeframe(focus, tf);
        else marketStore.getState().setTimeframe(tf);
      }}>
      {choix.map(tf => <option key={tf}>{tf}</option>)}
    </select>
  );
}

/** Au repos seul le bouton d'ouverture reste, sans réduire le canevas ni déplacer le cours. */
export default function FocusControls() {
  const [ouvert, afficher] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  const delai = useRef<ReturnType<typeof setTimeout>>();
  function annuler() { clearTimeout(delai.current); }
  function programmer() {
    annuler();
    delai.current = setTimeout(() => {
      // Ne pas dérober le focus en cours de navigation ni fermer une liste native.
      if (!ref.current?.querySelector(":focus-visible, select:focus")) afficher(false);
    }, 3200);
  }
  useEffect(() => {
    if (!ouvert) return;
    programmer();
    const dehors = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) afficher(false);
    };
    document.addEventListener("pointerdown", dehors);
    return () => {
      annuler();
      document.removeEventListener("pointerdown", dehors);
    };
  }, [ouvert]);

  return (
    <div ref={ref} onPointerEnter={e => { if (e.pointerType === "mouse") annuler(); }}
      onPointerLeave={programmer} onBlur={programmer} onKeyDown={annuler}>
      <button type="button" aria-label="Outils" aria-expanded={ouvert} aria-controls="focus-outils"
        onClick={() => afficher(!ouvert)}>
        <TerminalIcon name="settings" size={16} /><span>Outils</span>
      </button>
      {ouvert && (
        <div id="focus-outils" role="group" aria-label="Outils du graphique">
          <UniteActive />
          <ChartActions />
          <button type="button" aria-label="Palette de commandes" title="Recherche et commandes (/)"
            onClick={() => { afficher(false); paletteStore.getState().ouvrir(); }}>
            <TerminalIcon name="search" />
          </button>
        </div>
      )}
    </div>
  );
}
