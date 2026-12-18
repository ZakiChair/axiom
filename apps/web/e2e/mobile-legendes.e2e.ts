import { expect, test } from "@playwright/test";
import { preparerPrereglages, lirePaneAnalyse } from "./helpers/prereglages-indicateurs";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

test("à 320 px, le bouton Indicateurs et les commandes laissent les valeurs du MACD visibles", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await bouchonnerReseau(page);
  await preparerPrereglages(page);
  await page.addInitScript(() => {
    localStorage.setItem("axiom:chartState:v1", JSON.stringify({
      exchange: "binance", symbol: "BTCUSDT", timeframe: "1m", chartType: "candle_solid",
      indicators: ["ema", "macd", "rsi"].map((defId, couleurIdx) => ({ instanceId: defId, defId, params: {}, couleurIdx })),
    }));
  });
  await page.goto("/");
  await expect.poll(async () => (await lirePaneAnalyse(page, "macd"))?.dernier?.hist).toBeDefined();
  const outils = page.getByRole("button", { name: /^Commandes de MACD/ });
  const fermer = page.getByRole("button", { name: /^Fermer MACD/ });
  await expect(outils).toHaveAttribute("aria-expanded", "false");
  await expect(fermer).toBeHidden();
  const calques = (await page.getByRole("button", { name: /^Indicateurs \(1\)/ }).boundingBox())!;
  const commandes = (await outils.boundingBox())!;
  expect(calques.y + calques.height).toBeLessThan(commandes.y);
  expect(commandes.width).toBeGreaterThanOrEqual(44);
  expect(commandes.height).toBeGreaterThanOrEqual(44);
  expect(commandes.x).toBeGreaterThanOrEqual(168);

  await outils.tap();
  await expect(fermer).toBeInViewport();
  await fermer.press("Escape");
  await expect(fermer).toBeHidden();
  await expect(outils).toBeFocused();

  await outils.tap();
  await fermer.tap();
  await expect(outils).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Commandes de RSI/ })).toBeInViewport();
});

test("remplacer les deux indicateurs inférieurs conserve la hauteur réelle des bougies", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await bouchonnerReseau(page);
  await preparerPrereglages(page);
  await page.goto("/");
  await expect(page.getByRole("button", { name: /^Indicateurs \(1\)/ })).toBeVisible();
  for (const ids of [["ema", "waddahAttar", "adx"], ["gmma", "ttmSqueeze", "macd"]]) {
    await page.evaluate(async ids => {
      const { indicatorsStore } = await import("/src/store/indicators.ts");
      indicatorsStore.getState().setAll(ids.map((defId, couleurIdx) => ({ defId, instanceId: defId, params: {}, couleurIdx })));
    }, ids);
    await expect.poll(async () => (await lirePaneAnalyse(page, ids[2]!))?.canvas).toBe(true);
    await expect.poll(() => page.evaluate(async () => {
      const { getActiveChart } = await import("/src/chart/drawing.ts");
      const prix = getActiveChart()?.getDom("candle_pane", "main");
      const couches = prix?.querySelectorAll("canvas");
      return !!couches?.length && [...couches].every(c => c.clientHeight === prix.clientHeight && c.clientWidth === prix.clientWidth);
    })).toBe(true);
  }
});
