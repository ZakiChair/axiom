import { lazy, Suspense, useEffect, useState } from "react";
import { useStore } from "zustand";
import type { ExchangeId } from "@axiom/types";
import { basePerp } from "../data/symbol";
import { sansMarchePerp } from "../store/market";
import { replayStore } from "../store/replay";
import { ErrorBoundary } from "./ErrorBoundary";

const FicheClotures = lazy(() => import("./FicheClotures"));

/** Une fiche par slot ou fenêtre LIQ. Le contrôleur des en-têtes survit aux changements
 * de marché : son gestionnaire ne doit capturer ni marché ni ancienne sélection. */
export function useClotures(exchange: ExchangeId, symbol: string, slot?: number, pret = true) {
  const rejeu = useStore(replayStore, s => (s.active || s.identityTransition) && s.slot === (slot ?? 0));
  const base = pret && !rejeu && !sansMarchePerp(exchange, symbol) ? basePerp(symbol, exchange) : null;
  const marche = base && exchange + ":" + symbol;
  const [precedent, setPrecedent] = useState(marche);
  const [ancre, selectionner] = useState<HTMLButtonElement | null>(null);
  if (precedent !== marche) {
    setPrecedent(marche);
    selectionner(null);
  }

  useEffect(() => {
    if (!ancre) return;
    ancre.setAttribute("aria-pressed", "true");
    return () => ancre.setAttribute("aria-pressed", "false");
  }, [ancre]);

  function basculer(bouton: HTMLButtonElement) {
    selectionner(actuelle => actuelle === bouton ? null : bouton);
  }
  return {
    disponible: !!base,
    ouvert: !!ancre,
    basculer,
    fiche: ancre && base && (
      <ErrorBoundary scope="Clôtures" compact recovery="reload">
        <Suspense fallback={null}>
          <FicheClotures base={base} ancre={ancre} fermer={selectionner} surGraphe={slot !== undefined} />
        </Suspense>
      </ErrorBoundary>
    ),
  };
}
