import { test, expect } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

test.beforeEach(async ({ page }) => {
  await bouchonnerReseau(page);
  await page.addInitScript(() => {
    localStorage.setItem("axiom:onboarding:v1", JSON.stringify({ completed: true, step: 0 }));
  });
  await page.route("**/api.binance.com/api/v3/klines*", route => {
    const fin = Math.floor(Date.now() / 60_000) * 60_000;
    const prix = new URL(route.request().url()).searchParams.get("symbol") === "ETHUSDT" ? 2000 : 42000;
    const lignes = Array.from({ length: 160 }, (_, i) => {
      const t = fin - (159 - i) * 60_000;
      return [t, String(prix), String(prix + 2), String(prix - 2), String(prix + 1), "10",
        t + 59999, "1000", 4, "5", "500", "0"];
    });
    return route.fulfill({ json: lignes });
  });
  await page.goto("/");
  await expect(page.locator(".terminal-price")).toHaveText("42,001.00");
});

test("le suivi se replie sans perdre les calques et la barre conserve ses deux lignes", async ({ page }) => {
  const panneaux = page.getByRole("complementary", { name: "Panneaux du terminal" });
  const header = page.getByRole("banner");
  const graphe = page.locator("[data-chart-slot='0']");
  const largeur = () => graphe.evaluate(el => el.clientWidth);
  await expect(panneaux.getByText("Calques du graphique")).toBeVisible();
  const initiale = await largeur();
  await header.getByRole("button", { name: "Replier les panneaux" }).click();
  await expect(panneaux).not.toBeVisible();
  await expect.poll(largeur).toBeGreaterThan(initiale);
  await header.getByRole("button", { name: "Afficher les panneaux" }).click();
  await expect.poll(largeur).toBe(initiale);
  await panneaux.getByRole("button", { name: "Afficher Profil de volume" }).click();
  await expect(header.getByRole("button", { name: "Profil Vol", exact: true })).toHaveAttribute("aria-pressed", "true");
  await header.getByRole("button", { name: "Profil Vol", exact: true }).click();
  await expect(panneaux.getByRole("button", { name: "Afficher Profil de volume" })).toBeVisible();
  for (const width of [1512, 1280, 1050, 768]) {
    await page.setViewportSize({ width, height: 720 });
    await expect.poll(() => header.evaluate(el => el.clientHeight)).toBeLessThanOrEqual(120);
    await expect.poll(() => header.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  }
});

test("l’export est nommé selon le graphique sélectionné", async ({ page }) => {
  await page.getByRole("button", { name: "Deux côte à côte", exact: true }).last().click();
  await page.getByRole("combobox", { name: "Timeframe du slot" }).first().selectOption("1h");
  const secondaire = page.locator("[data-chart-slot='1']");
  await expect(secondaire.getByRole("textbox", { name: "Symbole du slot" })).toHaveValue("ETHUSDT");
  await expect(secondaire.locator("[data-chart-status]")).toHaveCount(0);
  await secondaire.click();
  const fichier = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exporter PNG", exact: true }).click();
  expect((await fichier).suggestedFilename()).toMatch(/^ETHUSDT-1h-\d{4}-\d{2}-\d{2}\.png$/);
});

test("la palette révèle la section demandée dans la colonne repliée et le tiroir mobile", async ({ page }) => {
  await page.getByRole("button", { name: "Liste de suivi", exact: false }).first().click();
  await page.getByRole("button", { name: "Replier les panneaux" }).click();
  for (const [code, panneau] of [["MON", "Watchlist"], ["ALRT", "Alertes"], ["SANTE", "Santé sources"]] as const) {
    if (code === "ALRT") await page.setViewportSize({ width: 390, height: 844 });
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByPlaceholder(/^Commande/).fill(code);
    await page.keyboard.press("Enter");
    const titre = page.locator(`aside [data-panel="${panneau}"] header button[aria-expanded]`).first();
    await expect(titre).toHaveAttribute("aria-expanded", "true");
    await expect(titre).toBeFocused();
    await expect(titre).toBeInViewport();
  }
});

test("le raccourci des calques ajoute les deux EMA et préserve le profil préexistant à l’annulation", async ({ page }) => {
  const suivi = page.locator("aside");
  const profil = page.getByRole("button", { name: "Profil Vol", exact: true });
  for (const actif of [false, true]) {
    if (actif) await profil.click();
    const raccourci = suivi.getByRole("button", { name: /EMA 20 et 50/ });
    await raccourci.click();
    await expect(raccourci).toHaveCount(0);
    await expect(profil).toHaveAttribute("aria-pressed", "true");
    for (const periode of [20, 50]) {
      await expect(suivi.getByRole("button", { name: `Masquer EMA ${periode}` })).toBeVisible();
    }
    await page.getByRole("button", { name: "Annuler", exact: true }).click();
    await expect(profil).toHaveAttribute("aria-pressed", String(actif));
    await expect(raccourci).toBeVisible();
    await expect(suivi.getByRole("button", { name: "Masquer Volume", exact: true })).toBeVisible();
  }
});
