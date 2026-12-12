import { test, expect, type Page } from "@playwright/test";
import type { Chart } from "klinecharts";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

const klines = "**/api.binance.com/api/v3/klines*";
const prix = Array.from({ length: 200 }, (_, i) => {
  const t = Date.UTC(2025, 0, 1, i);
  return [t, "41999", "42100", "41800", String(41900 + i), "10", t + 3599999, "1000", 4, "5", "500", "0"];
});

test.beforeEach(async ({ page }) => {
  await bouchonnerReseau(page);
  await page.route(klines, r => r.fulfill({ json: prix }));
});

async function graphique(page: Page) {
  return page.evaluate(async () => {
    const importer = new Function("return import('/src/chart/drawing.ts')") as () => Promise<{ getActiveChart: () => Chart | null }>;
    const graphe = (await importer()).getActiveChart();
    return graphe && {
      type: graphe.getStyles().candle.type, n: graphe.getDataList().length,
      fin: graphe.getVisibleRange().to, espace: graphe.getBarSpace(),
    };
  });
}

test("le lien BTC ouvre une courbe, rétablit le cadrage et conserve la session normale", async ({ page }) => {
  await page.addInitScript(() => {
    if (location.search) localStorage.setItem("axiom:chartState:v1", JSON.stringify({
      exchange: "binance", symbol: "ETHUSDT", timeframe: "15m", indicators: [],
    }));
  });
  await page.goto("/?vue=courbe");
  await expect(page.locator(".terminal-price")).toHaveText("42,099.00");
  await expect.poll(() => graphique(page)).toMatchObject({ type: "area", n: 200 });
  await page.getByRole("button", { name: "Bougies", exact: true }).click();
  await expect.poll(() => graphique(page)).toMatchObject({ type: "candle_solid", n: 200 });
  await page.getByRole("button", { name: "Courbe", exact: true }).click();
  await page.evaluate(async () => {
    const importer = new Function("return import('/src/chart/drawing.ts')") as () => Promise<{ getActiveChart: () => Chart }>;
    const graphe = (await importer()).getActiveChart();
    graphe.setBarSpace(19);
    graphe.scrollToDataIndex(80);
  });
  await expect.poll(async () => (await graphique(page))?.espace).toBe(19);
  await page.getByRole("button", { name: "Recentrer le graphique" }).click();
  await expect.poll(() => graphique(page)).toMatchObject({ espace: 7, type: "area", fin: 200 });
  await page.getByRole("link", { name: "Retrouver ma session" }).click();
  await expect(page.getByRole("button", { name: "Ouvrir le terminal" })).toBeVisible();
  await expect(page.locator(".terminal-symbol")).toContainText("ETH/USDT");
  await expect(page.getByRole("button", { name: "Courbe", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("la courbe historique reste isolée lors d'une panne et disparaît à la reprise", async ({ page }) => {
  await page.goto("/?vue=courbe");
  await expect(page.locator(".terminal-price")).toHaveText("42,099.00");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("axiom:historiqueVisuel:v1"))).not.toBeNull();
  let panne = true;
  await page.route(klines, r => panne ? r.abort() : r.fallback());
  await page.reload();
  await expect(page.getByText("Historique enregistré · hors direct")).toBeVisible();
  await expect(page.locator(".chart-history")).toContainText("42,098.00");
  await expect(page.locator('[data-chart-status="error"]')).toBeVisible({ timeout: 15000 });
  await expect(page.locator(".terminal-price")).toHaveText("—");
  await expect.poll(() => graphique(page)).toMatchObject({ n: 0 });
  panne = false;
  await page.getByRole("button", { name: "Réessayer" }).click();
  await expect(page.locator(".terminal-price")).toHaveText("42,099.00");
  await expect(page.locator(".chart-history")).toHaveCount(0);
});

test("un refus immédiat du flux temps réel ne fait pas disparaître l’historique REST", async ({ page }) => {
  await page.addInitScript(() => {
    const WS = window.WebSocket;
    window.WebSocket = class extends WS {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (String(url).includes("@kline")) throw new DOMException("Connexion refusée", "SecurityError");
        super(url, protocols);
      }
    };
  });
  await page.goto("/?vue=courbe");
  await expect(page.locator(".terminal-price")).toHaveText("42,099.00");
  await expect.poll(() => graphique(page)).toMatchObject({ n: 200 });
  await expect(page.locator("[data-chart-status]")).toHaveCount(0);
});
