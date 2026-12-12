import { expect, test, type Page } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

const bouton = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const mode = (p: Page) => p.getByRole("group", { name: "Mode Focus", exact: true });

async function commande(page: Page, texte: string) {
  await page.keyboard.press("Control+k");
  const champ = page.getByRole("textbox", { name: "Saisie de commande" });
  await champ.fill(texte);
  await champ.press("Enter");
}

test.beforeEach(async ({ page }) => {
  await bouchonnerReseau(page);
  await page.addInitScript(() => localStorage.setItem("axiom:onboarding:v1", JSON.stringify({ completed: true, step: 0 })));
  await page.goto("/");
  await expect(page.locator(".axiom-toolbar")).toBeVisible();
});

test("Focus cache les fenêtres sans perdre un brouillon, altérer la grille ou modifier les géométries", async ({ page }) => {
  await commande(page, "NOTE");
  const fenetre = page.locator('[data-window-id="notes"]');
  const champ = fenetre.locator("textarea").first();
  await champ.fill("Brouillon en attente");
  await champ.blur();
  const positions = () => page.evaluate(async () => {
    const chemin = "/src/store/windowManager.ts";
    const { windowManagerStore } = await import(chemin);
    return windowManagerStore.getState().windows;
  });
  const initiales = await positions();
  const graphe = page.locator('[data-chart-slot="0"]');
  const largeur = await graphe.evaluate(el => el.clientWidth);
  await bouton(page, "Mode Focus").click();
  await expect(mode(page)).toBeVisible();
  await expect(fenetre).toBeHidden();
  await expect(page.getByRole("toolbar", { name: "Fenêtres ouvertes" })).toBeHidden();
  await expect(page.locator(".axiom-sidebar")).toBeHidden();
  await expect.poll(() => graphe.evaluate(el => el.clientWidth)).toBeGreaterThan(largeur);
  await page.keyboard.press("Alt+ArrowRight");
  await page.keyboard.press("Escape");
  await expect(mode(page)).toBeHidden();
  await expect(champ).toHaveValue("Brouillon en attente");
  await expect(bouton(page, "Mode Focus")).toBeFocused();
  expect(await positions()).toEqual(initiales);
  await page.keyboard.press("f");
  await expect(mode(page)).toBeVisible();
  await commande(page, "NOTE");
  await expect(mode(page)).toBeHidden();
  await expect(champ).toHaveValue("Brouillon en attente");
  await expect.poll(() => graphe.evaluate(el => el.clientWidth)).toBe(largeur);
});

test("le mode Focus se pilote au clavier, les outils se replient et une commande peut rouvrir les panneaux", async ({ page }) => {
  await commande(page, "FOCUS");
  await expect(mode(page)).toBeVisible();
  await expect(bouton(page, "Recentrer le graphique")).toBeVisible();
  const hauteur = () => page.locator("main").evaluate(el => el.clientHeight);
  const avant = await hauteur();
  await expect(bouton(page, "Outils")).toHaveAttribute("aria-expanded", "false", { timeout: 6000 });
  expect(await hauteur()).toBe(avant);
  await bouton(page, "Outils").click();
  await bouton(page, "Bougies").click();
  await expect(bouton(page, "Bougies")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("/");
  await expect(page.getByRole("dialog", { name: "Palette de commandes" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(mode(page)).toBeVisible();
  await commande(page, "MON");
  await expect(mode(page)).toBeHidden();
  await expect(page.getByRole("complementary", { name: "Panneaux du terminal" })).toBeVisible();
  await page.keyboard.press("f");
  await expect(mode(page)).toBeVisible();
  await commande(page, "NOTE");
  await expect(mode(page)).toBeHidden();
  await expect(page.locator('[data-window-id="notes"] textarea').first()).toBeVisible();
});

test("le sélecteur Focus contrôle l'unité du graphique secondaire sélectionné", async ({ page }) => {
  await commande(page, "GRID2");
  const second = page.locator('[data-chart-slot="1"]');
  const tf = second.getByRole("combobox", { name: "Timeframe du slot" });
  await second.click();
  await page.keyboard.press("f");
  await mode(page).getByRole("combobox").selectOption("4h");
  await expect(tf).toHaveValue("4h");
  await mode(page).getByRole("combobox").press("Escape");
  await expect(mode(page)).toBeHidden();
  await expect(tf).toHaveValue("4h");
  await page.getByTitle("Espaces de travail", { exact: true }).click();
  await expect(page.locator(".ws-layouts")).toBeVisible();
  await page.keyboard.press("f");
  await mode(page).getByRole("combobox").press("f");
  await expect(mode(page)).toBeHidden();
  await expect(page.locator(".ws-layouts")).toHaveCount(0);
});

test("aucun bouton coupé aux changements de largeur de la barre", async ({ page }) => {
  await page.evaluate(() => document.fonts.ready);
  for (const width of [768, 800, 901, 1050, 1100, 1240, 1270, 1295, 1320, 1350, 1441, 1470, 1560]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => page.locator(".axiom-toolbar").evaluate(el => el.scrollWidth - el.clientWidth), { message: width + " px" }).toBe(0);
  }
});

test.describe("Focus tactile", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 640 } });
  test("WS ouvre la création d’espace depuis le mode Focus sans rendre le focus à Options", async ({ page }) => {
    await bouton(page, "Options").tap();
    await bouton(page, "Mode Focus").tap();
    await expect(mode(page)).toBeVisible();
    await commande(page, "WS");
    const nom = page.getByRole("textbox", { name: "Nom de l’espace" });
    await expect(nom).toBeFocused();
    await nom.fill("Lecture");
    await bouton(page, "Créer").tap();
    await expect(page.getByRole("menuitem", { name: "Lecture", exact: true })).toBeVisible();
  });

  test("à 320 px les outils laissent les volumes visibles et la sortie reste accessible", async ({ page }) => {
    await bouton(page, "Options").tap();
    await bouton(page, "Mode Focus").tap();
    const barre = mode(page);
    await expect(barre.getByRole("combobox")).toBeVisible();
    const limites = await barre.boundingBox();
    const zone = await page.locator("main").boundingBox();
    expect(limites!.y).toBeGreaterThanOrEqual(zone!.y + zone!.height);
    expect(await barre.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await bouton(page, "Bougies").tap();
    await bouton(page, "Quitter le mode Focus").tap();
    await expect(bouton(page, "Options")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Navigation du terminal" })).toBeVisible();
  });
});
