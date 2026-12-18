import { useLayoutEffect, useRef } from "react";
import CloturesHl from "./CloturesHl";
import "./FicheClotures.css";

interface Props {
  base: string;
  ancre: HTMLButtonElement;
  fermer: (bouton: null) => void;
  surGraphe: boolean;
}

/** Déplié dans LIQ ou ancré au panneau demandé dans le slot courant. */
export default function FicheClotures({ base, ancre, fermer, surGraphe }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  function replier() {
    fermer(null);
    const zone = ancre.closest(".legende-panneau, [data-chart-banner]");
    const menu = zone?.querySelector<HTMLButtonElement>('[data-role=outils], [aria-controls="chart-banner-details"]');
    (ancre.offsetWidth ? ancre : menu)?.focus();
  }

  useLayoutEffect(() => {
    const fiche = ref.current;
    if (!ancre.isConnected || !fiche) {
      fermer(null);
      return;
    }
    fiche.focus({ preventScroll: true });
    if (!surGraphe) {
      fiche.scrollIntoView({ block: "nearest" });
      return;
    }

    const slot = fiche.parentElement!;
    const bandeau = ancre.closest<HTMLElement>("[data-chart-banner]");
    const details = ancre.closest("#chart-banner-details");
    // Les en-têtes KLineChart vivent hors de React. Suivre ceux des liquidations
    // pour laisser les deux histogrammes visibles, quel que soit le bouton choisi.
    let panneaux: HTMLElement[] = [];
    const placer = () => {
      const premier = Math.min(...panneaux.map(p => p.offsetTop).filter(y => y >= 150));
      const bas = Math.min(slot.clientHeight - 4, premier - 5);
      const sousBandeau = bandeau ? bandeau.offsetTop + bandeau.offsetHeight + 4 : 4;
      const haut = bas - sousBandeau >= 150 ? sousBandeau : 4;
      const auDessus = !bandeau && premier < slot.clientHeight;
      fiche.style.bottom = auDessus ? (slot.clientHeight - bas) + "px" : "auto";
      fiche.style.top = auDessus ? "auto" : haut + "px";
      fiche.style.maxHeight = Math.max(0, bas - haut) + "px";
    };
    const taille = new ResizeObserver(placer);
    taille.observe(slot);
    if (bandeau) taille.observe(bandeau);

    const suivi = new MutationObserver(changements => {
      if (!ancre.isConnected) fermer(null);
      else if (changements.some(c => c.target === slot)) suivrePanneaux();
      else placer();
    });
    function suivrePanneaux() {
      suivi.disconnect();
      suivi.observe(slot, { childList: true });
      if (details) suivi.observe(details, { childList: true });
      panneaux = Array.from(slot.querySelectorAll<HTMLElement>(".legende-panneau:has([data-role=clotures])"));
      for (const panneau of panneaux) suivi.observe(panneau, { attributeFilter: ["style"] });
      placer();
    }
    suivrePanneaux();
    return () => {
      taille.disconnect();
      suivi.disconnect();
    };
  }, [ancre, fermer, surGraphe]);

  if (!ancre.isConnected) return null;
  return (
    <div ref={ref} tabIndex={-1} className={surGraphe ? "fiche-clotures-graphe" : "fiche-clotures-live"}
      onDoubleClick={e => e.stopPropagation()}
      onKeyDown={e => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        replier();
      }}>
      <CloturesHl base={base} fermer={replier} />
    </div>
  );
}
