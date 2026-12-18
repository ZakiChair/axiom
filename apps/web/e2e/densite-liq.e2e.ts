import { expect, test, type Page } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";
import { preparerPrereglages } from "./helpers/prereglages-indicateurs";

const groupe = "Densité de la carte des liquidations";
const bandeau = (page: Page) => page.locator("[data-chart-banner]").getByRole("group", { name: groupe });
const detail = (page: Page) => bandeau(page).getByRole("button", { name: "Détail" });

test.beforeEach(async ({ page }) => {
  await bouchonnerReseau(page);
  await preparerPrereglages(page);
});

async function ouvrirCarte(page: Page) {
  await page.addInitScript(() => {
    const cle = "axiom:sessionUi:v1";
    if (!localStorage.getItem(cle)) localStorage.setItem(cle, JSON.stringify({ liqHeatmap: true }));
  });
  await page.goto("/");
}

test("le bandeau et LIQ partagent la densité, y compris après rechargement", async ({ page }) => {
  await ouvrirCarte(page);
  await expect(bandeau(page).getByRole("button", { name: "Pics" })).toHaveAttribute("aria-pressed", "true");
  await detail(page).click();
  await page.reload();
  await expect(detail(page)).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Fonctions", exact: true }).click();
  await page.getByRole("menuitem", { name: /^LIQ/ }).click();
  const liq = page.locator('[data-window-id="liquidations"]');
  await liq.getByText("Réglages du graphique", { exact: true }).click();
  const reglages = liq.getByRole("group", { name: groupe });
  await expect(reglages.getByRole("button", { name: "Détail" })).toHaveAttribute("aria-pressed", "true");
  await reglages.getByRole("button", { name: "Pics" }).click();
  await expect(detail(page)).toHaveAttribute("aria-pressed", "false");
  await liq.getByRole("button", { name: "Sur le graphe" }).click();
  await expect(bandeau(page)).toHaveCount(0);
  await expect(reglages).toHaveCount(0);
});

test("en grille, le sélecteur reste utilisable dans la seule vue principale", async ({ page }) => {
  await ouvrirCarte(page);
  await page.getByRole("button", { name: "Grille 2×2", exact: true }).last().click();
  await expect(page.locator("[data-chart-entete]")).toHaveCount(4);
  await expect(page.getByRole("group", { name: groupe })).toHaveCount(1);
  await detail(page).click();
  await expect(detail(page)).toHaveAttribute("aria-pressed", "true");
  expect(await bandeau(page).evaluate((selecteur) => {
    const cadre = selecteur.closest("[data-chart-banner]")!.parentElement!.getBoundingClientRect();
    const zone = selecteur.getBoundingClientRect();
    return zone.left >= cadre.left && zone.right <= cadre.right && zone.bottom <= cadre.bottom;
  })).toBe(true);
});

test.describe("téléphone", () => {
  test.use({ viewport: { width: 320, height: 740 }, isMobile: true, hasTouch: true });
  test("le réglage reste dans Détails pour libérer le graphique", async ({ page }) => {
    await ouvrirCarte(page);
    const ouvrir = page.getByRole("button", { name: "Détails du marché et ratios" });
    await expect(ouvrir).toBeVisible();
    await expect(bandeau(page)).toBeHidden();
    await ouvrir.tap();
    await expect(bandeau(page)).toBeInViewport({ ratio: 1 });
    await detail(page).tap();
    await expect(detail(page)).toHaveAttribute("aria-pressed", "true");
    await ouvrir.tap();
    await expect(bandeau(page)).toBeHidden();
  });

  test("LIQ présente le premier lot comme provisoire pendant la lecture de l’archive, carte éteinte", async ({ page }) => {
    const maintenant = Date.UTC(2026, 8, 28, 12);
    await page.clock.setFixedTime(maintenant);
    await page.route("**/health", r => r.fulfill({ json: {
      ok: true, service: "axiomd", apiVersion: 1, version: "0.1.0", capabilities: ["liquidations"],
    } }));
    let terminer!: () => void;
    const attente = new Promise<void>(resolve => { terminer = resolve; });
    await page.route("**/liquidations/BTCUSDT*", async r => {
      const depuis = Number(new URL(r.request().url()).searchParams.get("depuis"));
      const archive = depuis < maintenant - 3_600_000;
      if (archive) await attente;
      const lot = { t: maintenant - (archive ? 7_200_000 : 60_000), price: 100, qty: 1, usd: 100, side: "short", venue: "okx" };
      await r.fulfill({ json: { bybitPosition: true, liquidations: [lot] } });
    });

    try {
      await page.goto("/");
      await page.getByRole("button", { name: "Fonctions", exact: true }).tap();
      await page.getByRole("menuitem", { name: /^LIQ/ }).tap();
      const liq = page.locator('[data-window-id="liquidations"]');
      await expect(liq.getByRole("button", { name: "Sur le graphe" })).toHaveAttribute("aria-pressed", "false");
      await liq.getByRole("button", { name: "24h", exact: true }).tap();
      await expect(liq.locator(".liq-total")).toContainText("$100.00");
      await expect(liq.getByRole("status").filter({ hasText: "Historique en cours" })).toBeVisible();
      await expect(liq.getByRole("slider")).toBeInViewport({ ratio: 1 });
      terminer();
      await expect(liq.locator(".liq-total")).toContainText("$200.00");
      await expect(liq).not.toContainText("Historique en cours");
    } finally {
      terminer();
    }
  });
});

for (const avecLot of [false, true]) {
  test(`LIQ indique une archive incomplète ${avecLot ? "avec" : "sans"} relevé récent`, async ({ page }) => {
    const maintenant = Date.UTC(2026, 8, 28, 12);
    await page.clock.setFixedTime(maintenant);
    await page.route("**/health", r => r.fulfill({ json: {
      ok: true, service: "axiomd", apiVersion: 1, version: "0.1.0", capabilities: ["liquidations"],
    } }));
    await page.route("**/liquidations/BTCUSDT*", r => {
      const depuis = Number(new URL(r.request().url()).searchParams.get("depuis"));
      if (depuis < maintenant - 3_600_000) return r.fulfill({ status: 503 });
      const lot = { t: maintenant - 60_000, price: 100, qty: 1, usd: 100, side: "short", venue: "okx" };
      return r.fulfill({ json: { bybitPosition: true, liquidations: avecLot ? [lot] : [] } });
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Fonctions", exact: true }).click();
    await page.getByRole("menuitem", { name: /^LIQ/ }).click();
    const liq = page.locator('[data-window-id="liquidations"]');
    await liq.getByRole("button", { name: "24h", exact: true }).click();
    await expect(liq.getByRole("status").filter({ hasText: "Historique partiel" })).toBeVisible();
    await expect(liq).not.toContainText("Période partielle");
    if (avecLot) await expect(liq.locator(".liq-total")).toContainText("$100.00");
    else await expect(liq).toContainText("Aucun relevé disponible");
  });
}
