import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { TradeResultat } from "@axiom/backtest";
import { analyserSorties, indiceProche, TradeAnalytics } from "./TradeAnalytics";

const long: TradeResultat = {
  sens: "long", tempsEntree: 10_000, tempsSortie: 20_000, raison: "regle",
  prixEntree: 100, prixSortie: 104, quantite: 2, pnl: 7, pnlPct: 3.5,
  frais: 1, dureeBarres: 2, dureeMs: 10_000, risqueInitial: null, r: null,
  maePct: -2, mfePct: 6,
};

describe("Analyse des sorties BT", () => {
  it("compare la sortie brute au pic du bon côté, indépendamment des coûts", () => {
    const short: TradeResultat = {
      ...long, sens: "short", prixSortie: 102, funding: -2, pnl: -3, pnlPct: -1.5,
    };
    const analyse = analyserSorties([long, short]);
    expect(analyse.points[0]).toMatchObject({ brut: 4, ecart: -2 });
    expect(analyse.points[1]).toMatchObject({ brut: -2, ecart: -8 });
    expect(analyse.ecartMoyen).toBe(-5);
    expect(analyse.nbComplets).toBe(2);
    const html = renderToStaticMarkup(<TradeAnalytics trades={[short]} />);
    expect(html).toContain("Short");
    expect(html).toContain("-1.50%");
    expect(html).toContain("-2.00%");
    expect(html).toContain("-8.00 pt");
    expect(html).toContain("crédit");
  });

  it("conserve le signe si la sortie dépasse la meilleure excursion des bougies détenues", () => {
    const { points } = analyserSorties([{ ...long, prixSortie: 107 }]);
    expect(points[0]!.ecart).toBeCloseTo(1);
  });

  it("représente une borne intrabar sans l'inclure dans l'écart moyen", () => {
    const partiel = { ...long, excursionsPartielles: true } as const;
    const analyse = analyserSorties([partiel, long]);
    expect(analyse.points[0]!.ecart).toBeNull();
    expect(analyse.ecartMoyen).toBe(-2);
    expect(analyse.nbComplets).toBe(1);
    expect(analyserSorties([partiel]).ecartMoyen).toBeNull();
    const html = renderToStaticMarkup(<TradeAnalytics trades={[partiel]} />);
    expect(html).toContain("MAE ≤ -2.00%");
    expect(html).toContain("MFE ≥ +6.00%");
    expect(html).toContain("Écart indisponible");
  });

  it("ne dessine aucune coordonnée non finie, y compris sur un marché plat", () => {
    const plat = { ...long, prixSortie: 100, pnl: 0, pnlPct: 0, frais: 0, maePct: 0, mfePct: 0 };
    const html = renderToStaticMarkup(<TradeAnalytics trades={[plat, { ...long, maePct: NaN }]} />);
    expect(html).not.toMatch(/NaN|Infinity/);
    expect(html).toContain("1 trade exclu");
    expect(analyserSorties([plat]).ecartMoyen).toBe(0);
    expect(renderToStaticMarkup(<TradeAnalytics trades={[]} />)).toBe("");
  });

  it("retrouve le point au toucher, fait défiler les superpositions et ignore le vide", () => {
    const { points } = analyserSorties([long, { ...long, mfePct: 0 }, long]);
    const x = points[0]!.x * 320;
    const y = points[0]!.y * 180;
    expect(indiceProche(points, 320, 180, x + 2, y + 2, 0)).toBe(2);
    expect(indiceProche(points, 320, 180, x, y, 2)).toBe(0);
    expect(indiceProche(points, 320, 180, x, 180, 0)).toBe(1);
    expect(indiceProche(points, 320, 180, x - 40, y, 1)).toBe(1);
  });
});
