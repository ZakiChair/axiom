import { expect, test, type Page } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";
import { preparerPrereglages } from "./helpers/prereglages-indicateurs";

test.beforeEach(async ({ page }) => {
  await bouchonnerReseau(page);
  await preparerPrereglages(page);
  await page.goto("/");
  await expect(page.locator("[data-overlay-legend] [data-role=label]")).toHaveText(/EMA/);
});

async function verifierPositions(page: Page, noms: string[]) {
  await expect.poll(() => page.evaluate(async (noms) => {
    const { getActiveChart } = await import("/src/chart/drawing.ts");
    const { indicatorsStore } = await import("/src/store/indicators.ts");
    const chart = getActiveChart();
    return noms.map((nom) => {
      const instance = indicatorsStore.getState().indicators.find(i => i.defId === nom);
      const zone = chart?.getDom("axiom_" + instance?.instanceId, "main")?.getBoundingClientRect();
      const titre = [...document.querySelectorAll("[data-role=label]")]
        .find(el => el.textContent?.startsWith(nom.toUpperCase()))?.getBoundingClientRect();
      return !!(zone && titre && titre.width > 0 && titre.top >= zone.top && titre.bottom <= zone.bottom
        && titre.left >= zone.left && titre.right <= zone.right);
    });
  }, noms)).toEqual(noms.map(() => true));
}

test("marché fermé, chaque légende rejoint son panneau à l’ajout, au retrait et à la réactivation", async ({ page }) => {
  // Attendre le premier dessin pour ne pas être dépanné par le redimensionnement initial.
  await expect.poll(() => page.evaluate(async () => {
    const { getActiveChart } = await import("/src/chart/drawing.ts");
    return getActiveChart()?.getDataList().length ?? 0;
  })).toBeGreaterThan(30);
  await page.getByRole("button", { name: /^Indicateurs/ }).click();
  const champ = page.getByRole("textbox", { name: "Rechercher un indicateur" });
  for (const nom of ["MACD", "RSI"]) {
    await champ.fill(nom);
    await champ.press("Enter");
  }
  await page.keyboard.press("Escape");
  await verifierPositions(page, ["macd", "rsi"]);
  await page.getByRole("button", { name: /^Fermer MACD/ }).click();
  await verifierPositions(page, ["rsi"]);
  await page.getByRole("button", { name: /^Masquer RSI/ }).click();
  await expect(page.getByRole("button", { name: /^Fermer RSI/ })).toHaveCount(0);
  await page.getByRole("button", { name: /^Afficher RSI/ }).click();
  await verifierPositions(page, ["rsi"]);
});

test("Macro distingue un relevé isolé d’une variation et précise la période réellement comparée", async ({ page }) => {
  const jour = 86_400_000;
  const fin = Math.floor(Date.now() / jour) * jour;
  await page.route("**/stablecoins.llama.fi/stablecoincharts/all*", route => route.fulfill({
    json: [100, 120].map((value, i) => ({
      date: String((fin - (1 - i) * 30 * jour) / 1000),
      totalCirculatingUSD: { peggedUSD: value * 1e9 },
    })),
  }));
  await page.route("**/fredapi/fred/series/observations*", route => route.fulfill({
    json: { observations: [22000, 21000].map((value, i) => ({
      date: new Date(fin - (1 - i) * 35 * jour).toISOString().slice(0, 10), value: String(value),
    })) },
  }));
  await page.evaluate(async (t) => {
    const { macroHistoryStore } = await import("/src/store/macroHistory.ts");
    macroHistoryStore.setState({ snapshots: [{ t, total: 2e12, total2: 1e12, total3: 5e11 }] });
  }, fin);
  await page.getByRole("button", { name: /^Indicateurs/ }).click();
  await page.getByRole("button", { name: /^Macro/ }).click();
  const menu = page.locator(".axiom-indicateurs");
  await expect(menu).toContainText("Un seul relevé");
  await expect(menu).not.toContainText("+0.00%");
  await expect(menu).toContainText("+20.00% sur 30 j");
  await expect(menu).toContainText("-4.55% sur 35 j");
  await expect(menu).toContainText("$21.00T");
});

test("le clavier ouvre les repères de lecture sans ajouter un indicateur", async ({ page }) => {
  await page.getByRole("button", { name: /^Indicateurs/ }).click();
  const champ = page.getByRole("textbox", { name: "Rechercher un indicateur" });
  await champ.fill("RSI");
  const aide = page.getByRole("button", { name: "Comprendre RSI", exact: true });
  await aide.focus();
  await aide.press("Enter");
  await expect(aide).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".lecture-texte")).toContainText("50");
  await expect(page.getByRole("button", { name: /^Fermer RSI/ })).toHaveCount(0);
  await champ.press("Enter");
  await page.getByRole("button", { name: /^Comprendre RSI .*sur le graphique/ }).click();
  await expect(page.locator(".indicateurs-actifs .lecture-texte")).toContainText("50");
});

test("SuperTrend et HalfTrend gardent l’échelle du prix", async ({ page }) => {
  await page.getByRole("button", { name: /^Indicateurs/ }).click();
  const champ = page.getByRole("textbox", { name: "Rechercher un indicateur" });
  for (const nom of ["SuperTrend", "HalfTrend"]) {
    await champ.fill(nom);
    await champ.press("Enter");
    await expect(page.getByRole("button", { name: new RegExp("^Fermer " + nom) })).toBeAttached();
  }
  await page.keyboard.press("Escape");
  // Les bougies de la fixture fluctuent de 100 à 119. L'ancienne échelle,
  // forcée à inclure ±1, leur réservait moins du cinquième du graphique.
  await expect.poll(() => page.evaluate(async () => {
    const { getActiveChart } = await import("/src/chart/drawing.ts");
    const chart = getActiveChart();
    const y = (value: number) => chart.convertToPixel({ value }, { paneId: "candle_pane" }).y;
    return (y(100) - y(119)) / chart.getSize("candle_pane").height;
  })).toBeGreaterThan(0.45);
});

test.describe("lecture tactile", () => {
  test.use({ viewport: { width: 320, height: 740 }, hasTouch: true, isMobile: true });
  test("la fiche AXIS s’ouvre à 320 px et ne lance aucune stratégie", async ({ page }) => {
    await page.getByRole("button", { name: "Options", exact: true }).tap();
    await page.getByRole("button", { name: /^Stratégies/ }).tap();
    await page.getByPlaceholder(/Rechercher… \(croisement/).fill("AXIS");
    const aide = page.getByRole("button", { name: "Comprendre AXIS", exact: true });
    await aide.tap();
    const texte = page.locator(".lecture-texte");
    await expect(texte).toBeInViewport();
    expect(await texte.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
    await expect(page.getByRole("button", { name: /Fermer AXIS/ })).toHaveCount(0);
  });
});
