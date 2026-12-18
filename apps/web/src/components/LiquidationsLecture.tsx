import { useMemo, useState, type PointerEvent } from "react";
import type { LiqEvent } from "../chart/liquidationMarkers";
import {
  formatDateCourte, formatDateHeure, formatHeure, formatHeureMinute,
  formatPourcentage, formatPrice, formatUsd,
} from "../lib/format";
import { bucketsPrix, type BucketTemporel, type StatsLiquidations } from "./liquidationsWindow.util";
import { SegmenteCompact } from "./ui";

const AXES = [{ id: "temps", label: "Par période" }, { id: "prix", label: "Par prix" }] as const;

/** Une petite variation de prix peut être inférieure à la précision standard du marché. */
export function prixLiq(prix: number) {
  if (prix === 0) return "0";
  if (prix > 0 && prix < 1) return prix.toLocaleString("en-US", { maximumSignificantDigits: 10 });
  if (prix >= 1 && Math.abs(prix - Math.round(prix * 100) / 100) > 1e-9) {
    return prix.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 9 });
  }
  return formatPrice(prix);
}

type Serie = {
  events: LiqEvent[];
  buckets: BucketTemporel[];
  fin: number;
};

/** Les deux moitiés ont la même échelle en USD. Le bas indique les ventes
 * forcées, pas des montants de liquidation négatifs. Le point initial est
 * la tranche où le montant cumulé des deux côtés est le plus important. */
function Histogramme({ events, buckets, fin }: Serie) {
  const [axe, setAxe] = useState<"temps" | "prix">("temps");
  const [choix, choisir] = useState<number | null>(null);
  const parPrix = axe === "prix";
  const tranches = useMemo(() => parPrix
    ? bucketsPrix(events, buckets.length)
    : buckets.map((b, i) => ({ ...b, min: b.t, max: buckets[i + 1]?.t ?? fin })),
  [parPrix, buckets, events, fin]);
  const n = tranches.length;
  const maxi = Math.max(...tranches.map(t => Math.max(t.longUsd, t.shortUsd)));
  const total = (i: number) => tranches[i]!.longUsd + tranches[i]!.shortUsd;
  let pic = 0;
  for (let i = 1; i < n; i++) if (total(i) > total(pic)) pic = i;
  const index = choix === null ? pic : Math.min(choix, n - 1);
  const selection = tranches[index];

  const pointer = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    choisir(Math.max(0, Math.min(n - 1, Math.floor((e.clientX - rect.left) / rect.width * n))));
  };
  const span = fin - (buckets[0]?.t ?? fin);
  const date = span > 3_600_000 ? formatDateHeure : formatHeure;
  const graduation = parPrix ? prixLiq : span > 86_400_000 ? formatDateCourte : span <= 300_000 ? formatHeure : formatHeureMinute;
  const borne = parPrix ? prixLiq : date;
  const intervalle = selection && (selection.min === selection.max
    ? borne(selection.min) : borne(selection.min) + " – " + borne(selection.max));
  const libelle = parPrix ? "Prix publiés en USD" : "Heure locale";
  const description = selection && (total(index) > 0
    ? `Shorts ${formatUsd(selection.shortUsd)}, longs ${formatUsd(selection.longUsd)}`
    : "Aucune observation");

  return (
    <section className="liq-graphe" aria-label="Répartition des liquidations">
      <div className="liq-flex">
        <SegmenteCompact options={AXES} actif={axe}
          onChange={a => { setAxe(a); choisir(null); }} ariaLabel="Répartir les liquidations" />
        <span className="text-text-dim">{libelle}</span>
      </div>
      {selection && maxi > 0 ? (
        <>
          <div className="liq-reperes">
            <div className="liq-echelle" aria-hidden>
              <span className="text-up">{formatUsd(maxi)}</span><span>0</span>
              <span className="text-down">{formatUsd(maxi)}</span>
            </div>
            <div role="slider" tabIndex={0} aria-label={libelle}
              aria-valuemin={1} aria-valuemax={n} aria-valuenow={index + 1}
              aria-valuetext={`${intervalle}, ${description}`}
              className="liq-histogramme"
              onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); pointer(e); }}
              onPointerMove={e => { if (e.pointerType === "mouse" || e.buttons) pointer(e); }}
              onKeyDown={e => {
                switch (e.key) {
                  case "Home": choisir(0); break;
                  case "End": choisir(n - 1); break;
                  case "ArrowLeft": case "ArrowDown": choisir(Math.max(0, index - 1)); break;
                  case "ArrowRight": case "ArrowUp": choisir(Math.min(n - 1, index + 1)); break;
                  case "Escape": choisir(null); break;
                  default: return;
                }
                e.preventDefault();
                e.stopPropagation();
              }}>
              {tranches.map((b, i) => (
                <div key={i} data-selection={i === index} aria-hidden>
                  <i style={{ height: 50 * b.shortUsd / maxi + "%" }} />
                  <i style={{ height: 50 * b.longUsd / maxi + "%" }} />
                </div>
              ))}
            </div>
            <div className="liq-abscisses" data-prix={parPrix} aria-hidden>
              {n > 1 && <span>{graduation(tranches[0]!.min)}</span>}
              {n > 2 && <span>{graduation((tranches[0]!.min + tranches[n - 1]!.max) / 2)}</span>}
              <span>{graduation(tranches[n - 1]!.max)}</span>
            </div>
          </div>
          <div className="liq-lecture">
            <button type="button" aria-pressed={choix === null} onClick={() => choisir(null)}
              title="Revenir à la tranche au montant cumulé le plus élevé">Pic</button>
            <span>{intervalle}</span>
            {total(index) > 0 ? (
              <div>
                <span className="text-up">↑ Shorts <b>{formatUsd(selection.shortUsd)}</b></span>
                <span className="text-down">↓ Longs <b>{formatUsd(selection.longUsd)}</b></span>
              </div>
            ) : <div>Aucune observation</div>}
          </div>
          {parPrix && <p className="text-text-dim">Bybit et OKX publient le prix de faillite.{n > 1 && " Les tranches de prix excluent leur borne haute."}</p>}
        </>
      ) : <p>Aucun prix disponible pour cette période.</p>}
    </section>
  );
}

/** Bilan partagé par les relevés Live et les instantanés de l’historique. */
export function LiquidationsLecture({ stats, ...serie }: Serie & { stats: StatsLiquidations }) {
  if (stats.partLong === null) return <p>Aucun montant de liquidation enregistré sur la période.</p>;
  const part = stats.partLong * 100;
  return (
    <>
      <div className="liq-bilan">
        <div className="liq-total">
          <strong>{formatUsd(stats.total)}</strong>
          <span>sur {stats.nb} relevé{stats.nb > 1 ? "s" : ""}</span>
          <span>Maximum individuel <b>{formatUsd(stats.maxUsd)}</b></span>
        </div>
        <div className="liq-cotes">
          <div>
            <span><span className="text-down">↓</span> Longs <small>ventes forcées</small></span>
            <strong className="text-down">{formatUsd(stats.longUsd)}</strong>
            <b>{formatPourcentage(part, 1)}</b>
          </div>
          <div>
            <span><span className="text-up">↑</span> Shorts <small>rachats forcés</small></span>
            <strong className="text-up">{formatUsd(stats.shortUsd)}</strong>
            <b>{formatPourcentage(100 - part, 1)}</b>
          </div>
        </div>
        <div className="liq-parts" aria-hidden><div style={{ width: part + "%" }} /></div>
      </div>
      <Histogramme {...serie} />
    </>
  );
}
