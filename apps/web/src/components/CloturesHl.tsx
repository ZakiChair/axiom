import { useMemo, useState, type PointerEvent } from "react";
import { lireCloturesHl, type ReleveCloturesHl, type TrancheCloturesHl } from "../data/cloturesHl";
import { formatDateHeure, formatHeure, formatHeureMinute, formatUsd } from "../lib/format";
import { useLecture } from "./FuturesHlLecture";
import "./CloturesHl.css";

// La fenêtre LIQ et le panneau du graphe peuvent demander simultanément la même
// heure. Un seul relevé par actif, annulé dès que son dernier lecteur se retire.
const cache = new Map<string, ReleveCloturesHl>();
const enCours = new Map<string, {
  requete: Promise<ReleveCloturesHl>; controle: AbortController; lecteurs: number;
}>();

function enMemoire(base: string) {
  const r = cache.get(base);
  return r && Date.now() - r.fin < 60_000 ? r : undefined;
}

function demander(base: string, signal: AbortSignal) {
  let appel = enCours.get(base);
  if (!appel) {
    const controle = new AbortController();
    const requete = lireCloturesHl(base, controle.signal).then(r => {
      if (!controle.signal.aborted) {
        cache.delete(base);
        cache.set(base, r);
        if (cache.size > 8) cache.delete(cache.keys().next().value!);
      }
      return r;
    }).finally(() => {
      if (enCours.get(base)?.controle === controle) enCours.delete(base);
    });
    appel = { requete, controle, lecteurs: 0 };
    enCours.set(base, appel);
  }
  const partage = appel;
  partage.lecteurs++;
  signal.addEventListener("abort", () => {
    if (--partage.lecteurs === 0 && enCours.get(base) === partage) {
      enCours.delete(base);
      partage.controle.abort();
    }
  }, { once: true });
  return partage.requete;
}

function Histogramme({ tranches }: { tranches: TrancheCloturesHl[] }) {
  const [choix, choisir] = useState<number | null>(null);
  let pic = 0, max = 0;
  for (const [i, t] of tranches.entries()) {
    const p = tranches[pic]!;
    if (t.longUsd + t.shortUsd > p.longUsd + p.shortUsd) pic = i;
    max = Math.max(max, t.longUsd, t.shortUsd);
  }
  if (!max) return <p className="clh-vide">Aucune clôture observée sur ces comptes.</p>;
  const index = choix ?? pic;
  const active = tranches[index]!;
  const n = tranches.length;
  const hauteur = (usd: number) => usd > 0 ? "max(1px, " + (usd * 49 / max) + "%)" : 0;
  const pointer = (e: PointerEvent<HTMLDivElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    choisir(Math.max(0, Math.min(n - 1, Math.floor(n * (e.clientX - left) / width))));
  };
  const heures = formatHeure(active.debut) + " – " + formatHeure(active.fin);
  return (
    <>
      <div className="clh-graphe" tabIndex={0} role="slider" aria-label="Clôtures par minute"
        aria-valuemin={1} aria-valuemax={n} aria-valuenow={index + 1}
        aria-valuetext={heures + ", shorts " + formatUsd(active.shortUsd) + ", longs " + formatUsd(active.longUsd)}
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); pointer(e); }}
        onPointerMove={e => { if (e.pointerType === "mouse" || e.buttons) pointer(e); }}
        onKeyDown={e => {
          switch (e.key) {
            case "Home": choisir(0); break;
            case "End": choisir(n - 1); break;
            case "ArrowUp": case "ArrowRight": choisir(Math.min(n - 1, index + 1)); break;
            case "ArrowDown": case "ArrowLeft": choisir(Math.max(0, index - 1)); break;
            default: return;
          }
          e.preventDefault();
          e.stopPropagation();
        }}>
        {tranches.map((t, i) => (
          <div key={t.debut} aria-hidden data-selection={index === i}>
            <i style={{ height: hauteur(t.shortUsd) }} />
            <i style={{ height: hauteur(t.longUsd) }} />
          </div>
        ))}
      </div>
      <div className="clh-axe">
        <span>{formatHeureMinute(tranches[0]!.debut)}</span><span>Par minute · heure locale</span>
        <span>{formatHeureMinute(tranches[n - 1]!.fin)}</span>
      </div>
      <div className="clh-selection">
        <span>{heures}</span>
        <span className="text-up">▲ <span className="sr-only">Shorts </span>{formatUsd(active.shortUsd)}</span>
        <span className="text-down">▼ <span className="sr-only">Longs </span>{formatUsd(active.longUsd)}</span>
      </div>
    </>
  );
}

function Totaux({ releve: r }: { releve?: ReleveCloturesHl }) {
  return (
    <div className="clh-totaux">
      <div>
        <b><span className="text-up">▲</span> Shorts clôturés</b>
        <strong className="text-up">{formatUsd(r?.shortUsd)}</strong>
        {r && <span>{r.nbShort} rachat{r.nbShort > 1 && "s"}</span>}
      </div>
      <div>
        <b><span className="text-down">▼</span> Longs clôturés</b>
        <strong className="text-down">{formatUsd(r?.longUsd)}</strong>
        {r && <span>{r.nbLong} vente{r.nbLong > 1 && "s"}</span>}
      </div>
    </div>
  );
}

export function BilanCloturesHl({ releve: r }: { releve: ReleveCloturesHl }) {
  if (!r.comptesLus) return <><Totaux /><p className="clh-vide">Aucun compte à observer sur les échanges récents.</p></>;
  const alertes = [
    r.comptesLus < r.comptesDemandes && "comptes indisponibles",
    r.limite && "quota atteint", r.tronque && "historique tronqué",
  ].filter(Boolean);
  return (
    <>
      {alertes.length > 0 && <p role="status" className="text-warn">Relevé incomplet · {alertes.join(" · ")}</p>}
      <Totaux releve={r} />
      <Histogramme key={r.fin} tranches={r.tranches} />
      <p className="clh-note">Échantillon partiel et variable. Montant de la dernière exécution qui ferme chaque position, hors liquidations signalées.</p>
    </>
  );
}

interface Props { base: string; fermer: () => void }

function Lecture({ base, fermer }: Props) {
  const [memo] = useState(() => enMemoire(base));
  const [revision, actualiser] = useState(0);
  const charger = useMemo(() => (signal: AbortSignal) => demander(base, signal), [base]);
  const reprise = revision === 0 && memo;
  const etat = useLecture(reprise ? null : charger, revision);
  const r = reprise || etat?.valeur;
  const chargement = !reprise && etat?.revision !== revision;
  return (
    <section className="clotures-hl" aria-label="Clôtures Hyperliquid" aria-busy={chargement}>
      <div className="clh-entete">
        <div>
          <h3>Clôtures · {r?.coin ?? base} {r && <time dateTime={new Date(r.fin).toISOString()}>{formatDateHeure(r.fin)}</time>}</h3>
          <span>Hyperliquid · 1 h{r && r.comptesDemandes > 0 && <> · {r.comptesLus} compte{r.comptesLus > 1 && "s"}</>}</span>
        </div>
        <button type="button" title="Actualiser les clôtures" aria-label="Actualiser les clôtures"
          disabled={chargement} onClick={() => actualiser(n => n + 1)}>↻</button>
        <button type="button" title="Fermer les clôtures" aria-label="Fermer les clôtures" onClick={fermer}>×</button>
      </div>
      {!chargement && r ? <BilanCloturesHl releve={r} /> : <>
        <Totaux />
        {chargement ? <p className="clh-vide" role="status">Lecture des clôtures…</p>
          : <p className="clh-vide text-warn" role="alert">{etat?.erreur}</p>}
      </>}
    </section>
  );
}

/** L’identité du marché remet à zéro sélection, requête et précédent résultat. */
export default function CloturesHl(props: Props) {
  return <Lecture key={props.base} {...props} />;
}
