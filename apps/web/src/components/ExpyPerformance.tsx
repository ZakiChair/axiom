import { useId, useMemo, useState, type PointerEvent } from "react";
import { rMultiple, type TradeJournal } from "../data/expy";
import { formatDec } from "../lib/format";
import { bilan, couleurR, dateTrade, filtresVides, fmtR, type Filtres } from "./expyJournal";

type Points = ReturnType<typeof bilan>["points"];

export function FiltresJournal({ trades, filtres, modifier }: {
  trades: TradeJournal[]; filtres: Filtres; modifier: (f: Filtres) => void;
}) {
  const [ouverts, ouvrir] = useState(false);
  const id = useId();
  const compteur = Object.values(filtres).filter(Boolean).length;
  const reset = compteur > 0 && <button type="button" onClick={() => modifier(filtresVides)}>Réinitialiser</button>;
  // Une suppression peut retirer la dernière occurrence d'un filtre encore actif.
  const symboles = useMemo(() => [...new Set(trades.map(t => t.symbol).concat(filtres.symbole).filter(Boolean))].sort(),
    [trades, filtres.symbole]);
  const tags = useMemo(() => [...new Set(trades.flatMap(t => t.tags).concat(filtres.tag).filter(Boolean))].sort(),
    [trades, filtres.tag]);
  const champ = (cle: keyof Filtres) => ({
    value: filtres[cle],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      modifier({ ...filtres, [cle]: e.target.value }),
  });
  return <div role="group" aria-label="Filtrer le journal">
    <div className="expy-commandes-filtres">
      <button type="button" aria-controls={id} aria-expanded={ouverts} onClick={() => ouvrir(!ouverts)}>
        Filtres · {compteur}<span aria-hidden="true">{ouverts ? " −" : " +"}</span>
      </button>
      {reset}
    </div>
    <div id={id} className="expy-filtres" data-ouvert={ouverts}>
      <select aria-label="Période" {...champ("jours")}>
        <option value="">Tout l’historique</option>
        {[7, 30, 90, 365].map(n => <option value={n} key={n}>{n} derniers jours</option>)}
      </select>
      <select aria-label="Instrument" {...champ("symbole")}>
        <option value="">Instruments</option>
        {symboles.map(s => <option key={s} value={s} label={s} />)}
      </select>
      <select aria-label="Sens" {...champ("sens")}>
        <option value="">Tous les sens</option><option value="long">Long</option><option value="short">Short</option>
      </select>
      <select aria-label="État" {...champ("etat")}>
        <option value="">Tous les états</option><option value="ouvert">Ouverts</option>
        <option value="ferme">Clôturés</option><option value="gain">Gagnants</option>
        <option value="perte">Perdants</option><option value="neutre">À l’équilibre</option>
        <option value="sansR">Clôturés sans R</option><option value="date">Date invalide</option>
      </select>
      <select aria-label="Tag" {...champ("tag")}>
        <option value="">Tous les tags</option>
        {tags.map(t => <option key={t} value={t}>{t === "paper" ? "PAPER" : t}</option>)}
      </select>
      <input type="search" placeholder="Symbole, note ou tag…" aria-label="Rechercher dans le journal" {...champ("recherche")} />
      {reset}
      {filtres.jours && <small>Jours glissants depuis la clôture, ou depuis l’ouverture pour les trades en cours.</small>}
    </div>
  </div>;
}

/** Les points sont espacés par rang de clôture et la ligne part de zéro.
 * Le même repère normalisé sert à la ligne, au pointeur et au curseur clavier. */
function Courbe({ points }: { points: Points }) {
  const id = useId();
  const n = points.length;
  const [selection, choisir] = useState<{ points: Points; index: number }>();
  const index = selection?.points === points ? selection.index : n - 1;
  const point = points[index]!;
  const { haut, bas, y, x, chemin } = useMemo(() => {
    const haut = points.reduce((max, p) => Math.max(max, p.cumR), 0);
    const bas = points.reduce((min, p) => Math.min(min, p.cumR), 0);
    const y = (r: number) => haut === bas ? 50 : 100 * (haut - r) / (haut - bas);
    const x = (i: number) => 100 * (i + 1) / n;
    const chemin = `M0 ${y(0)} ` + points.map((p, i) => `L${x(i)} ${y(p.cumR)}`).join(" ");
    return { haut, bas, x, y, chemin };
  }, [points, n]);
  const aller = (i: number) => choisir({ points, index: Math.min(n - 1, Math.max(0, i)) });
  const pointer = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    aller(Math.round((e.clientX - rect.left) * n / rect.width) - 1);
  };
  const info = `${point.trade.symbol} · ${dateTrade(point.ts)} · ${fmtR(rMultiple(point.trade))}`;
  const graduations = [haut, bas].filter(v => Math.abs(y(v) - y(0)) > 15);
  return <div className="expy-courbe">
    <div className="expy-ligne">
      <strong>Évolution cumulée</strong>
      <span>Clôture {index + 1} / {n}</span>
    </div>
    <div className="expy-trace" role="slider" tabIndex={0} aria-label="Explorer le cumul en R"
      aria-valuemin={1} aria-valuemax={n} aria-valuenow={index + 1}
      aria-valuetext={`${info}, cumul ${fmtR(point.cumR)}`}
      onPointerDown={pointer} onPointerMove={pointer}
      onKeyDown={e => {
        const cibles: Record<string, number> = { ArrowRight: index + 1, ArrowUp: index + 1, ArrowLeft: index - 1, ArrowDown: index - 1, Home: 0, End: n - 1 };
        const cible = cibles[e.key];
        if (cible === undefined) return;
        e.stopPropagation();
        e.preventDefault();
        aller(cible);
      }}>
      <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity=".23" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity=".02" />
          </linearGradient>
        </defs>
        <path d={`${chemin} L100 100 L0 100 Z`} fill={`url(#${id})`} />
        <path d={chemin} fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      {[0, ...graduations].map(v =>
        <div key={v} className={v === 0 ? "origine" : ""} style={{ top: `${y(v)}%` }}>
          <span>{v === 0 ? "0 R" : formatDec(v, 2)}</span>
        </div>)}
      <i style={{ left: `${x(index)}%` }} />
      <b style={{ left: `${x(index)}%`, top: `${y(point.cumR)}%` }} />
    </div>
    <div className="expy-ligne"><span>{info}</span><strong>Cumul {fmtR(point.cumR)}</strong></div>
  </div>;
}

export function ExpyPerformance({ trades }: { trades: TradeJournal[] }) {
  const { stats, ouverts, sansR, datesInvalides, gains, pertes, neutres, cumul, points, distribution } = useMemo(() => bilan(trades), [trades]);
  const max = Math.max(1, ...distribution.map(b => b.n));
  return <section aria-label="Performance des trades" className="expy-performance">
    <div className="expy-effectifs">
      <strong>{stats.n} en R</strong>
      <span>{ouverts} en cours</span>
      <span>{sansR} clôturé{sansR === 1 ? "" : "s"} sans R</span>
    </div>
    {datesInvalides > 0 && <p className="expy-aide">Dates invalides · {datesInvalides} hors calcul</p>}
    {stats.n === 0 ? <p className="expy-aide">
      {ouverts ? "Clôturez un trade pour afficher ses résultats. " : ""}
      {sansR ? "Le risque initial ou le prix de sortie manque pour calculer un résultat en R." : ""}
    </p> : <>
      <dl className="expy-stats">
        <div><dt>Résultat cumulé</dt><dd style={{ color: couleurR(cumul) }}>{fmtR(cumul)}</dd></div>
        <div><dt>Moyenne par trade</dt><dd>{fmtR(stats.expectancy)}</dd></div>
        <div><dt>Taux de réussite</dt><dd>{formatDec(stats.winRate! * 100, 1)} %</dd></div>
        <div><dt>Profit factor</dt><dd>{stats.profitFactor === null ? "—" : formatDec(stats.profitFactor)}</dd>
          {stats.profitFactor === null && <small>Aucune perte</small>}</div>
      </dl>
      {points.every(p => Number.isFinite(p.cumR)) ? <Courbe points={points} /> : <p>Cumul hors limites.</p>}
      <div className="expy-effectifs">
        <span style={{ color: "var(--up)" }}>{gains} gain{gains === 1 ? "" : "s"}</span>
        <span style={{ color: "var(--down)" }}>{pertes} perte{pertes === 1 ? "" : "s"}</span>
        <span>{neutres} à l’équilibre</span>
      </div>
      <details className="expy-detail">
        <summary>Distribution des R et méthode de calcul</summary>
        <div className="expy-extremes">
          <span>Gain moyen <b>{fmtR(stats.moyGain)}</b></span><span>Perte moyenne <b>{fmtR(stats.moyPerte)}</b></span>
          <span>Meilleur <b>{fmtR(stats.meilleurR)}</b></span><span>Moins bon <b>{fmtR(stats.pireR)}</b></span>
        </div>
        <div className="expy-histogramme">
          {distribution.map(b => <div key={b.label}>
            <span>{b.label}</span><i style={{ width: `${100 * b.n / max}%` }} /><b>{b.n}</b>
          </div>)}
        </div>
        <p>1 R est le risque initial, soit la distance entre entrée et stop initial multipliée par la taille.
          Le résultat brut en R divise la variation de prix par cette distance, avec un signe inversé pour un short.
          Les frais et le financement sont exclus.</p>
        <p>Le cumul additionne les R des clôtures filtrées, dans l’ordre et à intervalles réguliers.
          Il ne représente ni un solde ni un rendement en pourcentage. La moyenne (expectancy) divise le cumul par le nombre de clôtures calculables.</p>
        <p>Le taux de réussite compte les résultats positifs parmi ces clôtures, zéros compris.
          Le profit factor divise les gains cumulés par la valeur absolue des pertes cumulées. Sans perte, ce ratio est indéfini.</p>
      </details>
    </>}
  </section>;
}
