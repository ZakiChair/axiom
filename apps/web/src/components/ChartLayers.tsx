import { useStore } from "zustand";
import { getIndicator } from "@axiom/indicators";
import { varSerie } from "../chart/legendeControles";
import { estReglable } from "../chart/legendeReglable";
import { annulerAjoutPreset } from "../lib/indicatorPresets";
import { pousserToast } from "../store/toasts";
import { TerminalIcon } from "./TerminalIcon";
import { VOLUME_REEL } from "../lib/indicatorUsability";
import { indicatorMenuUiStore } from "../store/indicator-menu-ui";
import { formatInstanceLabel, indicatorsStore } from "../store/indicators";
import { marketStore } from "../store/market";
import { volumeProfileStore } from "../store/volumeProfile";
import { SidebarSection } from "./SidebarSection";

function ouvrirCatalogue() {
  const menu = indicatorMenuUiStore.getState();
  menu.setOnglet("techniques");
  if (!menu.open) menu.basculer();
}

/** Raccourci proposé sur un graphique sans moyenne mobile. Le marché et l’unité restent inchangés. */
function ajouterTendance() {
  const actifs = indicatorsStore.getState();
  if (actifs.indicators.some((i) => i.defId === "ema")) return;
  const ids = actifs.append([20, 50].map((length) => ({ defId: "ema", params: { length } })));
  const ajouts = indicatorsStore.getState().indicators.filter((i) => ids.includes(i.instanceId));
  const profil = volumeProfileStore.getState();
  if (!profil.enabled) profil.setEnabled(true);
  const apres = volumeProfileStore.getState();
  pousserToast(profil.enabled ? "EMA 20 et 50 ajoutées" : "EMA 20 et 50 ajoutées, profil de volume activé", {
    libelle: "Annuler",
    executer: () => {
      if (!profil.enabled && volumeProfileStore.getState() === apres) profil.setEnabled(false);
      annulerAjoutPreset(ajouts);
    },
  });
}

interface CalqueProps {
  nom: string;
  couleur: string;
  visible: boolean;
  indisponible?: boolean;
  basculer: () => void;
  regler?: () => void;
}

function Calque({ nom, couleur, visible, indisponible, basculer, regler }: CalqueProps) {
  const affiche = visible && !indisponible;
  const action = indisponible ? "Volume indisponible sur une série synthétique" : (affiche ? "Masquer " : "Afficher ") + nom;
  const contenu = <>{nom}{indisponible && <small>Sans volume sur cette série</small>}</>;
  return (
    <div className={affiche ? "axiom-layer" : "axiom-layer is-hidden"}>
      <span className="axiom-layer-marker" style={{ background: couleur }} aria-hidden="true" />
      {regler ? (
        <button type="button" className="axiom-layer-name" onClick={regler}
          title={"Modifier " + nom} aria-label={"Modifier " + nom}>{contenu}</button>
      ) : <span className="axiom-layer-name">{contenu}</span>}
      <button type="button" className="axiom-side-icon" aria-label={action} title={action}
        disabled={indisponible} onClick={basculer}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none"
          stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          {affiche ? <>
            <path d="M2 12s3.6-7.3 10-7.3S22 12 22 12s-3.6 7.3-10 7.3S2 12 2 12Z" />
            <circle cx="12" cy="12" r="3" />
          </> : <path d="m3 3 18 18M9 5.3A10 10 0 0 1 12 5c6 0 10 7 10 7a20 20 0 0 1-3 4M5.4 7.5A18 18 0 0 0 2 12s4 7 10 7q2 0 4-1M9 10a3 3 0 0 0 4 5" />}
        </svg>
      </button>
    </div>
  );
}

/** La visibilité reste indépendante de l'identité d'une instance, de ses paramètres et des alertes. */
export function ChartLayers() {
  const indicateurs = useStore(indicatorsStore, (s) => s.indicators);
  const basculerVisibilite = useStore(indicatorsStore, (s) => s.basculerVisibilite);
  const profil = useStore(volumeProfileStore, (s) => s.enabled);
  const synthetique = useStore(marketStore, (s) => s.exchange === "synthetic");
  return (
    <SidebarSection title="Calques du graphique" collapsible action={
      <button type="button" className="axiom-side-icon" title="Ajouter un indicateur"
        aria-label="Ajouter un indicateur" onClick={ouvrirCatalogue}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" stroke="currentColor"
          strokeWidth="1.65" strokeLinecap="round"><path d="M5 12h14M12 5v14" /></svg>
      </button>
    }>
      <div className="axiom-layers">
        {indicateurs.map((i) => {
          const def = getIndicator(i.defId);
          if (!def) return null;
          const nom = formatInstanceLabel(def, i.params).replace(/ \((\d+)(?:, close)?\)$/, " $1");
          return <Calque key={i.instanceId} nom={nom} visible={!i.masque}
            couleur={i.defId === "volume" ? "var(--up)" : varSerie(i.couleurIdx)}
            indisponible={synthetique && VOLUME_REEL.has(i.defId)}
            basculer={() => basculerVisibilite(i.instanceId)}
            regler={estReglable(def) ? () => indicatorMenuUiStore.getState().ouvrirSurInstance(i.instanceId) : undefined} />;
        })}
        <Calque nom="Profil de volume" couleur="var(--serie-4)" visible={profil}
          indisponible={synthetique} basculer={() => volumeProfileStore.getState().toggle()} />
        {!synthetique && !indicateurs.some((i) => i.defId === "ema") && (
          <button type="button" className="axiom-layer-preset" onClick={ajouterTendance}>
            <TerminalIcon name="indicators" size={16} />
            {profil ? "Ajouter les EMA 20 et 50" : "EMA 20 et 50 + profil de volume"}
          </button>
        )}
      </div>
    </SidebarSection>
  );
}
