import { Fragment, memo, useMemo, useState } from "react";
import type { TradeResultat } from "@axiom/backtest";
import { formatDateHeure, formatDec, formatPct, formatPrice } from "../lib/format";
import { Bouton, NoteSource, TitreSection } from "./ui";

export const RAISON_LABEL: Record<TradeResultat["raison"], string> = {
  regle: "règle",
  stop: "stop",
  target: "objectif",
  "fin-donnees": "fin",
};

interface PointSortie {
  numero: number;
  trade: TradeResultat;
  brut: number;
  ecart: number | null;
  /** Coordonnées relatives au cadre du tracé, origine en haut à gauche. */
  x: number;
  y: number;
}

/** Le moteur fournit des excursions orientées selon le sens de la position.
 * On compare des variations de prix, avant commissions et funding. Une sortie
 * à l'ouverture peut dépasser les extrêmes des barres détenues, d'où l'écart signé. */
export function analyserSorties(trades: readonly TradeResultat[]) {
  const points: PointSortie[] = [];
  let maxX = 0;
  let maxY = 0;
  let somme = 0;
  let nbComplets = 0;
  trades.forEach((trade, i) => {
    const { prixEntree, prixSortie, maePct, mfePct, pnlPct } = trade;
    if (![prixEntree, prixSortie, maePct, mfePct, pnlPct].every(Number.isFinite)
      || prixEntree <= 0 || prixSortie <= 0 || maePct > 0 || mfePct < 0) return;
    const brut = (prixSortie - prixEntree) / prixEntree * (trade.sens === "long" ? 100 : -100);
    if (!Number.isFinite(brut)) return;
    const ecart = trade.excursionsPartielles ? null : brut - mfePct;
    if (ecart !== null) {
      somme += ecart;
      nbComplets++;
    }
    maxX = Math.max(maxX, -maePct);
    maxY = Math.max(maxY, mfePct);
    points.push({ numero: i + 1, trade, brut, ecart, x: -maePct, y: mfePct });
  });
  // Quatre intervalles réguliers avec un plafond arrondi vers le haut.
  const plafond = (max: number) => {
    if (max === 0) return 1;
    const pas = 4 * 10 ** Math.floor(Math.log10(max / 4));
    return Math.ceil(max / pas) * pas;
  };
  const largeur = plafond(maxX);
  const hauteur = plafond(maxY);
  for (const p of points) {
    p.x /= largeur;
    p.y = 1 - p.y / hauteur;
  }
  return { points, largeur, hauteur, nbComplets, ecartMoyen: nbComplets ? somme / nbComplets : null };
}

/** Un second toucher sur le même emplacement passe au trade superposé suivant. */
export function indiceProche(points: PointSortie[], w: number, h: number, x: number, y: number, actif: number) {
  let retenu = actif;
  let distance = 20;
  for (let i = 1; i <= points.length; i++) {
    const index = (actif + i) % points.length;
    const point = points[index]!;
    const d = Math.hypot(point.x * w - x, point.y * h - y);
    if (d < distance) {
      distance = d;
      retenu = index;
    }
  }
  return retenu;
}

function position(v: number) {
  return `${v * 100}%`;
}

function graduation(v: number) {
  return Number(v.toPrecision(4)).toString();
}

function enPoints(v: number) {
  return `${v > 0 ? "+" : ""}${formatDec(v)} pt`;
}

function ton(v: number) {
  return v > 0 ? "text-up" : v < 0 ? "text-down" : "text-text-dim";
}

function symbole({ x, y, trade, numero }: PointSortie) {
  return <circle key={numero} cx={position(x)} cy={position(y)} r="3.5"
    className={ton(trade.pnlPct)} stroke="currentColor" strokeWidth="1.5"
    fill={trade.excursionsPartielles ? "var(--bg)" : "currentColor"} />;
}

// La sélection seule ne doit pas reconstruire tous les symboles du nuage.
const Nuage = memo(function Nuage({ points }: { points: PointSortie[] }) {
  return <g opacity="0.8">{points.map(symbole)}</g>;
});

export function TradeAnalytics({ trades }: { trades: readonly TradeResultat[] }) {
  const { points, largeur, hauteur, nbComplets, ecartMoyen } = useMemo(() => analyserSorties(trades), [trades]);
  const [choix, selectionner] = useState(0);
  if (!trades.length) return null;
  const index = Math.min(choix, points.length - 1);
  const actif = points[index];
  if (!actif) return <NoteSource>Analyse des sorties indisponible pour ces trades.</NoteSource>;
  const { trade, brut, ecart } = actif;
  const exclus = trades.length - points.length;
  const partiels = points.length - nbComplets;
  const cx = position(actif.x);
  const cy = position(actif.y);
  return (
    <section aria-label="Analyse des sorties" className="space-y-2 rounded-lg border border-border bg-bg p-2 text-[11px] tabular-nums">
      <TitreSection extra={`${points.length} trade${points.length > 1 ? "s" : ""}`}>Analyse des sorties</TitreSection>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-text-dim">↑ Mouvement favorable · MFE (%)</span>
        <span className="flex flex-wrap gap-x-3">
          <span className="text-up">● Gain net</span><span className="text-down">● Perte nette</span>
          <span className="text-text-dim">● Nul</span>
        </span>
      </div>
      <div className="pl-11 pr-6 pt-3 pb-6">
        <svg role="img" aria-label="Excursions des trades" className="block h-40 w-full cursor-crosshair overflow-visible text-[10px]"
          onClick={(e) => {
            const cadre = e.currentTarget.getBoundingClientRect();
            selectionner(indiceProche(points, cadre.width, cadre.height, e.clientX - cadre.left, e.clientY - cadre.top, index));
          }}>
          {[0, 0.25, 0.5, 0.75, 1].map(t => (
            <Fragment key={t}>
              <line x1={position(t)} x2={position(t)} y2="100%" stroke="var(--border)" />
              <line y1={position(1 - t)} y2={position(1 - t)} x2="100%" stroke="var(--border)" />
              <text y={position(1 - t)} dx="-10" dy="3" fill="var(--text-dim)" textAnchor="end">{graduation(t * hauteur)}</text>
              <text x={position(t)} y="100%" dy="18" fill="var(--text-dim)" textAnchor="middle">{graduation(t * largeur)}</text>
            </Fragment>
          ))}
          <g stroke="var(--accent)" strokeDasharray="3 3" opacity="0.7">
            <line y1={cy} x2={cx} y2={cy} />
            <line x1={cx} y1={cy} x2={cx} y2="100%" />
          </g>
          <Nuage points={points} />
          {symbole(actif)}
          <circle cx={cx} cy={cy} r="7" stroke="var(--accent)" strokeWidth="2" fill="none" />
        </svg>
      </div>
      <p className="text-right text-text-dim">Amplitude défavorable · |MAE| (%) →</p>
      {partiels > 0 && <p className="text-warn">○ {partiels} sortie{partiels > 1 ? "s" : ""} intrabar avec bornes confirmées. Les mouvements réels peuvent être plus amples.</p>}
      {exclus > 0 && <p className="text-warn">{exclus} trade{exclus > 1 ? "s exclus" : " exclu"} pour données invalides.</p>}
      <div className="rounded-md border border-border bg-surface p-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div aria-live="polite" className="font-medium text-text">Trade n° {actif.numero} · {trade.sens === "long" ? "Long" : "Short"} · {RAISON_LABEL[trade.raison]}</div>
          <div className="flex gap-1">
            <Bouton aria-label="Trade précédent" className="min-h-8 min-w-9 disabled:opacity-40" disabled={index === 0} onClick={() => selectionner(index - 1)}>←</Bouton>
            <Bouton aria-label="Trade suivant" className="min-h-8 min-w-9 disabled:opacity-40" disabled={index + 1 === points.length} onClick={() => selectionner(index + 1)}>→</Bouton>
          </div>
        </div>
        <p className="flex flex-wrap gap-x-2 text-text-dim">
          <span>{formatDateHeure(trade.tempsEntree)} · {formatPrice(trade.prixEntree)}</span>
          <span>→ {formatDateHeure(trade.instantSortieEffectif ?? trade.tempsSortie)} · {formatPrice(trade.prixSortie)}</span>
        </p>
        <div className="my-2 flex flex-wrap gap-x-4 gap-y-1 font-medium">
          <span>MAE {trade.excursionsPartielles && "≤ "}{formatPct(trade.maePct)}</span>
          <span>MFE {trade.excursionsPartielles && "≥ "}{formatPct(trade.mfePct)}</span>
          <span>Sortie brute {formatPct(brut)}</span>
          <span className={ton(trade.pnlPct)}>PnL net {formatPct(trade.pnlPct)}</span>
        </div>
        <p>{ecart === null ? "Écart indisponible pour des excursions partielles." : `Sortie brute − MFE · ${enPoints(ecart)}`}</p>
        <p className="text-text-dim">
          Frais {formatDec(trade.frais)}
          {trade.funding !== undefined && <> · Funding {formatDec(Math.abs(trade.funding))} {trade.funding < 0 ? "crédit" : trade.funding > 0 ? "débit" : ""}</>}
          {" "}en devise de cotation
        </p>
      </div>
      {ecartMoyen !== null && <p>Écart moyen entre sortie brute et MFE · <strong>{enPoints(ecartMoyen)}</strong> sur {nbComplets} trade{nbComplets > 1 ? "s complets" : " complet"}</p>}
      <NoteSource>
        Sélectionnez un point ou utilisez les flèches. Les mouvements sont rapportés au prix d’entrée, dans le sens du trade.
        Les prix incluent le slippage. Le PnL net tient compte des frais et du funding simulé le cas échéant.
        L’écart est en points de pourcentage. Une ouverture en gap peut dépasser le pic observé.
      </NoteSource>
    </section>
  );
}
