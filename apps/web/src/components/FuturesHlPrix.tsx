import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";
import { type ArchivePositionsHl, type ColonneHl } from "../data/hlArchive";
import { bilanPrix, colonnesExecutions, type ProfilPrixHl } from "../data/hlPrix";
import { mobileLayoutSnapshot } from "../hooks/useMobileLayout";
import { formatUsd } from "../lib/format";
import { vuePrixHl } from "../lib/vueCourbe";
import { marketStore } from "../store/market";
import { compatiblePrixHl, profilPrixHlStore, type ProjectionPrixHl } from "../store/profilPrixHl";
import { replayStore } from "../store/replay";
import { windowManagerStore } from "../store/windowManager";
import { FuturesHlCourbe } from "./FuturesHlCourbe";
import { Bilan } from "./FuturesHlDetails";
import { Bouton, NoteSource, Vide } from "./ui";

/** La date d’un instantané ne donne aucune heure de mesure. */
function seuils(coin: string, p: ArchivePositionsHl): ProjectionPrixHl | null {
  const depuis = p.jour ?? p.premiere;
  const jusqua = p.jour ?? p.derniere;
  if (depuis === null || jusqua === null || !p.niveaux.length) return null;
  const niveaux = p.niveaux.map(n => ({ ...n, prixMin: n.prixMin ?? n.prix, prixMax: n.prixMax ?? n.prix }));
  return { coin, depuis, jusqua, mode: "seuils", niveaux };
}

function reduire() {
  const fenetres = windowManagerStore.getState();
  if (mobileLayoutSnapshot()) fenetres.minimizeAll();
  else fenetres.minimizeWindow("liquidations");
}

// Un clic sur le lien vaut pour la première ouverture uniquement. Réduire puis
// restaurer la fenêtre ne doit jamais écraser les filtres d’une projection.
let premiereProjection = vuePrixHl;

export function ProjectionPrix({ coin, profil, positions, parAdresse, attente }: {
  coin: string;
  profil?: ProfilPrixHl;
  positions?: ArchivePositionsHl;
  parAdresse: boolean;
  attente: boolean;
}) {
  const active = useStore(profilPrixHlStore, s => s.projection);
  const projeter = profilPrixHlStore.getState().projeter;
  useStore(marketStore, m => m.exchange + ":" + m.symbol);
  useStore(replayStore, r => r.slot === 0 && (r.active || r.identityTransition));
  const autorise = compatiblePrixHl(coin);
  const cible = useMemo(() => {
    const profilActuel = positions ? seuils(coin, positions)
      : profil?.total ? { ...profil, mode: "executions" as const } : null;
    return profilActuel && autorise ? { ...profilActuel, parAdresse } : null;
  }, [coin, profil, positions, autorise, parAdresse]);

  // Pendant une requête, retirer le tracé dès le changement de filtre. Après
  // fermeture de FUT, garder le dernier profil volontairement affiché.
  const derniere = useRef<ProjectionPrixHl | null>(null);
  const reprendre = useRef(premiereProjection);
  useEffect(() => {
    const visible = profilPrixHlStore.getState().projection;
    if (!(reprendre.current || (visible && visible === derniere.current))) return;
    premiereProjection = false;
    reprendre.current = attente && autorise;
    derniere.current = cible;
    if (visible !== cible) projeter(cible);
  }, [cible, attente, autorise, projeter]);

  if (!active && !profil?.total && !positions?.niveaux.length) return null;
  return <div className="fut-projection">
    {cible && active !== cible && (
      <Bouton variante="primaire" onClick={() => { derniere.current = cible; projeter(cible); }}>
        {active ? "Actualiser le profil" : "Afficher sur le graphique"}
      </Bouton>
    )}
    {active && <>
      <Bouton variante="primaire" onClick={reduire}>Voir le graphique</Bouton>
      <Bouton onClick={() => projeter(null)}>Masquer le profil</Bouton>
    </>}
    {!autorise && <span>Choisissez un graphique {coin} coté en dollars, hors replay, pour afficher ce profil.</span>}
  </div>;
}

export function LiquidationsParPrix({ profil }: { profil: ProfilPrixHl }) {
  const [detail, choisir] = useState<ColonneHl>();
  if (!profil.total) return <Vide>Aucune liquidation archivée dans cette sélection. La couverture peut être incomplète.</Vide>;
  const colonnes = colonnesExecutions(profil.niveaux);
  return <>
    <Bilan chiffres={bilanPrix(profil)} />
    <FuturesHlCourbe axe="executions" colonnes={colonnes} detail={choisir} suivre={detail ? choisir : undefined} />
    {detail && <>
      <Bouton onClick={() => choisir(undefined)}>Fermer le détail des prix</Bouton>
      <ul className="fut-lignes" aria-label="Prix exécutés dans la tranche choisie">
        {detail.niveaux.map(n => (
          <li key={n.sens} className="fut-identite">
            <strong className={n.sens === "long" ? "text-up" : "text-down"}>{n.sens === "long" ? "Long" : "Short"}</strong>
            <span>{n.nombre.toLocaleString("fr-FR")} × {n.prixMin === n.prixMax ? "$" + n.prixMin
              : "$" + n.prixMin + " – $" + n.prixMax}</span>
            <strong>{formatUsd(n.usd)}</strong>
          </li>
        ))}
      </ul>
    </>}
    <NoteSource>
      Montants au prix d’exécution. Une liquidation peut générer plusieurs exécutions.
      Chaque colonne correspond à une tranche de prix observés.
    </NoteSource>
  </>;
}
