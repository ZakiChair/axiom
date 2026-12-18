/** Éditeur de paramètres partagé sans charger le catalogue des indicateurs. */
import type { IndicatorDef, IndicatorInput } from "@axiom/types";
import type { ActiveIndicator } from "../store/indicators";
import { SelecteurUnite } from "../chart/SelecteurUnite";
import { Input, Select } from "./ui";

// Traduire uniquement la présentation pour garder les valeurs attendues
// par les indicateurs et les paramètres des sessions déjà sauvegardées.
const LIBELLES: Record<string, string> = {
  "BB length": "Période de Bollinger",
  "ROC Length": "Période du ROC",
  "ATR Length": "Période de l’ATR",
  "Sum Length": "Fenêtre de cumul",
  "StdDev Length": "Période de l’écart-type",
  "Smooth Length": "Période de lissage",
  "Lookback (barres)": "Recul (bougies)",
  "Buckets de volume": "Tranches de volume",
  "Cutoff coef": "Coefficient de filtrage",
  "Vol max coef": "Plafond du volume (× moyenne)",
  "ATR mult": "Multiplicateur ATR",
  "σ mult": "Multiplicateur de l’écart-type",
  "Multiplicateur trailing ATR": "Stop suiveur (× ATR)",
  Offset: "Décalage",
  Long: "Période longue",
  Short: "Période courte",
  Mid: "Période intermédiaire",
  Streak: "Période des séries de hausses ou de baisses",
  PercentRank: "Période du rang centile",
  Annual: "Périodes par an",
  Percent: "Écart (%)",
};

const SOURCES: Record<string, string> = {
  open: "Ouverture", close: "Clôture", high: "Plus haut", low: "Plus bas",
  hl2: "HL2", hlc3: "HLC3", ohlc4: "OHLC4",
};

export function InstanceParamsEditor({
  def,
  instance,
  onChange,
  modeAxisAffiche = false,
}: {
  modeAxisAffiche?: boolean;
  def: IndicatorDef;
  instance: ActiveIndicator;
  onChange: (params: ActiveIndicator["params"]) => void;
}) {
  if (def.inputs.length === 0) {
    return <div className="px-2 pb-2 text-[11px] text-neutral-500">Aucun paramètre.</div>;
  }

  const set = (key: string, value: number | boolean | string) =>
    onChange({ ...instance.params, [key]: value });

  const renderControl = (input: IndicatorInput) => {
    const value = instance.params[input.key] ?? input.default;
    // Choix explicite (select) ou source avec options : liste déroulante.
    if ((input.type === "select" || input.type === "source") && input.options && input.options.length > 0) {
      return (
        <Select
          value={String(value)}
          onChange={(e) => set(input.key, e.target.value)}
          className="w-24"
        >
          {input.options.map((opt) => (
            <option key={opt} value={opt}>
              {SOURCES[opt] ?? opt}
            </option>
          ))}
        </Select>
      );
    }
    if (input.type === "boolean") {
      return (
        <input
          type="checkbox"
          checked={Boolean(value)}
          onChange={(e) => set(input.key, e.target.checked)}
          className="accent-accent"
        />
      );
    }
    if (input.type === "number") {
      return (
        <Input
          type="number"
          value={typeof value === "number" ? value : Number(value)}
          min={input.min}
          max={input.max}
          onChange={(e) => {
            const n = e.target.valueAsNumber;
            // On ignore une saisie non finie (champ vidé transitoirement).
            if (Number.isFinite(n)) set(input.key, n);
          }}
          className="w-20"
        />
      );
    }
    // Repli (source sans options) : saisie texte libre.
    return (
      <Input
        type="text"
        value={String(value)}
        onChange={(e) => set(input.key, e.target.value)}
        className="w-24"
      />
    );
  };

  return (
    <div className="flex flex-col gap-1.5 px-2 pb-2">
      {def.inputs.filter(input => !modeAxisAffiche || (input.key !== "repliConfirme" && input.key !== "troisClotures")).map((input) => (
        <label key={input.key} className="flex items-center justify-between gap-2 text-xs text-neutral-300">
          <span className="min-w-0 break-words">{LIBELLES[input.name] ?? input.name}</span>
          {renderControl(input)}
        </label>
      ))}
      <SelecteurUnite def={def} params={instance.params} onChange={onChange} />
      {(def.id === "stratAxis" || def.id === "stratAxisSr") && (
        <div className="mt-1 flex flex-col gap-1.5 border-t border-neutral-800/80 pt-1.5">
          <label className="flex items-center justify-between gap-2 text-xs text-accent">
            <span className="truncate">Détecter les retournements ↺ (non mesurés)</span>
            <input
              type="checkbox"
              checked={Boolean(instance.params["detecterRetournements"] ?? false)}
              onChange={(e) => set("detecterRetournements", e.target.checked)}
              className="accent-accent"
            />
          </label>
          {Boolean(instance.params["detecterRetournements"]) && (
            <label className="flex items-center justify-between gap-2 text-xs text-neutral-300">
              <span className="truncate">Confiance min. retournement (40–100 /100)</span>
              <Input
                type="number"
                value={Number(instance.params["seuilConfianceRetournement"] ?? 60)}
                min={40}
                max={100}
                onChange={(e) => {
                  const n = e.target.valueAsNumber;
                  if (Number.isFinite(n)) set("seuilConfianceRetournement", n);
                }}
                className="w-20"
              />
            </label>
          )}
        </div>
      )}
    </div>
  );
}
