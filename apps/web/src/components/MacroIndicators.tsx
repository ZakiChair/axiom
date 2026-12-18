/** Mesures de liquidité de l’onglet Macro. Le graphe et cet onglet partagent
 * les relevés de capitalisation de macroHistory. Les deux autres sources se
 * rafraîchissent indépendamment des bougies, à l’ouverture et toutes les 15 min.
 */
import { useEffect, useState } from "react";
import { useStore } from "zustand";
import { formatHeureMinute, formatPct, formatUsd } from "../lib/format";
import type { MacroSeries } from "../data/macro";
import { fredM2WeeklyProvider, stablecoinsSupplyProvider } from "../data/macro";
import { fredKeyStore, getFredKey } from "../store/macro";
import { macroHistoryStore, recordGlobalSnapshotNow } from "../store/macroHistory";
import { macroOverlayStore, type MacroOverlayId } from "../store/macro-overlays";

/** Rafraîchissement large (donnée macro basse fréquence). */
const REFRESH_MS = 15 * 60_000; // ~15 min.
/** Fenêtre d'historique récupérée pour les séries (var. + mini-trend). */
const FETCH_WINDOW_MS = 200 * 24 * 60 * 60 * 1000; // ~200 jours.
const JOUR = 86_400_000;

/** Même référence qu’auparavant (dernier point à J−30 ou avant, à défaut
 * le premier disponible). La courbe et le pourcentage couvrent le même intervalle. */
function comparaison(serie: MacroSeries) {
  const fin = serie.at(-1);
  if (!fin) return null;
  let i = 0;
  while (i + 1 < serie.length && serie[i + 1]!.time <= fin.time - 30 * JOUR) i++;
  const debut = serie[i]!;
  const duree = fin.time - debut.time;
  if (duree <= 0 || !Number.isFinite(duree) || !debut.value) return null;
  const pct = ((fin.value - debut.value) / debut.value) * 100;
  if (!Number.isFinite(pct)) return null;
  const periode = duree >= JOUR
    ? (duree / JOUR).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " j"
    : duree >= 3_600_000
      ? (duree / 3_600_000).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " h"
      : Math.max(1, Math.round(duree / 60_000)) + " min";
  const points = serie.slice(i);
  const valeurs = points.map(p => p.value);
  const min = Math.min(...valeurs);
  const amplitude = Math.max(...valeurs) - min;
  const trace = points.map(p => {
    const x = (p.time - debut.time) / duree * 84;
    const y = amplitude ? 22 - 20 * (p.value - min) / amplitude : 12;
    return x.toFixed(1) + "," + y.toFixed(1);
  }).join(" ");
  return { pct, periode, trace };
}

function Measure({ label, description, serie, active, onToggle, error, ouvrirReglages, echelle = 1 }: {
  label: string;
  description: string;
  serie: MacroSeries;
  active: boolean;
  onToggle: () => void;
  error?: string | null;
  ouvrirReglages?: () => void;
  echelle?: number;
}) {
  const fin = serie.at(-1);
  const variation = comparaison(serie);
  return (
    <div className="border-t border-border px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <label className="flex min-h-8 cursor-pointer items-center gap-2 font-semibold">
          <input type="checkbox" checked={active} disabled={!!ouvrirReglages} onChange={onToggle}
            className="h-4 w-4 accent-accent disabled:cursor-not-allowed disabled:opacity-40" />
          {label}
        </label>
        {fin && <span className="text-xs text-text-dim">
          {new Date(fin.time).toLocaleDateString("fr-FR", { timeZone: "UTC", dateStyle: "medium" })}
        </span>}
      </div>
      <p className="text-xs leading-relaxed text-text-dim">{description}</p>
      {ouvrirReglages ? (
        <button type="button" onClick={ouvrirReglages} className="mt-2 text-accent hover:underline">
          Clé FRED — Réglages ⚙
        </button>
      ) : (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
          <strong className="text-lg font-semibold">{formatUsd(fin ? fin.value * echelle : undefined)}</strong>
          {variation ? (
            <span className={`flex flex-wrap items-center gap-2 ${variation.pct > 0 ? "text-up" : variation.pct < 0 ? "text-down" : "text-text-dim"}`}>
              <span>{formatPct(variation.pct)} <span className="text-xs text-text-dim">sur {variation.periode}</span></span>
              <svg width="86" height="24" viewBox="-1 0 86 24" aria-hidden="true">
                <polyline points={variation.trace} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" />
              </svg>
            </span>
          ) : fin && (
            <span className="text-xs text-text-dim">
              {serie.length === 1 ? "Un seul relevé · variation indisponible" : "Variation indisponible"}
            </span>
          )}
        </div>
      )}
      {error && <p className="mt-1 text-xs text-warn">{error}</p>}
    </div>
  );
}

export function MacroIndicators({ onOuvrirReglages }: { onOuvrirReglages: () => void }) {
  const hasKey = useStore(fredKeyStore, (s) => s.hasKey);
  const activeMacros = useStore(macroOverlayStore, (s) => s.enabled);
  const toggleMacro = useStore(macroOverlayStore, (s) => s.toggle);
  const isMacroActive = (id: MacroOverlayId) => activeMacros.includes(id);

  useEffect(() => {
    if (!hasKey && activeMacros.includes("m2")) toggleMacro("m2");
  }, [activeMacros, hasKey, toggleMacro]);

  // Cap. totale crypto : série persistée (échantillonnée par le poller central lancé
  // depuis main.tsx, pas ici) — voir store/macroHistory.ts. Le composant se re-rend
  // quand un nouvel échantillon arrive.
  const snapshots = useStore(macroHistoryStore, (s) => s.snapshots);

  const [stables, setStables] = useState<MacroSeries>([]);
  const [m2, setM2] = useState<MacroSeries>([]);
  const [errStables, setErrStables] = useState<string | null>(null);
  const [errM2, setErrM2] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);

  // Incrémenté par le bouton « rafraîchir » : relance l'effet (fetch immédiat + reset du timer).
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    // Garde locale : empêche un setState après démontage / changement de clé.
    let ignore = false;
    const controller = new AbortController();

    const load = async () => {
      setLoading(true);
      const start = Date.now() - FETCH_WINDOW_MS;
      const fredKey = hasKey ? (getFredKey() ?? undefined) : undefined;

      // Array LITTÉRAL passé directement à allSettled => type tuple précis (pas de | undefined).
      // (La cap. totale crypto est échantillonnée à part par le poller central.)
      const [sR, mR] = await Promise.allSettled([
        stablecoinsSupplyProvider.fetchSeries({ start, signal: controller.signal }),
        hasKey
          ? fredM2WeeklyProvider.fetchSeries({ start, apiKey: fredKey, signal: controller.signal })
          : Promise.resolve<MacroSeries>([]),
      ]);
      if (ignore) return;

      if (sR.status === "fulfilled") {
        setStables(sR.value);
        setErrStables(sR.value.length ? null : "Aucun relevé de stablecoins disponible.");
      } else {
        setErrStables("Stablecoins indisponibles pour le moment.");
      }

      if (hasKey) {
        if (mR.status === "fulfilled") {
          setM2(mR.value);
          setErrM2(
            mR.value.length === 0 ? "Aucun relevé M2 disponible." : null,
          );
        } else {
          setErrM2("M2 indisponible pour le moment.");
        }
      } else {
        setM2([]);
        setErrM2(null);
      }

      setUpdatedAt(Date.now());
      setLoading(false);
    };

    void load();
    const timer = setInterval(() => {
      void load();
    }, REFRESH_MS);

    return () => {
      ignore = true;
      controller.abort();
      clearInterval(timer);
    };
  }, [hasKey, refreshTick]);

  const totalSeries = snapshots.map((s) => ({ time: s.t, value: s.total }));
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="flex flex-wrap items-center justify-between gap-x-2 px-4 py-1.5 text-xs text-text-dim">
        <span>Cocher pour tracer en dollars</span>
        <button type="button" onClick={() => {
          setRefreshTick((t) => t + 1);
          void recordGlobalSnapshotNow();
        }} className="min-h-8 transition hover:text-text" title="Rafraîchir maintenant">
          {loading ? "Chargement…" : `Actualiser · ${updatedAt ? formatHeureMinute(updatedAt) : "—"} ↻`}
        </button>
      </div>
      <Measure label="Cap. totale crypto" serie={totalSeries}
        description="Valeur totale du marché crypto. Les relevés locaux de CoinGecko peuvent être complétés par l’historique reconstruit dans CAP."
        active={isMacroActive("crypto-total")} onToggle={() => toggleMacro("crypto-total")} />
      <Measure label="Stablecoins (supply)" serie={stables}
        description="Valeur des stablecoins en circulation, toutes devises converties en dollars. DefiLlama, chaque jour."
        error={errStables} active={isMacroActive("stablecoins")} onToggle={() => toggleMacro("stablecoins")} />
      <Measure label="M2 (US · FRED)" serie={m2} echelle={1e9}
        description="Masse monétaire des États-Unis. La série hebdomadaire conserve les variations saisonnières."
        error={errM2} active={isMacroActive("m2")} onToggle={() => toggleMacro("m2")}
        ouvrirReglages={hasKey ? undefined : onOuvrirReglages} />
      <p className="border-t border-border px-4 py-3 text-xs leading-relaxed text-text-dim">
        Chaque courbe miniature couvre la période indiquée à côté du pourcentage.
        Sur le graphique principal, une ligne plate peut correspondre à un seul relevé.
        B signifie milliard et T mille milliards.
      </p>
    </div>
  );
}
