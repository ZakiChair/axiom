import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { garderReleve, lireReleve } from "./prixRecents";

const btc = { exchange: "binance", symbol: "BTCUSDT", timeframe: "1h" } as const;
const bougies = Array.from({ length: 165 }, (_, i) => ({
  time: (i + 1) * 3600000, open: 41000, high: 42000, low: 40000, close: 41000 + i, volume: 1,
}));

beforeEach(() => {
  const m = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => m.get(k), setItem: (k: string, v: string) => m.set(k, v) });
});
afterEach(() => { vi.unstubAllGlobals(); });

it("conserve les 144 dernières clôtures, sans bougie en cours ni mélange de marchés", () => {
  garderReleve(btc, bougies);
  const releve = lireReleve(btc);
  expect(releve?.points).toHaveLength(144);
  expect(releve?.points.at(-1)).toEqual([164 * 3600000, 41163]);
  expect(lireReleve({ ...btc, symbol: "ETHUSDT" })).toBeNull();
  expect(lireReleve({ ...btc, timeframe: "1d" })).toBeNull();
  expect(lireReleve({ ...btc, exchange: "bybit" })).toBeNull();
});

it("une panne de stockage, une série non ordonnée ou un prix invalide restent sans effet", () => {
  garderReleve(btc, [...bougies].reverse());
  expect(lireReleve(btc)).toBeNull();
  garderReleve(btc, bougies.map(b => ({ ...b, close: Number.NaN })));
  expect(lireReleve(btc)).toBeNull();
  vi.stubGlobal("localStorage", null);
  garderReleve(btc, bougies);
  expect(lireReleve(btc)).toBeNull();
});

it("limite le cache aux trois dernières séries, les nouvelles lectures remplacent l'ancien relevé", () => {
  for (const symbol of ["ETHUSDT", "SOLUSDT", "BTCUSDT", "BTCUSDT", "XRPUSDT"]) {
    garderReleve({ ...btc, symbol }, bougies);
  }
  expect(lireReleve({ ...btc, symbol: "ETHUSDT" })).toBeNull();
  expect(lireReleve({ ...btc, symbol: "SOLUSDT" })).not.toBeNull();
});
