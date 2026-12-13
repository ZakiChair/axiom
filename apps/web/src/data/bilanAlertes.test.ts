import { describe, expect, it, vi } from "vitest";
import type { Candle, ExchangeId } from "@axiom/types";
import type { DeclenchementEnrichi } from "./decisionDossier";
import { bilanAlertes, type LectureClotures } from "./bilanAlertes";

const H = 3_600_000;
const M = 60_000;
const t = Date.UTC(2026, 10, 8, 10);
const maintenant = t + 48 * H;
const controle = () => new AbortController().signal;

function signal(ts = t, source: ExchangeId = "binance", prix = 100): DeclenchementEnrichi {
  const d = { alertId: "variation", ts, valeur: 3, message: "Hausse" };
  return { ...d, preuve: {
    origine: { ...d, symbol: "ETHUSDT", source, timeframe: null,
      condition: { type: "variation-pct", seuilPct: 3, fenetreMs: 60_000 } },
    contexte: { dernierPrix: prix },
  } };
}

function candle(time: number, close = 110): Candle {
  return { time, open: close, high: close, low: close, close, volume: 10, closed: true };
}
const lire: LectureClotures = async (_source, _symbol, fin) => [candle(fin - M)];

describe("Bilan du marché après les alertes", () => {
  it("utilise le dernier prix enregistré, la place de la preuve et la dernière minute révolue", async () => {
    const charger = vi.fn(lire);
    const bilan = await bilanAlertes([signal(t + 37_000, "bybit")], t + 4 * H + 37_000, controle(), charger);
    expect(charger).toHaveBeenCalledTimes(2);
    expect(charger).toHaveBeenCalledWith("bybit", "ETHUSDT", t + H, expect.any(AbortSignal));
    expect(bilan.lignes[0]!.mesures).toEqual([
      { fin: t + H, prix: 110, variation: 10 },
      { fin: t + 4 * H, prix: 110, variation: 10 },
      "En attente",
    ]);
  });

  it("ne demande rien avant l'échéance réelle, même si la minute correspondante est close", async () => {
    const charger = vi.fn(lire);
    const bilan = await bilanAlertes([signal(t + 100)], t + H + 99, controle(), charger);
    expect(charger).not.toHaveBeenCalled();
    expect(bilan.synthese[0]).toEqual({ mediane: null, nombre: 0 });
  });

  it("refuse les preuves absentes ou discordantes, les prix invalides et les porteurs globaux", async () => {
    const divergent = signal();
    divergent.preuve!.origine.ts++;
    const sansPrix = signal();
    delete sansPrix.preuve!.contexte.dernierPrix;
    const global = signal();
    global.preuve!.origine.condition = { type: "regime-seuil", comparateur: ">", valeur: 1 };
    const charger = vi.fn(lire);
    const bilan = await bilanAlertes([{ ...signal(), preuve: undefined }, divergent, sansPrix, global,
      signal(t, "synthetic"), signal(t, "binance", 0), signal(maintenant + 1)], maintenant, controle(), charger);
    expect(charger).not.toHaveBeenCalled();
    expect(bilan.lignes.every(l => l.motif)).toBe(true);
  });

  it("partage les lectures, conserve les prix initiaux distincts et exclut les absences de la médiane", async () => {
    const charger = vi.fn(lire);
    const bilan = await bilanAlertes([signal(), signal(t + 1, "binance", 200), signal(t + 2, "binance", 0)],
      maintenant, controle(), charger);
    expect(charger).toHaveBeenCalledTimes(3);
    expect(bilan.synthese[0]).toEqual({ mediane: -17.5, nombre: 2 });
  });

  it("ne récupère jamais un voisin, une bougie ouverte, doublée ou invalide", async () => {
    const k = candle(t + H - M);
    for (const lot of [[k, k], [candle(k.time - M), candle(k.time + M)], [{ ...k, closed: false }],
      [{ ...k, close: 0 }], [{ ...k, close: NaN }]]) {
      const bilan = await bilanAlertes([signal()], t + H, controle(), async () => lot);
      expect(bilan.lignes[0]!.mesures[0]).toBe("Indisponible");
    }
  });

  it("n'utilise qu'une page Kraken par marché et tolère une autre source en échec", async () => {
    const charger = vi.fn<LectureClotures>(async source => {
      if (source !== "kraken") throw new Error();
      return [candle(t + 24 * H - M), candle(maintenant - M, 999)];
    });
    const bilan = await bilanAlertes([signal(t, "kraken"), signal()], maintenant, controle(), charger);
    expect(charger).toHaveBeenCalledTimes(4);
    expect(bilan.synthese.map(s => s.nombre)).toEqual([0, 0, 1]);
  });

  it("borne le nombre de lectures et abandonne la file sans attendre une place bloquée", async () => {
    const ctrl = new AbortController();
    const charger = vi.fn<LectureClotures>(() => new Promise(() => {}));
    const attente = bilanAlertes([signal(), signal(t - H)], maintenant, ctrl.signal, charger);
    ctrl.abort();
    await expect(attente).rejects.toMatchObject({ name: "AbortError" });
    expect(charger.mock.calls.length).toBeLessThanOrEqual(3);
  });
});
