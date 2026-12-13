import { useEffect, useRef, useState } from "react";
import { bilanAlertes, HORIZONS, TAILLE_PAGE } from "../data/bilanAlertes";
import type { DeclenchementEnrichi } from "../data/decisionDossier";
import { formatDateHeure, formatPct } from "../lib/format";
import { Bouton } from "./ui";
import "./alert-intelligence.css";

type Journal = readonly DeclenchementEnrichi[];
type Bilan = Awaited<ReturnType<typeof bilanAlertes>>;
interface Analyse {
  journal: Journal;
  page: number;
  bilan?: Bilan;
  echec?: boolean;
}

const prix = new Intl.NumberFormat("fr-FR", { maximumSignificantDigits: 9 });

function Variation({ valeur }: { valeur: number | null }) {
  return <strong className={valeur === null || valeur === 0 ? "text-text" : valeur > 0 ? "text-up" : "text-down"}>
    {formatPct(valeur)}
  </strong>;
}

function Resultats({ bilan }: { bilan: Bilan }) {
  return <>
    <p role="status">Variation médiane · {formatDateHeure(bilan.instant)}</p>
    <div className="bilan-valeurs">
      {bilan.synthese.map((s, i) => <div key={i}>
        <span>+{HORIZONS[i]} h</span>
        <Variation valeur={s.mediane} />
        <span>{s.nombre} / {bilan.lignes.length} mesurés</span>
      </div>)}
    </div>
    <p>Depuis le dernier prix enregistré par l’alerte, parfois antérieur au déclenchement.
      Clôture de la minute à l’échéance ou juste avant, sur la même place.</p>
    <div className="bilan-lignes">
      {bilan.lignes.map(({ alerte, reference, mesures, motif }, i) => (
        <article key={i}>
          <header>
            <strong>{reference ? reference.symbol + " · " + reference.source : motif}</strong>
            <span>{formatDateHeure(alerte.ts)}</span>
          </header>
          <p>{alerte.message}</p>
          {reference && <>
            <p>Dernier prix enregistré · {prix.format(reference.prix)}</p>
            <div className="bilan-valeurs">
              {mesures.map((m, j) => <div key={j}>
                <span>+{HORIZONS[j]} h</span>
                {typeof m === "string" ? <span>{m}</span> : <>
                  <Variation valeur={m.variation} />
                  <span>{prix.format(m.prix)}</span>
                  <span>{formatDateHeure(m.fin)}</span>
                </>}
              </div>)}
            </div>
          </>}
        </article>
      ))}
    </div>
    <p>Chaque déclenchement mesuré sur cette page compte une fois par horizon.
      Les variations suivent le marché, quel que soit le sens de l’alerte.</p>
  </>;
}

export default function AlertIntelligence({ journal }: { journal: Journal }) {
  const [analyse, afficher] = useState<Analyse | null>(null);
  const requete = useRef<AbortController | null>(null);
  useEffect(() => () => requete.current?.abort(), [journal]);
  // Une entrée ajoutée pendant la lecture décale les pages. Ne jamais lui
  // attribuer les chiffres de la page précédente ni relancer sans un clic.
  const courant = analyse?.journal === journal ? analyse : null;
  const page = courant?.page ?? 0;
  const pages = Math.ceil(journal.length / TAILLE_PAGE);
  const enCours = courant && !courant.bilan && !courant.echec;

  async function lancer(numero: number) {
    requete.current?.abort();
    const ctrl = new AbortController();
    requete.current = ctrl;
    const depart = numero * TAILLE_PAGE;
    afficher({ journal, page: numero });
    try {
      const bilan = await bilanAlertes(journal.slice(depart, depart + TAILLE_PAGE), Date.now(), ctrl.signal);
      if (!ctrl.signal.aborted) afficher({ journal, page: numero, bilan });
    } catch {
      if (!ctrl.signal.aborted) afficher({ journal, page: numero, echec: true });
    }
  }

  return <section className="bilan-alertes" aria-label="Alert Intelligence">
    <header>
      <h3>Alert Intelligence</h3>
      {enCours ? <Bouton onClick={() => { requete.current?.abort(); afficher(null); }}>Annuler</Bouton>
        : <Bouton variante="primaire" onClick={() => void lancer(page)}>
          {courant ? "Actualiser le bilan" : "Analyser les alertes"}
        </Bouton>}
    </header>
    {!courant && <p>Marché à +1 h, +4 h et +24 h après les déclenchements{pages > 1 && " · par pages de " + TAILLE_PAGE}.</p>}
    {analyse && !courant && <p role="status">Journal mis à jour. Relancez l’analyse.</p>}
    {enCours && <p role="status">Lecture des clôtures…</p>}
    {courant?.echec && <p role="alert">Bilan indisponible. Réessayez plus tard.</p>}
    {courant && pages > 1 && <div className="bilan-pages">
      <Bouton aria-label="Page précédente du bilan" disabled={!!enCours || page === 0} onClick={() => void lancer(page - 1)}>←</Bouton>
      Page {page + 1} / {pages}
      <Bouton aria-label="Page suivante du bilan" disabled={!!enCours || page + 1 >= pages} onClick={() => void lancer(page + 1)}>→</Bouton>
    </div>}
    {courant?.bilan && <Resultats bilan={courant.bilan} />}
  </section>;
}
