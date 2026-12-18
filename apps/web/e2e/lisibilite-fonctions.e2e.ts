import { expect, test } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

test.beforeEach(async ({ page }) => {
  await bouchonnerReseau(page);
  await page.addInitScript(() =>
    localStorage.setItem("axiom:onboarding:v1", JSON.stringify({ completed: true, step: 0 })));
  await page.goto("/");
  await page.getByRole("button", { name: "Fonctions", exact: true }).click();
});

test("chaque fonction indique son usage, et la recherche privilégie les noms et les codes", async ({ page }) => {
  const champ = page.getByRole("searchbox", { name: "Rechercher une fonction" });
  const choix = page.getByRole("menuitem");
  await expect(choix.first()).toBeVisible();
  expect(await choix.evaluateAll(items => items
    .filter(item => !item.querySelector(".fonction-usage")?.textContent?.trim())
    .map(item => item.textContent))).toEqual([]);

  await champ.fill("financement");
  await expect(choix.first()).toHaveAccessibleName(/^FUNDX\b/);
  await champ.fill("FUND");
  await expect(choix.first()).toHaveAccessibleName(/^FUND\b/);
  await champ.fill("volatilite");
  await expect(choix.first()).toHaveAccessibleName(/^VOL\b/);
  await champ.fill("cout d'execution");
  await expect(choix.first()).toHaveAccessibleName(/^DOM\b/);
  await expect(choix.first()).toHaveAccessibleDescription(/coût d’exécution/);
  await champ.press("Enter");
  await expect(page.locator('[data-window-id="dom"]')).toBeVisible();
});

test("les badges de CHAIN laissent les noms et les unités des statistiques lisibles", async ({ page }) => {
  await page.getByRole("menuitem", { name: /^CHAIN\b/ }).click();
  const tuiles = page.locator('[data-window-id="onchain"] .axiom-tuile-stat');
  await expect(tuiles.getByText("Adresses actives", { exact: true })).toBeVisible();
  const libelles = tuiles.locator("> div:first-child > span:first-child");
  await expect(libelles.first()).toBeVisible();
  expect(await libelles.evaluateAll(items => items
    .filter(item => item.clientWidth === 0 || item.scrollWidth > item.clientWidth + 1)
    .map(item => item.textContent))).toEqual([]);
});

// La barre d’outils change d’espacement à 900 px et décale le menu vers la gauche.
for (const width of [920, 320]) {
  test.describe(`Fenêtre de ${width} px`, () => {
    test.use({ viewport: { width, height: 740 } });
    test("le catalogue reste dans l’écran et le carnet est visible dès l’ouverture de DOM", async ({ page }) => {
      const menu = page.locator(".axiom-fonctions");
      const dom = menu.getByRole("menuitem", { name: /^DOM\b/ });
      await expect(dom).toBeVisible();
      await expect(menu).toBeInViewport({ ratio: 1 });
      expect(await menu.locator(".fonction-nom, .fonction-usage").evaluateAll(lignes =>
        lignes.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent))).toEqual([]);

      await dom.click();
      const fenetre = page.locator('[data-window-id="dom"]');
      const titre = fenetre.locator(".axiom-window-header > div:first-child .truncate");
      await expect(titre).toBeVisible();
      expect(await titre.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      // Le canvas mesurait 340 px mais son conteneur défilant mesurait 0 px.
      await expect(fenetre.locator("canvas")).toBeInViewport({ ratio: 0.7 });
      const diagnostic = fenetre.getByText(/^Prix \/ OI \/ CVD/);
      await diagnostic.scrollIntoViewIfNeeded();
      await expect(diagnostic).toBeInViewport({ ratio: 1 });
      const stabilite = fenetre.getByTestId("depth-stability");
      await stabilite.scrollIntoViewIfNeeded();
      await expect(stabilite).toBeInViewport();
    });
  });
}
