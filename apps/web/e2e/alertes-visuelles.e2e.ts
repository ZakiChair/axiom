import { expect, test, type Page } from "@playwright/test";
import { BOUGIES, ouverture, preparerAxisAlertes } from "./helpers/axis-alertes-telephone";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

const panneau = (page: Page) => page.locator('[data-panel="Alertes"]');
const maintenant = ouverture(500);
const def = {
  id: "a", symbol: "BTCUSDT", source: "binance", actif: true, arme: true,
  condition: { type: "prix-croise", niveau: 65000, sens: "hausse" }, declenchements: [],
};

async function ouvrir(page: Page, alertes: unknown[] = []) {
  await bouchonnerReseau(page);
  await preparerAxisAlertes(page, { servies: 500, maintenant, alertes });
  await page.goto("/");
  if (page.viewportSize()!.width < 500) await page.getByRole("button", { name: "Panneaux", exact: true }).tap();
  await panneau(page).getByRole("button", { name: /^Alertes/ }).click();
}

test("un raccourci prépare le niveau, puis seule la validation crée l’alerte", async ({ page }, testInfo) => {
  await ouvrir(page);
  const p = panneau(page);
  const niveau = p.getByPlaceholder("Niveau");
  const ajouter = p.getByRole("button", { name: "Ajouter sur BTCUSDT" });
  await ajouter.click();
  await expect(p.getByRole("alert")).toHaveText("Niveau requis.");
  await p.getByRole("button", { name: "−1 %" }).click();
  expect(Number(await niveau.inputValue())).toBeCloseTo(BOUGIES[499]![4] * 0.99, 2);
  await expect(p.getByLabel("Sens du franchissement")).toHaveValue("baisse");
  await expect(p.locator("[data-alerte]")).toHaveCount(0);
  const symbole = p.getByLabel("Symbole de l’alerte");
  await symbole.fill("ETHUSDT");
  await expect(niveau).toHaveValue("");
  await expect(p.getByRole("group", { name: "Préremplir le niveau" })).toHaveCount(0);
  await symbole.fill("");
  await p.getByRole("button", { name: "+5 %" }).click();
  await expect(p.getByLabel("Sens du franchissement")).toHaveValue("hausse");
  await ajouter.click();
  await expect(p.locator("[data-ecart-prix]")).toHaveText("Seuil à +5,00 % du graphe");
  await p.getByRole("button", { name: "Journal (0)" }).click();
  await expect(p).toContainText("Aucun déclenchement.");
  await p.getByRole("button", { name: "Journal (0)" }).click();
  await p.screenshot({ path: testInfo.outputPath("alertes-bureau.png") });
});

test.describe("suivi tactile", () => {
  test.use({ isMobile: true, hasTouch: true });
  for (const width of [320, 390]) {
    test(`tri, pause et réactivation à ${width} px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
      await page.addInitScript((id) => localStorage.setItem("axiom:theme", id), width === 320 ? "latte" : "mocha");
      await ouvrir(page, [def, { ...def, id: "b", actif: false, source: "bybit" }, { ...def, id: "c", actif: false, expireTs: maintenant - 1 }]);
      const p = panneau(page);
      const filtre = p.getByRole("group", { name: "Filtrer les alertes" });
      const lignes = p.locator("[data-alerte]");
      await expect(lignes).toHaveCount(3);
      await expect(lignes.nth(1).locator("[data-ecart-prix]")).toHaveCount(0);
      await filtre.getByRole("button", { name: "Expirées 1" }).tap();
      await expect(lignes).toHaveCount(1);
      await expect(lignes).toContainText("expirée");
      await filtre.getByRole("button", { name: "En pause 1" }).tap();
      await p.getByRole("button", { name: "Reprendre" }).tap();
      await filtre.getByRole("button", { name: "Activées 2" }).tap();
      await expect(lignes).toHaveCount(2);
      await lignes.first().getByRole("button", { name: "Pause" }).tap();
      await expect(lignes).toHaveCount(1);
      await filtre.getByRole("button", { name: "Toutes 3" }).tap();
      await expect(p.getByRole("group", { name: "Préremplir le niveau" })).toBeVisible();
      expect(await p.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      await filtre.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath("suivi-" + width + ".png") });
      await p.getByRole("button", { name: "+ Nouvelle alerte" }).tap();
      await expect(p.getByPlaceholder("Niveau")).toBeFocused();
      await page.screenshot({ path: testInfo.outputPath("creation-" + width + ".png") });
    });
  }
});

test("les seuils d’une composition gardent leur marché malgré un changement de place ou de symbole", async ({ page }) => {
  await ouvrir(page);
  const p = panneau(page);
  const changer = (exchange: "binance" | "bybit", symbol: string) => page.evaluate(async (marche) => {
    const chemin = "/src/store/market.ts";
    const { marketStore } = await import(chemin);
    marketStore.getState().setMarket({ ...marche, timeframe: "4h" });
  }, { exchange, symbol });
  const ajouter = p.getByRole("button", { name: /Ajouter à la composition/ });
  const creer = p.getByRole("button", { name: "Créer l'alerte composée (2/4)" });
  await p.getByRole("checkbox", { name: "Composer (ET)" }).check();
  await p.getByRole("button", { name: "+1 %" }).click();
  const bas = Number(await p.getByPlaceholder("Niveau").inputValue());
  await ajouter.click();
  await p.getByRole("button", { name: "+5 %" }).click();
  const haut = Number(await p.getByPlaceholder("Niveau").inputValue());
  await ajouter.click();

  // Servir la place choisie pour éviter le repli automatique sur les bougies de Binance.
  await page.route("**/api.bybit.com/v5/market/kline*", route => route.fulfill({
    json: { retCode: 0, result: { list: BOUGIES.slice(0, 500).reverse().map(b => b.slice(0, 6).map(String)) } },
  }));
  await changer("bybit", "BTCUSDT");
  await expect(page.getByLabel("Source automatique")).toContainText("Bybit");
  await expect(ajouter).toBeDisabled();
  await creer.click();
  await expect(p.locator("[data-alerte]")).toHaveCount(0);
  await expect(p.getByRole("alert")).toContainText("BTCUSDT");
  await expect(p.getByRole("alert")).toContainText(/binance/i);
  await p.getByPlaceholder("Niveau").fill("100");
  await p.getByPlaceholder("Niveau").press("Enter");
  await expect(p.getByRole("listitem")).toHaveCount(2);
  await expect(p.getByRole("group", { name: "Préremplir le niveau" })).toHaveCount(0);
  await page.unroute("**/api.bybit.com/v5/market/kline*");
  await changer("binance", "ETHUSDT");
  await expect(page.locator(".terminal-symbol strong")).toHaveText("ETH/USDT");
  await expect(ajouter).toBeDisabled();
  await expect(p.getByPlaceholder("Niveau")).toHaveValue("");
  await expect(p.getByLabel("Symbole de l’alerte")).toHaveValue("BTCUSDT");
  await expect(p.getByRole("group", { name: "Préremplir le niveau" })).toHaveCount(0);
  await changer("binance", "BTCUSDT");
  await expect(ajouter).toBeEnabled();
  await creer.click();
  await expect(p.locator("[data-alerte]")).toHaveCount(1);
  const defs = await page.evaluate(() => JSON.parse(localStorage.getItem("axiom:alerts:v1")!).defs);
  expect(defs).toMatchObject([{ symbol: "BTCUSDT", source: "binance", condition: { type: "composite", conditions: [
    { type: "prix-croise", niveau: bas, sens: "hausse" }, { type: "prix-croise", niveau: haut, sens: "hausse" },
  ] } }]);
});

test("un ratio conserve ses deux sources et permet encore une alerte globale", async ({ page }) => {
  await ouvrir(page);
  const p = panneau(page);
  const ratio = "binance:BTCUSDT|/|binance:ETHUSDT";
  await page.evaluate(async symbol => {
    const chemin = "/src/store/market.ts";
    const { marketStore } = await import(chemin);
    marketStore.getState().setMarket({ exchange: "synthetic", symbol, timeframe: "4h" });
  }, ratio);
  await expect(p.getByLabel("Symbole de l’alerte")).toHaveAttribute("placeholder", ratio);
  await p.getByPlaceholder("Niveau").fill("32");
  await p.getByRole("button", { name: "Ajouter sur " + ratio }).click();
  await p.getByLabel("Type d’alerte").selectOption("regime-seuil");
  await p.getByRole("button", { name: "Ajouter (régime global)" }).click();
  await expect(p.locator("[data-alerte]")).toHaveCount(2);
  const defs = await page.evaluate(() => JSON.parse(localStorage.getItem("axiom:alerts:v1")!).defs);
  expect(defs).toMatchObject([
    { symbol: ratio, source: "synthetic", condition: { type: "prix-croise", niveau: 32 } },
    { symbol: "BTCUSDT", source: "binance", condition: { type: "regime-seuil" } },
  ]);
});
