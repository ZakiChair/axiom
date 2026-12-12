import { useMemo } from "react";
import { formatPrice } from "../lib/format";
import type { MarketIdentity } from "../store/market";
import { lireReleve } from "./prixRecents";

const date = (ms: number) => new Date(ms).toLocaleString("fr-FR", {
  dateStyle: "short", timeStyle: "short", timeZone: "UTC",
});

export default function ApercuCours({ marche }: { marche: MarketIdentity }) {
  const releve = useMemo(() => lireReleve(marche), [marche.exchange, marche.symbol, marche.timeframe]);
  if (!releve) return null;
  const points = releve.points;
  const debut = points[0]![0];
  const [fin, dernier] = points[points.length - 1]!;
  const prix = points.map(p => p[1]);
  const min = Math.min(...prix);
  const max = Math.max(...prix);
  const trace = points.map(([t, c]) => {
    const x = 4 + 392 * (t - debut) / (fin - debut);
    const y = max === min ? 65 : 119 - 108 * (c - min) / (max - min);
    return x.toFixed(1) + "," + y.toFixed(1);
  }).join(" ");
  return (
    <figure className="chart-history">
      <figcaption>Historique enregistré · hors direct</figcaption>
      <div className="flex items-center justify-between gap-3">
        <strong>{formatPrice(dernier)}</strong>
        <span>{marche.symbol} · {marche.timeframe}</span>
      </div>
      <svg role="img" aria-label={`Cours de clôture, de ${formatPrice(min)} à ${formatPrice(max)}`} viewBox="0 0 400 130">
        <path d="M0 10h400M0 65h400M0 120h400" stroke="var(--border)" />
        <polyline points={trace} stroke="var(--accent)" strokeWidth="2" vectorEffect="non-scaling-stroke"
          strokeLinejoin="round" fill="none" />
      </svg>
      <p>Bougies du {date(debut)} au {date(fin)} UTC</p>
    </figure>
  );
}
