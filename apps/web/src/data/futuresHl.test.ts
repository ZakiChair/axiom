import { afterEach, describe, expect, it, vi } from "vitest";
import { adresseHlValide, chargerActiviteHl, chargerMarchesHl } from "./futuresHl";

const a = "0x" + "ab".repeat(20);
const b = "0x" + "cd".repeat(20);
const c = "0x" + "ef".repeat(20);
const d = "0x" + "01".repeat(20);
const signal = new AbortController().signal;
const etat = { assetPositions: [] };
const maintenant = Date.now();
const trade = { coin: "BTC", px: "100", sz: "2", time: maintenant, tid: 10, users: [a, b] };
const fill = { coin: "BTC", px: "100", sz: "2", time: maintenant, tid: 11, startPosition: "0", side: "B" };

function simuler(repondre: (corps: { type: string; user?: string }) => unknown) {
  const requetes: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const corps = JSON.parse(String(init.body));
    requetes.push(corps);
    const reponse = repondre(corps);
    return reponse instanceof Response ? reponse : Response.json(reponse);
  }));
  return requetes;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("perpétuels Hyperliquid", () => {
  it("associe les contextes par indice avant de retirer les actifs radiés et respecte la casse", async () => {
    const requetes = simuler(() => [
      { universe: [{ name: "AAA", isDelisted: true }, { name: "kPEPE" }, { name: "C" }, { name: "D" }] },
      [
        { markPx: "888" },
        { markPx: "110", funding: "-0.002", openInterest: "50", dayNtlVlm: "45000", prevDayPx: "100" },
        { markPx: "50", funding: "", openInterest: null, dayNtlVlm: "0", prevDayPx: "0" },
        { markPx: "NaN" },
      ],
    ]);
    expect(await chargerMarchesHl(signal)).toEqual([
      { coin: "kPEPE", mark: 110, funding: -0.002, oiUsd: 5500, volume24hUsd: 45000, variation24hPct: expect.closeTo(10) },
      { coin: "C", mark: 50, funding: null, oiUsd: null, volume24hUsd: 0, variation24hPct: null },
    ]);
    expect(requetes).toEqual([{ type: "metaAndAssetCtxs" }]);
  });

  it("rejette un décalage entre les contextes et l'univers", async () => {
    simuler(() => [{ universe: [{ name: "BTC" }, { name: "ETH" }] }, [{ markPx: "100" }]]);
    await expect(chargerMarchesHl(signal)).rejects.toThrow();
  });

  it("choisit trois adresses distinctes par notionnel cumulé des trades uniques du seul actif", async () => {
    const requetes = simuler(({ type, user }) => {
      if (type === "recentTrades") return [
        trade, trade,
        { ...trade, tid: 11, users: [a, c], sz: "4" },
        { ...trade, tid: 12, users: [d, c], sz: "3" },
        { ...trade, tid: 13, users: [b, "xx"], coin: "ETH", sz: "99" },
      ];
      if (type === "userFillsByTime") return user === d ? [] : [fill];
      return user === a ? { assetPositions: [
        { position: { coin: "ETH", szi: "1", positionValue: "700" } },
        { position: { coin: "BTC", szi: "-1.2", entryPx: "95", positionValue: "120", leverage: { value: 4 },
          liquidationPx: null, unrealizedPnl: "-6" } },
      ] } : etat;
    });
    const r = await chargerActiviteHl("BTC", signal);
    expect(r).toMatchObject({ adresses: [c, a, d], nbPositionsLues: 3, nbHistoriquesLus: 3, tronque: false, limite: false });
    expect(r.positions).toEqual([{ coin: "BTC", adresse: a, sens: "short", quantite: 1.2, entree: 95, notionnel: 120,
      levier: 4, liquidation: null, pnl: -6 }]);
    expect(r.mouvements).toHaveLength(2); // Le même tid peut concerner deux comptes distincts.
    expect(requetes).toHaveLength(7);
    expect(requetes[0]).toEqual({ type: "recentTrades", coin: "BTC" });
    expect(requetes).toContainEqual({ type: "userFillsByTime", user: c, startTime: r.fin - 3_600_000, endTime: r.fin, aggregateByTime: false });
  });

  it("distingue ouverture, renfort, réduction, clôture et les deux jambes d'un retournement", async () => {
    const requetes = simuler(({ type }) => type === "clearinghouseState"
      ? { assetPositions: [{ position: { coin: "BTC", szi: "3", positionValue: "300", liquidationPx: "60" } }] }
      : [
        fill, fill, { ...fill, tid: 12, startPosition: "2" },
        { ...fill, tid: 13, startPosition: "4", side: "A" },
        { ...fill, tid: 14, startPosition: "2", side: "A", sz: "5" },
        { ...fill, tid: 15, startPosition: "-3", side: "A" },
        { ...fill, tid: 16, startPosition: "-5" },
        { ...fill, tid: 17, startPosition: "-3", sz: "3" },
      ]);
    const r = await chargerActiviteHl("BTC", signal, a);
    expect(r.positions[0]).toMatchObject({ sens: "long", liquidation: 60, pnl: null });
    expect(requetes).toHaveLength(2);
    expect(r.mouvements.map(m => [m.action, m.sens, m.quantite, m.notionnel])).toEqual([
      ["ouverture", "long", 2, 200], ["renfort", "long", 2, 200], ["reduction", "long", 2, 200],
      ["cloture", "long", 2, 200], ["ouverture", "short", 3, 300], ["renfort", "short", 2, 200],
      ["reduction", "short", 2, 200], ["cloture", "short", 3, 300],
    ]);
    expect(new Set(r.mouvements.map(m => m.id)).size).toBe(8);
    expect(r.mouvements.some(m => m.liquidation)).toBe(false);
  });

  it("n'attribue la liquidation qu'à la jambe sortante du compte liquidé et trie par date décroissante", async () => {
    simuler(({ type }) => type === "clearinghouseState" ? etat : [
      { ...fill, startPosition: "-4", liquidation: { liquidatedUser: b }, time: maintenant - 1 },
      { ...fill, tid: 12, startPosition: "-1", liquidation: { liquidatedUser: a } },
      { ...fill, tid: 13, startPosition: "-2", liquidation: { method: "backstop" }, time: maintenant - 2 },
    ]);
    const r = await chargerActiviteHl("BTC", signal, a);
    expect(r.mouvements.map(m => [m.sens, m.action, m.liquidation])).toEqual([
      ["short", "cloture", true], ["long", "ouverture", false],
      ["short", "reduction", false], ["short", "cloture", false],
    ]);
    expect(r.liquidations).toEqual([expect.objectContaining({ adresse: a, sens: "short", quantite: 1, contrepartie: false })]);
  });

  it("déduplique les deux côtés d'une liquidation et identifie les contreparties sans les attribuer au compte", async () => {
    // Les deux fills d'un backstop portent le même dir, avec des side opposés.
    const achat = { ...fill, dir: "Liquidated Cross Long", liquidation: { liquidatedUser: b, method: "backstop" } };
    const vente = { ...achat, startPosition: "2", side: "A" };
    simuler(({ type, user }) => {
      if (type === "recentTrades") return [trade];
      if (type === "clearinghouseState") return etat;
      return user === a ? [
        achat,
        { ...achat, tid: 21, liquidation: { liquidatedUser: c } },
        { ...vente, tid: 22, liquidation: { liquidatedUser: d } },
      ] : [vente];
    });
    const r = await chargerActiviteHl("BTC", signal);
    expect(r.liquidations.map(l => [l.adresse, l.sens, l.contrepartie, l.notionnel])).toEqual([
      [b, "long", false, 200], [c, "long", true, 200], [d, "short", true, 200],
    ]);
    expect(r.mouvements.filter(m => m.liquidation).map(m => m.adresse)).toEqual([b]);
    expect((await chargerActiviteHl("BTC", signal, a)).liquidations).toEqual([]);
  });

  it("écarte les autres actifs, les dates hors fenêtre et les données invalides sans fabriquer de mouvement", async () => {
    simuler(({ type }) => type === "clearinghouseState" ? etat : [
      { ...fill, coin: "kBTC" }, { ...fill, time: maintenant - 3_601_000 }, { ...fill, time: maintenant + 86_400_000 },
      { ...fill, side: "?" }, { ...fill, startPosition: null }, { ...fill, px: "Infinity" }, { ...fill, sz: "-1" }, fill,
    ]);
    const r = await chargerActiviteHl("BTC", signal, a);
    expect(r.mouvements).toHaveLength(1);
    expect(r.mouvements[0]).toMatchObject({ sens: "long", prix: 100, temps: maintenant });
  });

  it.each([
    ["état absent", {}],
    ["actif absent", { assetPositions: [{ position: { szi: "1", positionValue: "100" } }] }],
    ["actif vide", { assetPositions: [{ position: { coin: "  ", szi: "1", positionValue: "100" } }] }],
    ["actif numérique", { assetPositions: [{ position: { coin: 42, szi: "1", positionValue: "100" } }] }],
  ])("signale la limite des 2 000 exécutions avant filtrage et l’échec partiel du compte (%s)", async (_cas, invalide) => {
    simuler(({ type, user }) => {
      if (type === "recentTrades") return [trade];
      if (type === "clearinghouseState") return user === a ? etat : invalide;
      return user === a ? new Response(null, { status: 500 }) : Array(2000).fill({ ...fill, coin: "ETH" });
    });
    const r = await chargerActiviteHl("BTC", signal);
    expect(r).toMatchObject({ nbPositionsLues: 1, nbHistoriquesLus: 1, tronque: true, limite: false, mouvements: [] });
  });

  it("distingue une absence de trades, un flux sans adresses et une panne totale", async () => {
    simuler(() => []);
    expect(await chargerActiviteHl("BTC", signal)).toMatchObject({ adresses: [] });
    simuler(() => [{ ...trade, users: undefined }]);
    await expect(chargerActiviteHl("BTC", signal)).rejects.toThrow();
    simuler(() => new Response(null, { status: 503 }));
    await expect(chargerActiviteHl("BTC", signal, a)).rejects.toThrow();
  });

  it("ne transmet jamais une adresse invalide et arrête les requêtes sur annulation", async () => {
    const controle = new AbortController();
    const requetes = simuler(() => { controle.abort(); return [trade]; });
    expect(adresseHlValide(a)).toBe(true);
    await expect(chargerActiviteHl("BTC", signal, "0x" + "a".repeat(64))).rejects.toThrow();
    await expect(chargerActiviteHl("BTC", controle.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(requetes).toEqual([{ type: "recentTrades", coin: "BTC" }]);
  });

  it("arrête les lots au premier 429 et respecte Retry-After pour tous les appels du panneau", async () => {
    vi.useFakeTimers();
    const requetes = simuler(({ type }) => {
      if (type === "recentTrades") return [trade];
      if (type === "clearinghouseState") return etat;
      return new Response(null, { status: 429, headers: { "retry-after": "90" } });
    });
    const r = await chargerActiviteHl("BTC", signal);
    expect(r).toMatchObject({ adresses: [a, b], nbPositionsLues: 1, nbHistoriquesLus: 0, limite: true });
    vi.advanceTimersByTime(60_000);
    await expect(chargerMarchesHl(signal)).rejects.toThrow(/429/);
    expect(requetes).toHaveLength(3);
    vi.advanceTimersByTime(30_000);
    simuler(() => []);
    expect(await chargerActiviteHl("BTC", signal)).toMatchObject({ adresses: [] });
  });
});
