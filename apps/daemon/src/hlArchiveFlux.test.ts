import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { creerFluxArchiveHl } from "./hlArchiveFlux";
import { ingererMessageHl, reinitialiserSanteHl } from "./hlLiqFeed";

const victime = "0x" + "a".repeat(40);
const maker = "0x" + "e".repeat(40);
const trades = JSON.stringify({ channel: "trades", data: [
  { coin: "HYPE", px: "30", sz: "1", time: 1000, side: "B", users: [maker, victime] },
] });
const fills = JSON.stringify({ channel: "userFills", data: { user: maker, fills: [
  { coin: "HYPE", px: "30", sz: "1", time: 1000, side: "B", tid: 4, liquidation: { liquidatedUser: victime } },
] } });

describe("Archivage opt-in du flux Hyperliquid", () => {
  test("passer à false avant actualisation jette le tampon et refuse les exécutions", async () => {
    const db = new Database(":memory:");
    db.run("CREATE TABLE kv(namespace TEXT, cle TEXT, valeur TEXT)");
    db.run(`INSERT INTO kv VALUES('hl','historique','{"actif":true}')`);
    const archive = creerFluxArchiveHl(db, async () => Response.json({ universe: [{ name: "HYPE" }] }));
    await archive.actualiser();
    archive.trade([maker]);
    db.run(`UPDATE kv SET valeur='{"actif":false}'`);
    archive.viderAdresses();
    db.run(`UPDATE kv SET valeur='{"actif":true}'`);
    await archive.actualiser();
    archive.trade([victime]);
    db.run(`UPDATE kv SET valeur='{"actif":false}'`);
    archive.executions(maker, JSON.parse(fills).data.fills);
    db.run(`UPDATE kv SET valeur='{"actif":true}'`);
    await archive.actualiser();
    archive.viderAdresses();
    expect(db.query("SELECT count(*) AS n FROM hl_comptes").get()).toEqual({ n: 0 });
    expect(db.query("SELECT count(*) AS n FROM hl_archive_liquidations").get()).toEqual({ n: 0 });
    expect(db.query("SELECT count(*) AS n FROM hl_executions_flux").get()).toEqual({ n: 0 });
    archive.arreter();
    db.close();
  });

  test("détecte les nouveaux comptes et les liquidations hors liste, sans polluer le suivi usuel", async () => {
    const db = new Database(":memory:");
    db.run("CREATE TABLE kv(namespace TEXT, cle TEXT, valeur TEXT)");
    let appels = 0;
    const archive = creerFluxArchiveHl(db, async () => {
      appels++;
      return Response.json({ universe: [{ name: "HYPE" }, { name: "X" }, { name: "kPEPE" }, { name: "OLD", isDelisted: true }] });
    });
    reinitialiserSanteHl();
    await archive.actualiser();
    expect(archive.marches()).toEqual([]);
    expect(appels).toBe(0);
    db.run(`INSERT INTO kv VALUES('hl','historique','{"actif":true}')`);
    await archive.actualiser();
    await archive.actualiser();
    expect(archive.marches()).toEqual(["HYPE", "X", "kPEPE"]);
    expect(appels).toBe(1);
    ingererMessageHl(trades, archive);
    ingererMessageHl(fills, archive);
    ingererMessageHl(fills, archive);
    const achat = JSON.parse(fills).data.fills[0];
    const vente = { ...achat, side: "A", closedPnl: "-15.234" };
    archive.executions(victime, [vente, { ...vente, tid: 87, liquidation: undefined }]);
    archive.viderAdresses();
    expect(db.query("SELECT compte,brut FROM hl_executions_flux ORDER BY compte").all()).toEqual([
      { compte: victime, brut: JSON.stringify(vente) },
      { compte: maker, brut: JSON.stringify(achat) },
    ]);
    expect(db.query("SELECT nombre,usd FROM hl_archive_heures").get()).toEqual({ nombre: 1, usd: 30 });
    expect(db.query("SELECT count(*) AS n FROM hl_comptes").get()).toEqual({ n: 2 });
    expect(db.query("SELECT count(*) AS n FROM hl_archive_liquidations").get()).toEqual({ n: 1 });
    db.run("DELETE FROM kv");
    await archive.actualiser();
    expect(archive.marches()).toEqual([]);
    ingererMessageHl(fills.replace('"tid":4', '"tid":5'), archive);
    expect(db.query("SELECT count(*) AS n FROM hl_archive_liquidations").get()).toEqual({ n: 1 });
    archive.arreter();
    db.close();
    reinitialiserSanteHl();
  });
});
