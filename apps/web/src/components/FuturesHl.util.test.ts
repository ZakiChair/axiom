import { describe, expect, it } from "vitest";
import type { ActiviteHl, MouvementHl } from "../data/futuresHl";
import { avertissementsHl, filtrerMouvements, liquidationsLocalesHl, prixUsd, symboleLocalHl } from "./FuturesHl.util";

describe("vues Futures Hyperliquid", () => {
  it("conserve la précision des prix faibles et arrondit les grands prix au centime", () => {
    expect(prixUsd(35191.75178179)).toBe("$35,191.75");
    expect(prixUsd(0.0546327123)).toBe("$0.0546327");
    expect(prixUsd(1e-13)).not.toBe("$0.00");
    expect(prixUsd(null)).toBe("—");
  });

  it("retrouve la fermeture d’une inversion même à la même milliseconde que son ouverture", () => {
    const commun = { coin: "BTC", adresse: "0x" + "a".repeat(40), temps: 1234, prix: 50, quantite: 1, notionnel: 50 };
    const mouvements: MouvementHl[] = [
      { ...commun, id: "a", action: "cloture", sens: "short", liquidation: true },
      { ...commun, id: "b", action: "ouverture", sens: "long", liquidation: false },
      { ...commun, id: "c", action: "renfort", sens: "long", liquidation: false },
      { ...commun, id: "d", action: "reduction", sens: "long", liquidation: false },
    ];
    expect(filtrerMouvements(mouvements, "sorties").map(m => m.id)).toEqual(["a", "d"]);
    expect(filtrerMouvements(mouvements, "entrees").map(m => m.id)).toEqual(["b", "c"]);
    expect(filtrerMouvements(mouvements, "toutes")).toEqual(mouvements);
  });

  it("signale les échecs partiels, les données tronquées et le quota même en présence de résultats", () => {
    const releve: ActiviteHl = {
      debut: 0, fin: 3_600_000, adresses: ["a", "b", "c"], positions: [], mouvements: [], liquidations: [],
      nbPositionsLues: 1, nbHistoriquesLus: 2, tronque: true, limite: true,
    };
    const message = avertissementsHl(releve).join(" ");
    expect(message).toMatch(/429/);
    expect(message).toMatch(/Positions.*1\/3/);
    expect(message).toMatch(/Historiques.*2\/3/);
    expect(message).toMatch(/incomplètes/);
    expect(avertissementsHl({ ...releve, nbPositionsLues: 3, nbHistoriquesLus: 3, tronque: false, limite: false })).toEqual([]);
  });

  it("sépare les archives HL des autres places, contrats et heures", () => {
    expect(symboleLocalHl("BTC")).toBe("BTCUSDT");
    expect(symboleLocalHl("kPEPE")).toBe("1000PEPEUSDT");
    for (const inconnu of ["x:PERP", "kINCONNU", "BTC/ETH", "1000PEPE"]) expect(symboleLocalHl(inconnu)).toBeNull();
    const bon = { t: 2000, venue: "hyperliquid", side: "long" as const, price: 100, qty: 1, usd: 100 };
    const lignes = [bon, { ...bon, venue: "bybit" }, { ...bon, venue: "okx" },
      { ...bon, t: 4000 }, { ...bon, t: 999 }, { ...bon, price: NaN }, { ...bon, t: 3000 }];
    expect(liquidationsLocalesHl(lignes, 1000, 3000).map(l => l.t)).toEqual([3000, 2000]);
  });
});
