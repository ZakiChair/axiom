import { useEffect, useRef, useState } from "react";
import { grilleLab, raisonRefusLab, REFERENCE_LAB, type AxeLab, type StatsLab } from "../data/strategyLab";
import { formatPct } from "../lib/format";
import type { ReponseLab, RequeteLab, WorkerRequest } from "../workers/backtest.worker";
import { BarreProgression, Bouton, ErreurBloc, NoteSource, Select, TitreSection } from "./ui";

interface Props {
  base: WorkerRequest;
  reference: StatsLab;
}

function nombre(v: number) {
  return String(Number(v.toPrecision(8)));
}

function ton(pct: number) {
  return pct > 0 ? "text-up" : pct < 0 ? "text-down" : "text-text-dim";
}

export function StrategyLab({ base, reference, perime }: Props & { perime: boolean }) {
  const [axe, setAxe] = useState<AxeLab>(base.strat.targetPct && !base.strat.stopPct && !base.strat.stopAtr ? "objectif" : "stop");
  const [surcout, setSurcout] = useState(0.05);
  return (
    <section aria-label="Strategy Lab" className="space-y-2 rounded-lg border border-border bg-bg p-2 text-[11px] tabular-nums">
      <TitreSection>Strategy Lab</TitreSection>
      {perime ? <NoteSource>Relancez le backtest après modification des réglages pour tester les scénarios.</NoteSource> : <>
        <div className="flex flex-wrap items-end gap-2 text-text-dim">
          <label className="min-w-0">Paramètre à tester
            <Select className="mt-1 block" value={axe} onChange={e => setAxe(e.target.value as AxeLab)}>
              <option value="stop">{base.strat.stopAtr ? "Stop ATR" : "Stop %"}</option>
              <option value="objectif">Objectif %</option>
            </Select>
          </label>
          <label className="min-w-0">Surcoût par côté
            <Select className="mt-1 block" value={surcout} onChange={e => setSurcout(Number(e.target.value))}>
              {[0.01, 0.05, 0.1].map(v => <option key={v} value={v}>+{nombre(v)} pt</option>)}
            </Select>
          </label>
        </div>
        <Simulation key={axe + surcout} base={base} reference={reference} axe={axe} surcout={surcout} />
      </>}
    </section>
  );
}

/** Une instance par couple d'hypothèses et par run. Changer de paramètres,
 * fermer BT ou lancer un autre backtest détruit le worker et ses résultats. */
function Simulation({ base, reference, axe, surcout }: Props & { axe: AxeLab; surcout: number }) {
  const travail = useRef<Worker | null>(null);
  const delai = useRef<number | undefined>(undefined);
  const [progres, setProgres] = useState<number | null>(null);
  const [stats, setStats] = useState<StatsLab[]>([]);
  const [selection, setSelection] = useState(REFERENCE_LAB);
  const [erreur, setErreur] = useState<string | null>(null);
  function arreter() {
    travail.current?.terminate();
    travail.current = null;
    window.clearTimeout(delai.current);
  }
  useEffect(() => arreter, []);

  const refus = raisonRefusLab(base, axe, surcout);
  if (refus) return <ErreurBloc>{refus}</ErreurBloc>;
  const grille = grilleLab(base, axe, surcout);
  const atr = axe === "stop" ? base.strat.stopAtr : undefined;
  const libelle = axe === "objectif" ? "Objectif" : atr ? "Stop ATR" : "Stop";
  const niveau = (v?: number) => v === undefined ? "Aucun" : nombre(v) + (atr ? "×" : "%");
  const courant = grille[selection]!;
  const detail = stats[selection];
  const enCours = progres !== null && progres < grille.length;

  function terminer(message: string) {
    arreter();
    setErreur(message);
    setProgres(null);
  }
  function lancer() {
    if (travail.current) return;
    setProgres(0);
    setStats([]);
    setSelection(REFERENCE_LAB);
    setErreur(null);
    try {
      const worker = new Worker(new URL("../workers/backtest.worker.ts", import.meta.url), { type: "module" });
      travail.current = worker;
      const recus: StatsLab[] = [];
      worker.onmessage = ({ data }: MessageEvent<ReponseLab>) => {
        if (travail.current !== worker) return;
        if (data.type === "erreurLab") return terminer(data.message);
        recus.push(data.stats);
        setProgres(recus.length);
        if (recus.length === grille.length) {
          arreter();
          const centre = recus[REFERENCE_LAB]!;
          if (centre.nbTrades !== reference.nbTrades || centre.pnlTotalPct !== reference.pnlTotalPct ||
            centre.maxDrawdownPct !== reference.maxDrawdownPct) {
            return terminer("Le scénario central diffère du backtest. Relancez le backtest avant de comparer.");
          }
          setStats(recus);
        }
      };
      worker.onerror = () => {
        if (travail.current === worker) terminer("Calcul des scénarios interrompu. Réessayez.");
      };
      delai.current = window.setTimeout(() => terminer("Limite de 60 s atteinte. Essayez une plage plus courte."), 60_000);
      worker.postMessage({ type: "lab", base, axe, surcout } satisfies RequeteLab);
    } catch {
      terminer("Impossible de démarrer le calcul des scénarios.");
    }
  }

  return <>
    <p className="text-text-dim">
      {libelle}{atr && " (" + atr.length + ")"} · {[0, 3, 6].map(i => niveau(grille[i]!.valeur)).join(" / ")}.
      {" "}Frais {nombre(base.params.fraisPct)}% et slippage {nombre(base.params.slippagePct)}% par côté.
      {" "}Le surcoût s’applique séparément à chacun.
      {axe === "stop" && base.strat.risquePct && grille[REFERENCE_LAB]?.valeur !== undefined
        ? " La taille dépend de la distance au stop." : null}
    </p>
    <div className="flex flex-wrap items-center gap-2">
      {enCours
        ? <Bouton variante="danger" onClick={() => { arreter(); setProgres(null); }}>Annuler les scénarios</Bouton>
        : <Bouton variante="primaire" onClick={lancer}>Tester les 9 scénarios</Bouton>}
      <span role="status" className="text-text-dim">{progres !== null && `${progres} / ${grille.length} scénarios`}</span>
    </div>
    {enCours && <BarreProgression fraction={progres / grille.length} ariaLabel="Calcul des scénarios" />}
    {erreur && <ErreurBloc>{erreur}</ErreurBloc>}
    {detail && <>
      <div className="grid grid-cols-[minmax(0,0.85fr)_repeat(3,minmax(0,1fr))] items-center gap-1 text-center text-text-dim [overflow-wrap:anywhere]">
        <span className="text-left">{libelle}</span>
        <span>+ Frais</span><span>Coûts initiaux</span><span>+ Slippage</span>
        {stats.map((s, i) => {
          const v = niveau(grille[i]!.valeur);
          const contexte = [libelle, v, ["frais majorés", "coûts initiaux", "slippage majoré"][i % 3],
            s.nbTrades ? formatPct(s.pnlTotalPct) : "Aucun trade", i === REFERENCE_LAB ? "référence" : ""].join(" ");
          return <LigneScenario key={i} i={i} niveau={v} contexte={contexte} stats={s} actif={i === selection} choisir={() => setSelection(i)} />;
        })}
      </div>
      <div aria-live="polite" className="space-y-1 rounded-md border border-border bg-surface p-2 [overflow-wrap:anywhere]">
        <p className="font-medium">Scénario {selection + 1}{selection === REFERENCE_LAB ? " · Référence" : ""} · {libelle} {niveau(courant.valeur)}</p>
        <p className="text-text-dim">Frais {nombre(courant.params.fraisPct)}% · Slippage {nombre(courant.params.slippagePct)}%</p>
        {detail.nbTrades === 0 ? <p>Aucun trade sur cette période.</p> : <>
          <p>Rendement net <strong className={ton(detail.pnlTotalPct)}>{formatPct(detail.pnlTotalPct)}</strong>
            {" "}· Repli maximal {formatPct(detail.maxDrawdownPct, 2, { signe: false })} · {detail.nbTrades} trade{detail.nbTrades > 1 && "s"}</p>
          {selection !== REFERENCE_LAB && reference.nbTrades > 0 && <p>Écart à la référence · {(detail.pnlTotalPct - reference.pnlTotalPct).toFixed(2)} pt</p>}
        </>}
      </div>
    </>}
    <NoteSource>Rendement net sur les mêmes bougies, au centre la référence. Simulation en mémoire, sans validation hors échantillon ni modification de l’historique.</NoteSource>
  </>;
}

function LigneScenario({ i, niveau, contexte, stats, actif, choisir }: {
  i: number; niveau: string; contexte: string; stats: StatsLab; actif: boolean; choisir: () => void;
}) {
  return <>
    {i % 3 === 0 && <span className="text-left font-medium text-text">{niveau}</span>}
    <button type="button" onClick={choisir} aria-label={`Scénario ${i + 1}`} aria-description={contexte} aria-pressed={actif}
      className={`min-h-11 rounded-md border py-1 font-medium transition hover:border-accent ${actif ? "border-accent ring-1 ring-accent" : "border-border"} ${ton(stats.pnlTotalPct)} ${stats.pnlTotalPct > 0 ? "bg-up/10" : stats.pnlTotalPct < 0 ? "bg-down/10" : "bg-surface"}`}>
      {stats.nbTrades ? formatPct(stats.pnlTotalPct) : "Aucun trade"}
    </button>
  </>;
}
