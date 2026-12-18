import type { PointMouvementAttendu } from "../../data/mouvementAttendu";
import type { Skew25d } from "../../data/skew";
import { formatPourcentage } from "../../lib/format";
import { formatUsdExact } from "./format";

function ecartVolatilite(skew: Skew25d | null) {
  if (!skew) return "Comparaison à sensibilité similaire (25Δ) indisponible.";
  const ecart = Math.abs(skew.rr25);
  if (ecart < .005) return "À sensibilité comparable (25Δ), les deux volatilités sont identiques à 0,01 point près.";
  const [cote, autre] = skew.rr25 > 0 ? ["calls", "puts"] : ["puts", "calls"];
  const points = ecart.toFixed(2);
  return <>À sensibilité comparable (25Δ), la volatilité implicite des <b>{cote}</b> dépasse celle des {autre} de <b>{points} {Number(points) < 2 ? "point" : "points"}</b>.</>;
}

/** Reprend le straddle de Term IV, centré sur le forward de l’échéance choisie. */
export function LectureSmile({ mouvement: m, skew }: { mouvement: PointMouvementAttendu | undefined; skew: Skew25d | null }) {
  return (
    <section className="omon-lecture" aria-label="Lecture de l’échéance sélectionnée">
      {m && m.straddlePct !== null && m.straddleUsd !== null ? <>
        <div className="omon-amplitude">
          <h3>Amplitude implicite</h3>
          <strong>±{formatPourcentage(m.straddlePct, 2)}</strong>
          <span>±{formatUsdExact(m.straddleUsd)}</span>
        </div>
        <div className="omon-intervalle">
          <span>{formatUsdExact(m.borneBasse)}</span>
          <span>Terme <b>{formatUsdExact(m.forward)}</b></span>
          <span>{formatUsdExact(m.borneHaute)}</span>
        </div>
        <p>Les primes du call et du put à {formatUsdExact(m.strikeAtm)} donnent cet écart, sans prédire la direction.</p>
      </> : <p>Amplitude indisponible. Il faut un prix à terme et les deux primes au prix d’exercice le plus proche.</p>}
      {m?.bruitee && <p className="text-warn">Moins de 48 h avant expiration. Cette estimation est plus incertaine.</p>}
      <p>{ecartVolatilite(skew)}</p>
      {skew && (
        <details className="omon-aide">
          <summary>Voir les deux options comparées</summary>
          <p>Pour un petit mouvement du cours, les primes varient d’un montant proche en sens opposé. Les prix d’exercice peuvent différer. L’écart est calculé avant arrondi.</p>
          <p><b>Put · droit de vendre à {formatUsdExact(skew.strikePut)}</b> · volatilité {formatPourcentage(skew.ivPut)}</p>
          <p><b>Call · droit d’acheter à {formatUsdExact(skew.strikeCall)}</b> · volatilité {formatPourcentage(skew.ivCall)}</p>
        </details>
      )}
    </section>
  );
}
