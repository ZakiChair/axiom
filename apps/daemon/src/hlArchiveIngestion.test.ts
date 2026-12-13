import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  archiverLiquidationsHl, assurerArchiveLiquidations, liquidationConfirmeeHl, normaliserLiquidationHl,
} from "./hlArchiveIngestion";

const victime = "0x" + "ab".repeat(20);
const maker = "0x" + "de".repeat(20);
const vente = { coin: "BTC", time: 1736000000000, tid: 14, side: "A", px: "999.50", sz: "5.001",
  liquidation: { liquidatedUser: victime, markPx: "1001", method: "market" } };
const achat = { ...vente, side: "B" };
describe("preuves de liquidation Hyperliquid", () => {
  test("même liquidation lue chez la victime et la contrepartie, y compris backstop", () => {
    const v = liquidationConfirmeeHl(victime, vente, "flux");
    expect(v).toMatchObject({ sens: "long", methode: "market", mark: 1001, adresse: victime, usd: 999.50 * 5.001 });
    expect(liquidationConfirmeeHl(maker, achat, "flux")).toEqual(v);
    expect(liquidationConfirmeeHl(victime, achat, "noeud")?.sens).toBe("short");
    expect(liquidationConfirmeeHl(maker, { ...vente, liquidation: { ...vente.liquidation, method: "backstop" } }, "noeud"))
      .toMatchObject({ sens: "short", methode: "backstop", source: "noeud" });
  });

  test("une fermeture, un sens inconnu et des champs invalides ne constituent aucune preuve", () => {
    for (const variante of [{ liquidation: null, dir: "Close Long" }, { liquidation: {} }, { side: "Z" },
      { sz: 0 }, { px: true }, { tid: 3.8 }, { time: NaN }, { coin: "@5" }, { coin: "A/B" }]) {
      expect(liquidationConfirmeeHl(victime, { ...vente, ...variante }, "flux")).toBeNull();
    }
  });

  test("import transactionnel, identité du trade partagée par les deux côtés et agrégats rejouables", () => {
    const d = new Database(":memory:");
    assurerArchiveLiquidations(d);
    const a = liquidationConfirmeeHl(victime, vente, "flux")!;
    const b = liquidationConfirmeeHl(maker, achat, "noeud")!;
    const c = normaliserLiquidationHl({ ...a, coin: "xyz:NVDA", sens: "short", usd: 7 }, "reservoir")!;
    const lot = [a, b, c, { ...a, temps: a.temps + 1000 }];
    expect(archiverLiquidationsHl(d, lot)).toBe(3);
    expect(archiverLiquidationsHl(d, lot)).toBe(0);
    expect(d.query("SELECT count(*) AS n FROM hl_archive_liquidations").get()).toEqual({ n: 3 });
    expect(d.query("SELECT SUM(nombre) AS n, SUM(usd) AS usd FROM hl_archive_heures").get())
      .toEqual({ n: 3, usd: a.usd * 3 });
    expect(d.query("SELECT source FROM hl_archive_liquidations WHERE coin = 'xyz:NVDA'").get()).toEqual({ source: "reservoir" });
    d.close();
  });
});
