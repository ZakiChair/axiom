import { useStore } from "zustand";
import { liqEventsStore, liqMarksStore } from "../chart/liquidationMarkers";
import { SegmenteCompact } from "./ui";
import "./densiteLiquidations.css";

const DENSITES = [
  { id: "pics", label: "Pics", title: "Au plus une tranche de prix par bougie, parmi les plus gros montants visibles. Le profil et les totaux restent complets." },
  { id: "detail", label: "Détail", title: "Afficher toutes les cases de la carte des liquidations." },
] as const;

/** Seuls les changements de réglage et de chargement déclenchent un rendu, jamais les prix. */
export function DensiteLiquidations({ onClotures }: { onClotures?: (bouton: HTMLButtonElement) => void } = {}) {
  const actif = useStore(liqMarksStore, s => s.actif);
  const densite = useStore(liqMarksStore, s => s.densite);
  const choisir = useStore(liqMarksStore, s => s.setDensite);
  const chargement = useStore(liqEventsStore, s => s.chargement);
  if (!actif) return null;

  const etat = chargement ? "Chargement de l’historique des liquidations…" : "Liquidations";
  return (
    <div className="liq-densite pointer-events-auto flex flex-wrap items-center gap-1">
      <span role="status" title={etat} className="text-xs font-medium text-text-dim">
        <span aria-hidden>LIQ</span>
        <span className="sr-only">{etat}</span>
        {chargement && <span aria-hidden className="liq-attente" />}
      </span>
      <SegmenteCompact options={DENSITES} actif={densite} onChange={choisir} ariaLabel="Densité de la carte des liquidations" />
      {onClotures && (
        <button type="button" aria-label="Clôtures hors liquidation" aria-pressed="false"
          title="Shorts et longs clôturés hors liquidation sur Hyperliquid"
          className="rounded border border-border py-0.5 text-text-dim hover:text-text"
          onClick={e => onClotures(e.currentTarget)}>Clôtures</button>
      )}
    </div>
  );
}
