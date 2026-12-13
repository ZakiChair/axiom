import type { Page } from "@playwright/test";

export const adresseA = "0x" + "a".repeat(40);
export const adresseB = "0x" + "b".repeat(40);

/** Comptes fictifs. BTC a deux positions opposées, ETH aucune. */
export async function bouchonnerHyperliquid(page: Page): Promise<void> {
  await page.route("https://api.hyperliquid.xyz/info", async (route) => {
    const { type, coin, user } = route.request().postDataJSON();
    const a = user === adresseA;
    if (type === "metaAndAssetCtxs") {
      return route.fulfill({ json: [
        { universe: [{ name: "BTC" }, { name: "ETH" }, { name: "kPEPE" }] },
        [
          { markPx: "94721.4", funding: "0.0000125", openInterest: "18232", dayNtlVlm: "2794850197", prevDayPx: "92751" },
          { markPx: "3625.12", funding: "-0.00005", openInterest: "12478", dayNtlVlm: "901000000", prevDayPx: "3760" },
          { markPx: "0.00951", funding: "0", openInterest: "111111", dayNtlVlm: "930112", prevDayPx: "0.00948" },
        ],
      ] });
    }
    if (type === "recentTrades") {
      return route.fulfill({ json: coin === "kPEPE" ? [] : [
        { coin, side: "A", px: "94721.4", sz: "0.25", time: Date.now() - 500, tid: 7, users: [adresseA, adresseB] },
      ] });
    }
    if (type === "clearinghouseState") {
      const position = {
        coin: "BTC", szi: a ? "2.5" : "-1.25", entryPx: a ? "94200" : "94790",
        positionValue: a ? "236803.5" : "118401.75", liquidationPx: a ? "81103.2" : "112932",
        leverage: { value: a ? 7 : 5 }, unrealizedPnl: a ? "1303.5" : "85.75",
      };
      return route.fulfill({ json: { assetPositions: [{ position }] } });
    }
    if (type === "userFillsByTime") {
      const fill = (tid: number, side: string, px: string, sz: string, startPosition: string) => ({
        coin: "BTC", side, px, sz, startPosition, tid, time: Date.now() - (8 - tid) * 71_000,
      });
      return route.fulfill({ json: a ? [
        fill(1, "A", "93900", "1", "0"),
        fill(2, "B", "94110", "0.3", "-1"),
        fill(3, "B", "94150", "0.7", "-0.7"),
        fill(4, "B", "94200", "2.5", "0"),
      ] : [
        { ...fill(5, "A", "94010", "1", "1"), liquidation: { liquidatedUser: adresseB } },
        fill(6, "A", "94800", "1", "0"),
        fill(7, "A", "94750", "0.25", "-1"),
      ] });
    }
    return route.fallback();
  });
}

/** La consultation des archives reste indépendante de la disponibilité du direct. */
export async function bouchonnerArchiveHl(page: Page) {
  const premiere = Date.UTC(2025, 8, 16);
  const derniere = premiere + 123;
  const catalogue = { actifs: ["BTC", "xyz:NVDA"], premiere, derniere };
  let actif = false;
  await page.route("https://api.hyperliquid.xyz/info", r => r.fulfill({ status: 503 }));
  await page.route("**/health", r => r.fulfill({ json: {
    ok: true, service: "axiomd", apiVersion: 1, version: "0.1.0", capabilities: ["hl", "kv"],
  } }));
  await page.route("**/hlhistory", r => r.fulfill({ json: catalogue }));
  await page.route("**/kv/hl/historique", r => {
    if (r.request().method() !== "PUT") return r.fallback();
    actif = r.request().postDataJSON().actif;
    return r.fulfill({ json: { majA: Date.now() } });
  });
  await page.route("**/hlhistory/**", r => {
    const url = new URL(r.request().url());
    const coin = decodeURIComponent(url.pathname.split("/").at(-1)!);
    const nombre = (cle: string) => Number(url.searchParams.get(cle));
    const depuis = nombre("depuis"), jusqua = nombre("jusqua"), pas = nombre("pas");
    const limite = nombre("limite"), offset = nombre("offset");
    const compris = depuis <= derniere && derniere <= jusqua && url.searchParams.get("sens") !== "short";
    const total = compris ? 26 : 0;
    const position = url.searchParams.get("sens") !== "short";
    const compte = { adresse: adresseA, sens: "long", quantite: 0.5, usd: 25000, source: "reservoir" };
    const liquidations = Array.from({ length: total }, (_, tid) => ({
      ...compte, coin, tid, temps: derniere, prix: 50000, mark: 50001, methode: "market",
    })).slice(offset, offset + limite);
    return r.fulfill({ json: {
      ...catalogue, coin, depuis, jusqua, pas, limite, offset, total, liquidations,
      sources: compris ? ["reservoir"] : [],
      barres: compris ? [{ ts: Math.floor(derniere / pas) * pas, nbLong: total, nbShort: 0, longUsd: 25000 * total, shortUsd: 0 }] : [],
      positions: {
        actif, source: "reservoir", jour: premiere, jours: [premiere], connues: 1, lues: 1, erreurs: 0,
        premiere, derniere: premiere, nbLong: position ? 1 : 0, nbShort: 0, longUsd: position ? 25000 : 0, shortUsd: 0, sansSeuil: 0,
        nbNiveaux: position ? 1 : 0, niveaux: position ? [{ prix: 42123, sens: "long", nombre: 1, usd: 25000 }] : [],
        positions: position ? [{ ...compte, ts: premiere, entree: 55555, seuil: 42123, levier: 5, pnl: null }] : [],
      },
    } });
  });
}
