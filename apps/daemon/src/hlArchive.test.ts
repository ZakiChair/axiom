import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import type { ArchiveHl } from "../../../shared/hlArchive";
import { traiterHlArchive } from "./hlArchive";
import { archiverLiquidationsHl, assurerArchiveLiquidations, HEURE_HL as H, normaliserLiquidationHl } from "./hlArchiveIngestion";

const adr = "0x" + "ad".repeat(20);
const debut = Date.UTC(2025, 9, 1);
function essai() {
  const d = new Database(":memory:");
  assurerArchiveLiquidations(d);
  const lot = [0, 1, H - 1, H, 2 * H - 1, 2 * H, 2 * H + 1, 2 * H + 2].map((t, i) =>
    normaliserLiquidationHl({ coin: "xyz:NVDA", temps: debut + t, tid: i, prix: 100 + i, quantite: 1,
      sens: i % 2 ? "short" : "long", adresse: i % 2 ? adr : null }, i < 4 ? "reservoir" : "import")!);
  archiverLiquidationsHl(d, [...lot, { ...lot[0]!, coin: "X" }]);
  return (chemin: string, method = "GET") => {
    const url = new URL("http://127.0.0.1:8787/hlhistory" + chemin);
    return traiterHlArchive(new Request(url, { method }), url, d);
  };
}

describe("/hlhistory", () => {
  test("lecture HIP-3, barres complètes et bords partiels, totaux sans pagination", async () => {
    const get = essai();
    expect(await get("").json()).toEqual({ actifs: ["X", "xyz:NVDA"], premiere: debut, derniere: debut + 2 * H + 2 });
    const route = `/xyz%3ANVDA?depuis=${debut + 1}&jusqua=${debut + 2 * H + 1}&pas=${H}`;
    const a = await get(route + "&limite=2&offset=1").json() as ArchiveHl;
    expect(a).toMatchObject({ coin: "xyz:NVDA", premiere: debut, derniere: debut + 2 * H + 2, total: 6, offset: 1, limite: 2 });
    expect(a.sources.sort()).toEqual(["import", "reservoir"]);
    expect(a.liquidations.map(l => l.tid)).toEqual([5, 4]);
    expect(a.barres).toEqual([
      { ts: debut, longUsd: 102, shortUsd: 101, nbLong: 1, nbShort: 1 },
      { ts: debut + H, longUsd: 104, shortUsd: 103, nbLong: 1, nbShort: 1 },
      { ts: debut + 2 * H, longUsd: 106, shortUsd: 105, nbLong: 1, nbShort: 1 },
    ]);
    const b = await get(route + "&sens=long").json() as ArchiveHl;
    expect(b.total).toBe(3);
    expect(b.barres.every(h => h.nbShort === 0)).toBe(true);
    const c = await get(route + "&adresse=" + adr).json() as ArchiveHl;
    expect(c.liquidations.map(l => l.tid)).toEqual([5, 3, 1]);
    expect(c.barres.every(h => h.nbLong === 0)).toBe(true);
  });

  test("une heure entière, puis granularité minute et timestamps égaux", async () => {
    const get = essai();
    for (const pas of [60_000, H, H * 2]) {
      for (const [a, b, total] of [[0, H - 1, 3], [1, 1, 1], [H, 2 * H, 3], [0, 2 * H + 2, 8]] as const) {
        const r = await get(`/xyz:NVDA?depuis=${debut + a}&jusqua=${debut + b}&pas=${pas}`).json() as ArchiveHl;
        expect(r.total).toBe(total);
        expect(r.liquidations.length).toBe(total);
      }
    }
    const r = await get("/BTC?depuis=0").json() as ArchiveHl;
    expect(r).toMatchObject({ premiere: null, derniere: null, barres: [], total: 0, liquidations: [] });
  });

  test("refuse les paramètres invalides et aucune route en écriture", () => {
    const get = essai();
    expect(get("/BTC", "POST").status).toBe(405);
    for (const route of ["/BTC/ETH", "/A%2FB", "/%XX", "/BTC?pas=0", "/BTC?limite=201", "/BTC?offset=-1",
      "/BTC?adresse=abc", "/BTC?sens=autre", "/BTC?depuis=2&jusqua=1", "/BTC?depuis=1&pas=60000", "/BTC?jour=1"]) {
      expect(get(route).status).toBe(400);
    }
  });
});
