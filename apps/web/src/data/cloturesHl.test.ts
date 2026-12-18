import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lireCloturesHl } from "./cloturesHl";

const fin = Date.UTC(2026, 11, 18, 11, 26, 15);
const debut = fin - 3_600_000;
const a = "0x" + "ab".repeat(20);
const b = "0x" + "cd".repeat(20);
const c = "0x" + "ef".repeat(20);
const signal = new AbortController().signal;
const echange = { coin: "BTC", px: "100", sz: "2", time: fin, tid: 10, users: [a, b] };
const achat = { coin: "BTC", px: "100", sz: "2", time: fin, tid: 11, startPosition: "-2", side: "B" };
const vente = { ...achat, side: "A", startPosition: "2" };

function simuler(historique: (user: string) => unknown, transactions = [echange], coin = "BTC") {
  const requetes: Array<{ type: string; user?: string }> = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const corps = JSON.parse(String(init.body));
    requetes.push(corps);
    if (corps.type === "metaAndAssetCtxs") return Response.json([{ universe: [{ name: coin }] }, [{ markPx: "100" }]]);
    if (corps.type === "recentTrades") return Response.json(transactions);
    const reponse = historique(corps.user);
    return reponse instanceof Response ? reponse : Response.json(reponse);
  }));
  return requetes;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(fin);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("clôtures complètes observées sur Hyperliquid", () => {
  it("compte une fois chaque jambe fermante, même si les deux comptes figurent dans le même échange", async () => {
    const requetes = simuler(user => user === a ? [
      achat, achat,
      { ...achat, tid: 12, startPosition: "-1", sz: "4", px: "105" }, // inversion, un seul BTC sorti
      { ...achat, tid: 13, startPosition: "-3" }, // réduction
      { ...achat, tid: 14, startPosition: "0" }, // ouverture
      { ...achat, tid: 15, startPosition: "1" }, // renfort
      { ...achat, tid: 16, coin: "ETH" },
    ] : [vente, vente, { ...vente, tid: 17, startPosition: "0.5", sz: "12" }]);
    const r = await lireCloturesHl("BTC", signal);
    expect(r).toMatchObject({ debut, fin, coin: "BTC", longUsd: 250, shortUsd: 305, nbLong: 2, nbShort: 2,
      comptesLus: 2, comptesDemandes: 2, limite: false, tronque: false });
    expect(r.tranches.at(-1)).toMatchObject({ longUsd: 250, shortUsd: 305, nbLong: 2, nbShort: 2 });
    expect(requetes.map(r => r.type)).toEqual(["metaAndAssetCtxs", "recentTrades", "userFillsByTime", "userFillsByTime"]);
    expect(requetes[2]).toMatchObject({ user: a, startTime: debut, endTime: fin, aggregateByTime: false });
    expect(JSON.stringify(r)).not.toContain("0x");
  });

  it("ignore les liquidations forcées et les cas ambigus, garde une clôture de la contrepartie", async () => {
    simuler(user => user === b ? [] : [
      { ...achat, liquidation: { liquidatedUser: a.toUpperCase() } },
      { ...achat, tid: 12, liquidation: { method: "backstop" } },
      { ...achat, tid: 13, liquidation: { liquidatedUser: "?" } },
      { ...achat, tid: 14, dir: "Liquidated Isolated Short" },
      { ...vente, tid: 15, liquidation: { liquidatedUser: b }, dir: "Liquidated Cross Short" },
      { ...achat, tid: 16, dir: "ADL" },
      { ...achat, tid: 17, dir: "Auto-Deleveraging" },
    ]);
    expect(await lireCloturesHl("BTC", signal)).toMatchObject({
      nbShort: 0, shortUsd: 0, nbLong: 1, longUsd: 200, tronque: true,
    });
  });

  it("conserve les clôtures avec un même tid à deux instants distincts", async () => {
    simuler(user => user === b ? [] : [achat, achat, { ...achat, time: debut }]);
    const r = await lireCloturesHl("BTC", signal);
    expect(r).toMatchObject({ nbShort: 2, shortUsd: 400 });
    expect(r.tranches[0]?.nbShort).toBe(1);
    expect(r.tranches.at(-1)?.nbShort).toBe(1);
  });

  it("produit 60 minutes disjointes sur l’heure glissante et conserve la casse du perpétuel", async () => {
    const coin = "kPEPE";
    const requetes = simuler(() => [debut - 1, debut, debut + 59_999, debut + 60_000, fin, fin + 1]
      .map((time, tid) => ({ ...vente, coin, time, tid })), [{ ...echange, users: [a], coin }], coin);
    const r = await lireCloturesHl("KPEPE", signal);
    expect(requetes[1]).toMatchObject({ coin });
    expect(r).toMatchObject({ coin, nbLong: 4, longUsd: 800 });
    expect(r.tranches).toHaveLength(60);
    expect(r.tranches[0]).toEqual({ debut, fin: debut + 60_000, nbLong: 2, longUsd: 400, nbShort: 0, shortUsd: 0 });
    expect(r.tranches[1]?.nbLong).toBe(1);
    expect(r.tranches.at(-1)).toMatchObject({ fin, nbLong: 1 });
    expect(r.tranches.reduce((v, t) => v + t.longUsd, 0)).toBe(r.longUsd);
  });

  it("retrouve le perpétuel kPEPE de la paire 1000PEPE sans multiplier deux fois le montant", async () => {
    const coin = "kPEPE";
    const requetes = simuler(() => [{ ...achat, coin }], [{ ...echange, users: [a], coin }], coin);
    const r = await lireCloturesHl("1000PEPE", signal);
    expect(requetes[1]).toMatchObject({ coin });
    expect(r).toMatchObject({ coin, nbShort: 1, shortUsd: 200 });
  });

  it("distingue marché absent, échantillon vide, compte lisible sans clôture et panne totale", async () => {
    const requetes = simuler(() => [], []);
    await expect(lireCloturesHl("ETH", signal)).rejects.toThrow(/Hyperliquid/);
    expect(requetes).toHaveLength(1);
    expect(await lireCloturesHl("BTC", signal)).toMatchObject({ comptesLus: 0, comptesDemandes: 0 });
    simuler(() => []);
    expect(await lireCloturesHl("BTC", signal)).toMatchObject({ comptesLus: 2, nbLong: 0, nbShort: 0 });
    simuler(() => ({}));
    await expect(lireCloturesHl("BTC", signal)).rejects.toThrow(/impossible/);
    simuler(() => [{ coin: "BTC", px: "?" }, null]);
    await expect(lireCloturesHl("BTC", signal)).rejects.toThrow(/impossible/);
  });

  it("préserve les lignes lisibles en cas de compte absent, page plafonnée et ligne invalide", async () => {
    simuler(user => user === b ? new Response(null, { status: 503 }) : [
      achat, { ...vente, tid: 15, px: "?" }, ...Array(1998).fill({ ...vente, coin: "ETH" }),
    ]);
    expect(await lireCloturesHl("BTC", signal)).toMatchObject({
      nbShort: 1, nbLong: 0, tronque: true, comptesLus: 1, comptesDemandes: 2,
    });
  });

  it("arrête le lot sans publier de relevé en cas d’annulation", async () => {
    const controle = new AbortController();
    const requetes = simuler(() => { controle.abort(); return [achat]; });
    await expect(lireCloturesHl("BTC", controle.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(requetes).toHaveLength(3);
  });

  it("coupe le lot après 429 et conserve la partie reçue", async () => {
    const requetes = simuler(user => user === a ? [vente] : new Response(null, { status: 429 }),
      [echange, { ...echange, tid: 20, users: [a, c] }]);
    expect(await lireCloturesHl("BTC", signal)).toMatchObject({
      limite: true, nbLong: 1, comptesLus: 1, comptesDemandes: 3,
    });
    await expect(lireCloturesHl("BTC", signal)).rejects.toThrow(/429/);
    expect(requetes).toHaveLength(4);
  });
});
