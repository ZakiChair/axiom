import { expect, test, type Page } from "@playwright/test";
import { adresseA, adresseB, bouchonnerHyperliquid } from "./helpers/futures-hl";
import { preparerPrereglages } from "./helpers/prereglages-indicateurs";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

const fin = Date.UTC(2026, 8, 28, 12, 0, 30);
const ouvrir = { name: "Clôtures hors liquidation", exact: true };
const vue = (page: Page) => page.getByRole("region", { name: "Clôtures Hyperliquid" });

async function preparer(page: Page, mode: "panneau" | "carte" | "fenetre") {
  await bouchonnerReseau(page);
  await preparerPrereglages(page);
  await bouchonnerHyperliquid(page);
  await page.clock.setFixedTime(fin);
  await page.addInitScript(mode => {
    const indicateurs = mode === "panneau" ? ["liqParBougie", "liquidationsOi"] : [];
    localStorage.setItem("axiom:chartState:v1", JSON.stringify({
      exchange: "binance", symbol: "BTCUSDT", timeframe: "1m", chartType: "candle_solid",
      indicators: indicateurs.map((defId, couleurIdx) => ({ defId, instanceId: defId, couleurIdx, params: {} })),
    }));
    if (mode === "carte") localStorage.setItem("axiom:sessionUi:v1", JSON.stringify({ liqHeatmap: true }));
  }, mode);
  const history = Array.from({ length: 501 }, (_, i) => ({
    t: Math.floor(fin / 60000) * 60 - (500 - i) * 60, l: 330, s: 440, c: 1_000_000,
  }));
  await page.route("**/coinalyzeapi/v1/*-history?*", r => r.fulfill({ json: [{ history }] }));
  const lectures: string[] = [];
  await page.route("https://api.hyperliquid.xyz/info", async route => {
    const { type, user } = route.request().postDataJSON();
    if (type !== "userFillsByTime") return route.fallback();
    lectures.push(user);
    const fill = (tid: number, side: string, sz: string, startPosition: string) =>
      ({ coin: "BTC", side, px: "110", sz, startPosition, tid, time: fin - tid * 63_000 });
    const short = fill(1, "B", "2", "-2");
    return route.fulfill({ json: user === adresseA
      ? [short, short, fill(2, "A", "5", "3"), fill(3, "A", "1", "7")]
      : [{ ...fill(4, "B", "6", "-6"), liquidation: { liquidatedUser: adresseB } }, fill(5, "B", "7", "0")] });
  });
  await page.goto("/");
  await expect(page.locator("[data-chart-banner]")).toBeVisible();
  return lectures;
}

async function verifierMontants(page: Page) {
  const fiche = vue(page);
  // 2 unités de short rachetées et seulement 3 unités du long vendues lors du retournement.
  const totaux = fiche.locator(".clh-totaux > div");
  const shorts = totaux.filter({ hasText: "Shorts clôturés" });
  const longs = totaux.filter({ hasText: "Longs clôturés" });
  await expect(shorts).toContainText("$220.00");
  await expect(shorts).toContainText("1 rachat");
  await expect(longs).toContainText("$330.00");
  await expect(longs).toContainText("1 vente");
  await expect(fiche).not.toContainText("$660.00");
  await expect(fiche).not.toContainText(adresseA);
  await expect(fiche).not.toContainText(adresseB);
  await expect(fiche.getByRole("slider", { name: "Clôtures par minute" })).toBeVisible();
  expect(await fiche.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
}

test("Liquidations USD et intensité OI donnent accès au même relevé de clôtures sans modifier les barres", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const lectures = await preparer(page, "panneau");
  const boutons = page.locator(".legende-panneau").getByRole("button", ouvrir);
  await expect(boutons).toHaveCount(2);
  expect(lectures).toEqual([]);
  await boutons.first().click();
  await expect(boutons.first()).toHaveAttribute("aria-pressed", "true");
  await verifierMontants(page);
  const curseur = vue(page).getByRole("slider");
  const avant = await curseur.getAttribute("aria-valuenow");
  await curseur.press("Home");
  await curseur.press("ArrowRight");
  expect(await curseur.getAttribute("aria-valuenow")).not.toBe(avant);
  await vue(page).getByRole("button", { name: "Fermer les clôtures" }).click();
  await expect(boutons.first()).toHaveAttribute("aria-pressed", "false");
  await boutons.nth(1).click();
  await verifierMontants(page);
  expect(lectures.sort()).toEqual([adresseA, adresseB]);
  const barres = await page.evaluate(async () => {
    const { getActiveChart } = await import("/src/chart/drawing.ts");
    const indi = getActiveChart()!.getIndicatorByPaneId("axiom_liqParBougie", "AXIOM_liqParBougie");
    return indi.result.at(-1);
  });
  expect(barres).toMatchObject({ shorts: 440, longs: -330 });
  await page.keyboard.press("Escape");
  await expect(boutons.nth(1)).toBeFocused();
  await expect(vue(page)).toHaveCount(0);
});

test("le bouton de la carte suit le marché et ne réutilise pas les chiffres du BTC sur ETH", async ({ page }) => {
  const lectures = await preparer(page, "carte");
  const bouton = page.locator("[data-chart-banner]").getByRole("button", ouvrir);
  await bouton.click();
  await verifierMontants(page);
  await page.route("https://api.hyperliquid.xyz/info", r => r.request().postDataJSON().type === "recentTrades"
    ? r.fulfill({ json: [] }) : r.fallback());
  await page.evaluate(async () => {
    const { marketStore } = await import("/src/store/market.ts");
    marketStore.getState().setMarket({ exchange: "binance", symbol: "ETHUSDT", timeframe: "1m" });
  });
  await expect(vue(page)).toHaveCount(0);
  await bouton.click();
  await expect(vue(page)).toContainText("ETH");
  await expect(vue(page)).not.toContainText("$220.00");
  expect(lectures).toHaveLength(2);
});

test.describe("téléphone", () => {
  test.use({ viewport: { width: 320, height: 740 }, isMobile: true, hasTouch: true });
  test("les commandes de l’indicateur permettent de consulter les deux côtés au toucher", async ({ page }) => {
    await preparer(page, "panneau");
    await page.getByRole("button", { name: /^Commandes de Liquidations par bougie/ }).tap();
    const bouton = page.locator(".legende-panneau").getByRole("button", ouvrir);
    await expect(bouton).toBeInViewport({ ratio: 1 });
    await bouton.tap();
    await verifierMontants(page);
    await expect(vue(page)).toBeInViewport();
    const curseur = vue(page).getByRole("slider");
    await curseur.tap({ position: { x: 2, y: 6 } });
    await vue(page).getByRole("button", { name: "Fermer les clôtures" }).tap();
    await expect(vue(page)).toHaveCount(0);
  });
  test("la fenêtre LIQ ouvre les clôtures même sans carte et sans indicateur", async ({ page }) => {
    const lectures = await preparer(page, "fenetre");
    await page.getByRole("button", { name: "Fonctions", exact: true }).tap();
    await page.getByRole("menuitem", { name: /^LIQ/ }).tap();
    const liq = page.locator('[data-window-id="liquidations"]');
    await liq.getByRole("button", ouvrir).tap();
    await verifierMontants(page);
    await vue(page).getByRole("button", { name: "Actualiser les clôtures" }).tap();
    await expect.poll(() => lectures.length).toBe(4);
    await verifierMontants(page);
    await expect(liq.getByRole("button", { name: "Sur le graphe" })).toHaveAttribute("aria-pressed", "false");
  });
});
