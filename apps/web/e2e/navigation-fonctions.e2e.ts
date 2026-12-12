import { expect, test } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

test.beforeEach(async ({ page }) => {
  await bouchonnerReseau(page);
  await page.addInitScript(() =>
    localStorage.setItem("axiom:onboarding:v1", JSON.stringify({ completed: true, step: 0 })));
  await page.goto("/");
});

test("Fonctions filtre les familles et les accents, puis permet de sélectionner au clavier", async ({ page }) => {
  const ouvrir = page.getByRole("button", { name: "Fonctions", exact: true });
  const champ = page.getByRole("searchbox", { name: "Rechercher une fonction" });
  await ouvrir.click();
  await expect(champ).toBeFocused();
  await champ.fill("FUND");
  await expect(page.getByRole("menuitem").first()).toHaveAccessibleName(/^FUND\b/);
  await champ.fill("saisonnalite");
  const saison = page.getByRole("menuitem", { name: /^SEAG\b/ });
  await expect(page.getByRole("menuitem")).toHaveCount(1);
  await champ.press("ArrowDown");
  await expect(saison).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(ouvrir).toBeFocused();
  await ouvrir.click();
  await expect(champ).toBeFocused();
  await expect(champ).toHaveValue("");
  await page.getByRole("button", { name: "Analyse", exact: true }).click();
  await expect(saison).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /^NOTE\b/ })).toHaveCount(0);
  await champ.fill("note");
  await expect(page.getByText("Aucune fonction trouvée.")).toBeVisible();
  await page.getByRole("button", { name: "Toutes", exact: true }).click();
  await champ.press("Enter");
  await expect(page.locator('[data-window-id="notes"]')).toBeVisible();
  await expect(champ).toHaveCount(0);
});

test("la palette annonce la sélection et accompagne la recherche au clavier", async ({ page }) => {
  await page.keyboard.press("Control+k");
  const champ = page.getByRole("textbox", { name: "Saisie de commande" });
  await expect(champ).toBeFocused();
  await champ.fill("EMA");
  await champ.press("ArrowDown");
  const option = page.getByRole("option", { selected: true });
  await expect(option).toHaveAttribute("id", "palette-item-1");
  await expect(champ).toHaveAttribute("aria-activedescendant", "palette-item-1");
  await page.keyboard.press("Escape");
  await expect(champ).toHaveCount(0);
});

test("le filtre de la palette isole les thèmes et le retour à la recherche conserve le contexte", async ({ page }) => {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Palette de commandes" });
  const champ = palette.getByRole("textbox", { name: "Saisie de commande" });
  await palette.getByRole("button", { name: "Thèmes", exact: true }).click();
  await expect(champ).toBeFocused();
  await expect(palette.getByRole("option")).toHaveCount(8);
  await champ.fill("Ocean");
  await expect(palette.getByRole("option").first()).toHaveText(/Océan/);
  await palette.getByRole("button", { name: "Aide des raccourcis" }).click();
  await page.getByRole("button", { name: "Commandes", exact: true }).click();
  await expect(champ).toHaveValue("Ocean");
  await expect(champ).toBeFocused();
  await champ.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "ocean");
  await page.keyboard.press("Control+k");
  await expect(palette.getByRole("button", { name: "Récentes" })).toHaveAttribute("aria-pressed", "true");
});

test("recherche et raccourcis du catalogue des indicateurs", async ({ page }) => {
  await page.getByRole("button", { name: /^Indicateurs/ }).click();
  const champ = page.getByRole("textbox", { name: "Rechercher un indicateur" });
  await expect(champ).toBeFocused();
  await champ.fill("RSI");
  await champ.press("ArrowDown");
  await expect(page.getByRole("button", { name: "Ajouter RSI", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /^Indicateurs/ })).toBeFocused();
});

test.describe("petit écran tactile", () => {
  test.use({ viewport: { width: 320, height: 740 }, hasTouch: true, isMobile: true });
  test("la recherche et les libellés complets des fonctions restent dans le panneau", async ({ page }) => {
    await page.getByRole("navigation").getByRole("button", { name: "Fonctions", exact: true }).tap();
    const menu = page.getByRole("menu");
    const champ = menu.getByRole("searchbox", { name: "Rechercher une fonction" });
    await expect(champ).toBeVisible();
    await expect(champ).not.toBeFocused();
    expect(await menu.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await champ.fill("NOTE");
    await menu.getByRole("menuitem", { name: /^NOTE\b/ }).tap();
    await expect(page.locator('[data-window-id="notes"]')).toBeVisible();
  });
});
