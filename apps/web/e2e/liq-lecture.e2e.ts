import { expect, test, type Page } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";
import { preparerPrereglages } from "./helpers/prereglages-indicateurs";

async function ouvrir(page: Page, vide = false) {
  const now = Date.UTC(2026, 11, 18, 14);
  await page.clock.setFixedTime(now);
  await bouchonnerReseau(page);
  await preparerPrereglages(page);
  await page.route("**/health", r => r.fulfill({ json: {
    ok: true, service: "axiomd", apiVersion: 1, version: "0.1.0", capabilities: ["liquidations"],
  } }));
  const donnees = [
    { t: now - 3_900_000, venue: "binance", side: "long", price: 100, qty: 20, usd: 2000 },
    { t: now - 1_800_000, venue: "okx", side: "short", price: 101, qty: 2, usd: 202 },
    { t: now - 16_100, venue: "bybit", side: "long", price: 102, qty: 4, usd: 408 },
    { t: now - 15_500, venue: "binance", side: "long", price: 103, qty: 1, usd: 103 },
  ];
  await page.route("**/liquidations/BTCUSDT*", r => {
    const depuis = Number(new URL(r.request().url()).searchParams.get("depuis"));
    return r.fulfill({ json: { bybitPosition: true, liquidations: vide ? [] : donnees.filter(d => d.t >= depuis) } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Fonctions", exact: true }).click();
  await page.getByRole("menuitem", { name: /^LIQ/ }).click();
  return page.locator('[data-window-id="liquidations"]');
}

test("LIQ distingue montant, prix et côté sur la période choisie, avec lecture au clavier", async ({ page }) => {
  const liq = await ouvrir(page);
  const bilan = liq.locator(".liq-bilan");
  await expect(bilan).toContainText("$713.00");
  await expect(bilan).toContainText(/ventes forcées\s*\$511.00/);
  await expect(bilan).toContainText(/rachats forcés\s*\$202.00/);
  const trace = liq.getByRole("slider");
  await expect(trace).toHaveAttribute("aria-valuetext", /longs \$511.00/);
  await trace.press("Home");
  await expect(trace).toHaveAttribute("aria-valuetext", /Aucune observation/);
  await liq.getByRole("button", { name: "Pic", exact: true }).click();
  await expect(trace).toHaveAttribute("aria-valuetext", /longs \$511.00/);
  await liq.getByRole("button", { name: "Par prix" }).click();
  await expect(trace).toHaveAttribute("aria-valuetext", /^102.00.*longs \$408.00/);
  await trace.press("End");
  await expect(trace).toHaveAttribute("aria-valuetext", /^103.00.*longs \$103.00/);
  await liq.getByRole("button", { name: "5m", exact: true }).click();
  await expect(bilan).toContainText("$511.00");
  await liq.getByRole("button", { name: "Historique", exact: true }).click();
  await expect(bilan).toContainText("$2.71K");
  await expect(liq.locator(".liq-table")).toContainText("100.00");
});

test("LIQ attend des observations sans annoncer des totaux nuls", async ({ page }) => {
  const liq = await ouvrir(page, true);
  await expect(liq).toContainText("En attente de liquidations");
  await expect(liq).not.toContainText("$0.00");
  await liq.getByRole("button", { name: "Historique", exact: true }).click();
  await expect(liq).toContainText("Aucune liquidation enregistrée");
});

test.describe("LIQ tactile", () => {
  test.use({ viewport: { width: 320, height: 740 }, hasTouch: true, isMobile: true });
  test("à 320 px les barres restent visibles et les deux montants sont accessibles sans défilement horizontal", async ({ page }) => {
    const liq = await ouvrir(page);
    const trace = liq.getByRole("slider");
    await expect(trace).toBeInViewport({ ratio: 1 });
    await trace.tap({ position: { x: 1, y: 18 } });
    await expect(trace).toHaveAttribute("aria-valuenow", "1");
    const groupe = liq.getByTitle(/^Cascade/);
    await groupe.tap();
    await expect(groupe).toHaveAttribute("aria-expanded", "true");
    await expect(liq.getByTitle("Voir sur le graphe").first()).toContainText("$103.00");
    await liq.getByTitle("Voir sur le graphe").first().tap();
    await expect(liq.getByRole("button", { name: "Sur le graphe" })).toHaveAttribute("aria-pressed", "true");
    const sansDebordement = () => liq.locator(".liq-table, .liq-contenu").evaluateAll(elements =>
      elements.length === 2 && elements.every(e => e.clientWidth === e.scrollWidth));
    await expect.poll(sansDebordement).toBe(true);
    await liq.getByRole("button", { name: "Historique", exact: true }).tap();
    await expect(liq.locator(".liq-table")).toContainText("$2.00K");
    await expect.poll(sansDebordement).toBe(true);
  });
});
