import { describe, expect, it } from "vitest";
import { lireMarche, selection, prixMarche, type TriMarche } from "./screenerMarche";

const btc = { symbol: "BTCUSDT", lastPrice: "50000.01", priceChangePercent: "3", quoteVolume: "18000",
  lowPrice: "48000.01", highPrice: "52000.01" };
const paire = (symbol: string, variation: number, volume: number) => ({
  ...btc, symbol, priceChangePercent: String(variation), quoteVolume: String(volume),
});
const lignes = lireMarche([btc, paire("BTCUSDC", -4.5, 5), paire("ETHUSDT", 0, 20), paire("SOLUSDT", 6, 50)]);
const volume: TriMarche = { colonne: "volumeUsd24h", sens: -1 };

describe("Marché 24 h du screener", () => {
  it("rejette prix, variations et volumes manquants sans inventer de stabilité", () => {
    expect(lireMarche([null, {}, { ...btc, lastPrice: 0 }, { ...btc, priceChangePercent: null },
      { ...btc, priceChangePercent: " " }, { ...btc, priceChangePercent: "nan" }, { ...btc, quoteVolume: 0 },
      { ...btc, symbol: "BTCUSD" }, { ...btc, symbol: "BTC/USDT" }])).toEqual([]);
    expect(lireMarche({ code: 0 })).toEqual([]);
  });
  it("conserve les cotations uniques et ne fabrique aucune fourchette", () => {
    expect(lireMarche([btc, btc])).toHaveLength(1);
    expect(lignes[0]?.fourchette?.position).toBeCloseTo(0.5);
    expect(lireMarche([{ ...btc, lowPrice: btc.highPrice }])[0]?.fourchette).toBeUndefined();
    expect(lireMarche([{ ...btc, highPrice: "49000" }])[0]?.fourchette).toBeUndefined();
  });
  it("combine recherche de paire, devise, direction et favoris du groupe sans muter les données", () => {
    const favoris = new Set(["BTCUSDT", "SOLUSDT"]);
    const trier = (filtre: Parameters<typeof selection>[1], recherche = "", tri = volume) =>
      selection(lignes, filtre, recherche, favoris, tri).map(l => l.symbol);
    expect(trier("Toutes")).toEqual(["BTCUSDT", "SOLUSDT", "ETHUSDT", "BTCUSDC"]);
    expect(trier("Toutes", "btc / usdC ")).toEqual(["BTCUSDC"]);
    expect(trier("Hausses", "", { colonne: "priceChangePct24h", sens: -1 })).toEqual(["SOLUSDT", "BTCUSDT"]);
    expect(trier("Baisses", "btc")).toEqual(["BTCUSDC"]);
    expect(trier("Favoris", "btc")).toEqual(["BTCUSDT"]);
    expect(trier("Toutes", "USDT", { ...volume, sens: 1 })).toEqual(["ETHUSDT", "SOLUSDT", "BTCUSDT"]);
    expect(lignes[1]?.symbol).toBe("BTCUSDC");
  });
  it("préserve la précision des petites cotations", () => {
    expect(prixMarche(0.00000005)).toBe("0.00000005");
    expect(prixMarche(1.00035)).toBe("1.00035");
    expect(prixMarche(50000.01)).toBe("50,000.01");
  });
});
