import { useState } from "react";
import type { LiquidationBucket } from "../data/coinalyze";
import { formatHeureMinute, formatUsd } from "../lib/format";

const INTERVALLE_MS = 5 * 60_000;

/** Fenêtre d’une heure de données Coinalyze. Les intervalles sans montant
 * rapporté ne sont pas dans le flux. Garder leur place sur l’axe du temps. */
export function LiquidationsDerives({ buckets }: { buckets: LiquidationBucket[] }) {
  const [choix, choisir] = useState<number | null>(null);
  const premier = buckets[0];
  const dernier = buckets.at(-1);
  if (!premier || !dernier) return null;
  let pic = premier, longs = 0, shorts = 0, max = 1;
  for (const b of buckets) {
    if (b.shortUsd + b.longUsd > pic.shortUsd + pic.longUsd) pic = b;
    shorts += b.shortUsd;
    longs += b.longUsd;
    max = Math.max(max, b.shortUsd, b.longUsd);
  }
  const actif = buckets.find(b => b.time === choix) ?? pic;
  const debut = premier.time;
  const duree = dernier.time - debut + INTERVALLE_MS;
  const largeur = 100 * INTERVALLE_MS / duree;
  const trous = duree > buckets.length * INTERVALLE_MS;
  return (
    <div className="px-3 pt-2 text-xs tabular-nums">
      <div className="flex flex-wrap justify-between gap-2">
        <span>▲ Shorts · rachats<strong className="block text-base text-up">{formatUsd(shorts)}</strong></span>
        <span className="text-right">▼ Longs · ventes<strong className="block text-base text-down">{formatUsd(longs)}</strong></span>
      </div>
      <div className="relative my-1 h-24" role="group" aria-label="Montants liquidés par tranche de cinq minutes">
        <div className="absolute inset-x-0 top-1/2 border-t border-text-dim" />
        {buckets.map(b => {
          const heure = formatHeureMinute(b.time);
          return (
            <button type="button" key={b.time} onClick={() => choisir(b === actif ? null : b.time)}
              aria-label={`${heure} · Shorts ${formatUsd(b.shortUsd)} · Longs ${formatUsd(b.longUsd)}`}
              aria-pressed={b === actif}
              className="absolute inset-y-0 rounded-sm hover:bg-accent/10 aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-accent"
              style={{ minWidth: 0, left: ((b.time - debut) / duree * 100) + "%", width: largeur + "%" }}>
              <span className="absolute inset-x-[12%] bottom-1/2 rounded-t-sm bg-up" style={{ height: (b.shortUsd / max * 47) + "%" }} />
              <span className="absolute inset-x-[12%] top-1/2 rounded-b-sm bg-down" style={{ height: (b.longUsd / max * 47) + "%" }} />
            </button>
          );
        })}
      </div>
      <div className="flex justify-between gap-1 text-text-dim">
        <span>{formatHeureMinute(debut)}</span><span>Par 5 min</span>
        <span>{formatHeureMinute(dernier.time + INTERVALLE_MS)}</span>
      </div>
      <div aria-live="polite" className="my-2 rounded bg-surface px-2 py-1.5">
        <div className="flex flex-wrap justify-between gap-x-2 font-medium">
          <span>{actif === pic ? "Pic" : "Sélection"} · {formatHeureMinute(actif.time)} – {formatHeureMinute(actif.time + INTERVALLE_MS)}</span>
          <span>{formatUsd(actif.longUsd + actif.shortUsd)}</span>
        </div>
        <div className="mt-1 flex flex-wrap justify-between gap-x-2">
          <span className="text-up">▲ Shorts {formatUsd(actif.shortUsd)}</span>
          <span className="text-down">▼ Longs {formatUsd(actif.longUsd)}</span>
        </div>
      </div>
      {trous && <p className="mb-2 text-text-dim">Les espaces vides correspondent aux intervalles sans montant rapporté.</p>}
    </div>
  );
}
