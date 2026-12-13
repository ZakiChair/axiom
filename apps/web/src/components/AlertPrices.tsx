import { useLayoutEffect, useRef, type ReactNode } from "react";
import { isTickerSource } from "../data/ticker";
import { isMarketDataReady, marketStore, type MarketIdentity } from "../store/market";
import { replayStore } from "../store/replay";
import { ecartAuNiveau, niveauRelatif } from "./alertsPanel.visuel";

const formatCours = new Intl.NumberFormat("fr-FR", { maximumSignificantDigits: 9 });

/** Uniquement le marché chargé sur la vue principale. Ne pas mêler rejeu et alertes réelles. */
function prixGraphe(marche: MarketIdentity) {
  const replay = replayStore.getState();
  if (replay.slot === 0 && (replay.active || replay.identityTransition)) return null;
  const m = marketStore.getState();
  if (!isTickerSource(marche.exchange) || !isMarketDataReady(m, marche, m.dataLoad.requestId)) return null;
  const prix = m.candles.at(-1)?.close;
  return prix && prix > 0 && Number.isFinite(prix) ? prix : null;
}

/** Une seule lecture pour la liste et le formulaire. Aucun tick ne passe par React. */
export function SuiviAlertes({ marche, children }: { marche: MarketIdentity; children: ReactNode }) {
  const conteneur = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panneau = conteneur.current!;
    const choix = panneau.querySelector<HTMLElement>("[data-raccourcis-prix]");
    const cours = choix?.querySelector<HTMLElement>("strong");
    const niveaux = panneau.querySelectorAll<HTMLElement>("[data-ecart-prix]");
    if (!choix && !niveaux.length) return;
    const afficher = () => {
      const prix = prixGraphe(marche);
      if (choix) choix.hidden = prix === null;
      if (cours && prix !== null) cours.textContent = formatCours.format(prix);
      for (const ligne of niveaux) {
        const ecart = prix === null ? null : ecartAuNiveau(prix, Number(ligne.dataset.ecartPrix));
        ligne.hidden = ecart === null;
        if (ecart !== null) ligne.textContent = "Seuil à " + ecart + " du graphe";
      }
    };
    afficher();
    let attente: number | undefined;
    const actualiser = () => {
      if (attente !== undefined) return;
      attente = window.setTimeout(() => { attente = undefined; afficher(); }, 250);
    };
    const marcheStop = marketStore.subscribe(actualiser);
    const replayStop = replayStore.subscribe((s, p) => {
      if (s.active !== p.active || s.identityTransition !== p.identityTransition) afficher();
    });
    return () => {
      window.clearTimeout(attente);
      marcheStop();
      replayStop();
    };
  });
  return <div ref={conteneur} className="alertes-suivi">{children}</div>;
}

export function AlertPrices({ marche, choisir }: { marche: MarketIdentity; choisir: (niveau: number, hausse: boolean) => void }) {
  return (
    <div data-raccourcis-prix hidden>
      <div>Dernier cours du graphe <strong /></div>
      <div role="group" aria-label="Préremplir le niveau">
        {[-5, -1, 1, 5].map(pct => (
          <button key={pct} type="button" onClick={() => {
            const prix = prixGraphe(marche);
            const niveau = prix === null ? null : niveauRelatif(prix, pct);
            if (niveau !== null) choisir(niveau, pct > 0);
          }}>
            {pct > 0 ? "+" : "−"}{Math.abs(pct)} %
          </button>
        ))}
      </div>
    </div>
  );
}
