import { expect, test, type Page } from "@playwright/test";
import { preparerPrereglages } from "./helpers/prereglages-indicateurs";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

async function barres(page: Page) {
  await bouchonnerReseau(page);
  await preparerPrereglages(page);
  await page.addInitScript(() => {
    localStorage.setItem("axiom:chartState:v1", JSON.stringify({
      exchange: "binance", symbol: "BTCUSDT", timeframe: "1m", chartType: "candle_solid",
      indicators: ["liqParBougie", "liquidationsOi"].map((defId, couleurIdx) =>
        ({ defId, instanceId: defId, couleurIdx, params: {} })),
    }));
  });
  const fin = Date.UTC(2026, 8, 28, 12) / 1000;
  const history = Array.from({ length: 501 }, (_, i) =>
    ({ t: fin - (500 - i) * 60, l: i % 2 ? 1500 : 267500, s: i % 2 ? 140800 : 36100 }));
  await page.route("**/coinalyzeapi/v1/liquidation-history?*", r => r.fulfill({ json: [{ history }] }));
  await page.route("**/coinalyzeapi/v1/open-interest-history?*", r => r.fulfill({
    json: [{ history: history.map(({ t }) => ({ t, c: 8.5e9 })) }],
  }));
  await page.goto("/");
}

function traces(page: Page, id: string) {
  return page.evaluate(async (id) => {
    const { getActiveChart } = await import("/src/chart/drawing.ts");
    const c = getActiveChart();
    const pane = c?.getIndicatorByPaneId("axiom_" + id, "AXIOM_" + id);
    if (!pane?.result?.at(-1)?.shorts) return [];
    return pane.figures.map((f: { key: string }) => f.key).sort();
  }, id);
}

for (const width of [1440, 320]) {
  test.describe('Légende des liquidations à ' + width + ' px', () => {
    test.use({ viewport: { width, height: width === 320 ? 740 : 900 }, isMobile: width === 320, hasTouch: width === 320 });
    test("les deux côtés sont lisibles seuls, les courbes restent accessibles indépendamment", async ({ page }) => {
      await barres(page);
      const deuxCotes = ["longs", "shorts"];
      await expect.poll(() => traces(page, "liqParBougie")).toEqual(deuxCotes);
      await expect.poll(() => traces(page, "liquidationsOi")).toEqual(deuxCotes);
      if (width === 320) await page.getByRole("button", { name: /^Commandes de Intensité des liquidations/ }).tap();
      const courbes = page.getByRole("button", { name: "Total et solde des liquidations en pourcentage de l’intérêt ouvert" });
      await expect(courbes).toBeInViewport({ ratio: 1 });
      await courbes.click();
      await expect(courbes).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => traces(page, "liquidationsOi")).toEqual(["longs", "net", "shorts", "total"]);
      expect(await traces(page, "liqParBougie")).toEqual(deuxCotes);
      await courbes.click();
      await expect.poll(() => traces(page, "liquidationsOi")).toEqual(deuxCotes);
    });
  });
}
