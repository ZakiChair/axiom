import { describe, expect, it, vi } from "vitest";
import { lancerRadar, lireCellule, pairesRadar, TAILLE_RADAR } from "./radarMarche";

const H = 3_600_000;
const maintenant = Date.UTC(2026, 8, 12, 9, 10);

function historique(pas = H, volume = 10) {
  const fin = Math.floor(maintenant / pas) * pas;
  return Array.from({ length: 201 }, (_, i) => {
    const t = fin - (200 - i) * pas;
    return [t, 100 + i, 101 + i, 99 + i, 100 + i, volume, t + pas - 1];
  });
}

describe("Radar de marché", () => {
  it("retient les paires spot USDT/USDC et borne chaque analyse", () => {
    const paires = ["TOTAL", "ETH/BTCUSDT", "AAPL", "BTCUSDT", "SOLUSDC", "BTCUSDT", "USDT", "ETHBTC"];
    expect(pairesRadar(paires)).toEqual(["BTCUSDT", "SOLUSDC"]);
    expect(pairesRadar(Array.from({ length: 100 }, (_, i) => i + "USDT"))).toHaveLength(TAILLE_RADAR);
  });

  it("compare les quatre mesures à la même clôture sans prendre la bougie en formation", () => {
    const serie = historique();
    serie[199]![5] = 30;
    serie[200]![4] = 1;
    serie[200]![5] = 9000;
    const cellule = lireCellule(serie, "1h", maintenant);
    if (typeof cellule === "string") throw new Error(cellule);
    expect(cellule.tendance).toBe("hausse");
    expect(cellule.rsi).toBeCloseTo(100);
    expect(cellule.atrPct).toBeCloseTo(2 / 299 * 100);
    expect(cellule.rvol).toBeCloseTo(30 / 11);
    expect(lireCellule(historique(H, 0), "1h", maintenant)).toMatchObject({ rvol: null });
  });

  it("rejette un retard, un trou, un historique trop court ou une dernière ligne douteuse", () => {
    const serie = historique();
    expect(lireCellule(serie, "1h", maintenant + H)).toBe("En retard");
    expect(lireCellule(serie.slice(-60), "1h", maintenant)).toBe("Trop court");
    serie[199]![5] = -1;
    expect(lireCellule(serie, "1h", maintenant)).toBe("Invalide");
    serie.splice(199, 1);
    expect(lireCellule(serie, "1h", maintenant)).toBe("En retard");
    const trou = historique();
    trou.splice(150, 1);
    expect(lireCellule(trou, "1h", maintenant)).toBe("Invalide");
  });

  it("rejette les valeurs implicitement convertibles en nombres et les clôtures décalées", () => {
    for (const champ of [0, 1, 2, 3, 4, 5, 6]) {
      for (const valeur of [null, "", "   ", false, [], {}, "NaN", Number.POSITIVE_INFINITY]) {
        const serie: unknown[][] = historique();
        serie[199]![champ] = valeur;
        expect(lireCellule(serie, "1h", maintenant)).toBe("Invalide");
      }
    }
    const serie = historique();
    serie[199]![6] = serie[199]![0]! + H - 2;
    expect(lireCellule(serie, "1h", maintenant)).toBe("Invalide");
  });

  it("isole une erreur de réponse et publie le reste de la matrice", async () => {
    const publier = vi.fn();
    const lire = vi.fn(async (url: string) => {
      const tf = new URL(url).searchParams.get("interval");
      if (tf === "1d") throw new Error("réseau");
      return Response.json(historique(tf === "15m" ? H / 4 : tf === "4h" ? H * 4 : H));
    });
    await lancerRadar(["ETHUSDT"], maintenant, new AbortController().signal, publier, lire);
    expect(lire).toHaveBeenCalledTimes(4);
    expect(publier).toHaveBeenCalledWith("ETHUSDT", "1d", "Indisponible");
    for (const tf of ["15m", "1h", "4h"]) {
      expect(publier).toHaveBeenCalledWith("ETHUSDT", tf, expect.objectContaining({ tendance: "hausse" }));
    }
  });

  it("arrête les appels et les publications en cas d'annulation", async () => {
    const controleur = new AbortController();
    const publier = vi.fn();
    const lire = vi.fn(async () => {
      controleur.abort();
      return Response.json(historique());
    });
    await lancerRadar(["BTCUSDT", "ETHUSDT"], maintenant, controleur.signal, publier, lire);
    expect(lire).toHaveBeenCalledTimes(1);
    expect(publier).not.toHaveBeenCalled();
  });
});
