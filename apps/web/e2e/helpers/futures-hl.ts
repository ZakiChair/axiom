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
