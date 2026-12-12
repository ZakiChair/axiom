import { expect, test, type Page } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";
import { THEMES } from "../src/store/themeCatalog";

async function ouvrir(page: Page, id: string) {
  await page.evaluate(async (id) => {
    const chemin = "/src/store/windowManager.ts";
    const { windowManagerStore } = await import(chemin);
    windowManagerStore.getState().openWindow(id);
  }, id);
  const fenetre = page.locator(`[data-window-id="${id}"]`);
  await expect(fenetre.locator(".axiom-entete-fenetre")).toBeVisible();
  return fenetre;
}

test.beforeEach(async ({ page }) => {
  await bouchonnerReseau(page);
  await page.addInitScript(() => localStorage.setItem("axiom:onboarding:v1", JSON.stringify({ completed: true, step: 0 })));
  await page.goto("/");
  await expect(page.locator(".axiom-toolbar")).toBeVisible();
});

test("les commandes restent distinctes du déplacement et Échap ferme seulement les groupes", async ({ page }) => {
  const f = await ouvrir(page, "data");
  const entete = f.locator(".axiom-window-header");
  const liaison = entete.getByTitle(/^Couleur de groupe/);
  await liaison.click();
  await entete.getByTitle("Groupe A", { exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(liaison).toBeFocused();
  await expect(liaison).toHaveAttribute("aria-expanded", "false");
  for (const bouton of await entete.getByRole("button").all()) {
    const rect = (await bouton.boundingBox())!;
    expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(30);
  }
  const avant = (await f.boundingBox())!;
  await page.mouse.move(avant.x + 130, avant.y + 22);
  await page.mouse.down();
  await page.mouse.move(avant.x + 162, avant.y + 32, { steps: 4 });
  await page.mouse.up();
  const apres = (await f.boundingBox())!;
  expect(apres.x).toBe(avant.x + 32);
  await page.mouse.move(apres.x + apres.width - 4, apres.y + apres.height - 4);
  await page.mouse.down();
  await page.mouse.move(apres.x + apres.width - 36, apres.y + apres.height - 20, { steps: 4 });
  await page.mouse.up();
  const taille = (await f.boundingBox())!;
  expect(taille.width).toBe(apres.width - 32);
  const agrandir = entete.getByTitle("Maximiser / Restaurer");
  await agrandir.click();
  expect((await f.boundingBox())!.width).toBeGreaterThan(taille.width);
  await agrandir.click();
  expect(await f.boundingBox()).toEqual(taille);
});

test("les filtres actifs et le mnémonique adoptent chaque palette", async ({ page }) => {
  const f = await ouvrir(page, "options");
  const onglet = f.getByRole("button", { name: "Heatmap OI", exact: true });
  await onglet.click();
  await expect(onglet).toHaveAttribute("aria-pressed", "true");
  for (const theme of THEMES) {
    await page.evaluate(async (theme) => {
      const chemin = "/src/store/theme.ts";
      const { themeStore } = await import(chemin);
      themeStore.getState().setTheme(theme);
    }, theme);
    const accent = await f.evaluate((node, theme) => {
      const probe = document.createElement("span");
      probe.style.color = theme === "cute" ? "color-mix(in srgb, var(--accent) 30%, var(--text))" : "var(--accent)";
      node.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    }, theme);
    await expect(f.locator(".axiom-window-header span").first()).toHaveCSS("color", accent);
    await expect(onglet).toHaveCSS("color", accent);
  }
});

test.describe("écran tactile étroit", () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });

  test("EQS conserve les champs, les liaisons et les commandes à portée de doigt", async ({ page }) => {
    const f = await ouvrir(page, "screener");
    const entete = f.locator(".axiom-window-header");
    await entete.getByTitle(/^Couleur de groupe/).tap();
    for (const bouton of await entete.getByRole("button").all()) {
      const rect = (await bouton.boundingBox())!;
      expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(44);
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(360);
    }
    await entete.getByTitle("Groupe A", { exact: true }).tap();
    await expect(entete.getByTitle(/^Groupe de liaison A/)).toBeVisible();
    const champ = f.getByPlaceholder("Nom du preset…");
    await expect(champ).toHaveCSS("font-size", "16px");
    const corps = f.locator(":scope > div.flex-1");
    expect(await corps.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await entete.getByTitle("Fermer", { exact: true }).tap();
    await expect(f).toHaveCount(0);
  });
});
