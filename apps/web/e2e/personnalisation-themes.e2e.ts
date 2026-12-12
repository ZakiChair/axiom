import { expect, test, type Page } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

const bouton = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const hex = (page: Page, nom: string) => page.getByRole("textbox", { name: nom + " en hexadécimal" });
const jeton = (page: Page, nom: string) =>
  page.locator("html").evaluate((el, cle) => getComputedStyle(el).getPropertyValue("--" + cle).trim(), nom);
const paletteEnregistree = (page: Page) => page.evaluate(() => localStorage.getItem("axiom:palette:mocha"));

test.beforeEach(async ({ page }) => {
  await bouchonnerReseau(page);
  await page.addInitScript(() => {
    localStorage.setItem("axiom:onboarding:v1", JSON.stringify({ completed: true, step: 0 }));
  });
});

test("l’aperçu repeint la courbe sans modifier les préférences, même à la fermeture", async ({ page }) => {
  await page.goto("/?vue=courbe&theme=mocha");
  await bouton(page, "Affichage et études").click();
  const accent = await jeton(page, "accent");
  await bouton(page, "Personnaliser Mocha").click();
  await hex(page, "Accent").fill("#87CEFA");
  await expect.poll(() => jeton(page, "accent")).toBe("#87cefa");
  expect(await jeton(page, "accent-rgb")).toBe("135 206 250");
  await hex(page, "Fond").fill("#090d12");
  await expect(page.locator("[data-chart-slot] [style*='background-color: rgb(9, 13, 18)']").first()).toBeVisible();
  await hex(page, "Fond").press("Escape");
  await expect(bouton(page, "Personnaliser Mocha")).toBeFocused();
  expect(await jeton(page, "accent")).toBe(accent);
  await bouton(page, "Personnaliser Mocha").click();
  await hex(page, "Accent").fill("#87cefa");
  await page.mouse.click(5, 200);
  await expect.poll(() => jeton(page, "accent")).toBe(accent);
  expect(await paletteEnregistree(page)).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("axiom:theme"))).toBeNull();
  expect(new URL(page.url()).searchParams.get("theme")).toBe("mocha");
});

test("enregistrement par thème, miniatures, cycle T, rechargement et retour aux couleurs d’origine", async ({ page }) => {
  await page.goto("/");
  await bouton(page, "Affichage et études").click();
  await bouton(page, "Mocha").click();
  const origine = await jeton(page, "up");
  await bouton(page, "Personnaliser Mocha").click();
  await hex(page, "Hausse").fill("99eedd");
  await page.getByLabel("Choisir la couleur Baisse").fill("#ffac61");
  expect(await jeton(page, "down")).toBe("#ffac61");
  await bouton(page, "Enregistrer").click();
  await expect(bouton(page, "Mocha")).toHaveAccessibleDescription("Palette personnalisée");
  expect(await bouton(page, "Mocha").locator("svg[data-axiom-swatch]").evaluate(el => getComputedStyle(el).getPropertyValue("--candle-up").trim())).toBe("#99eedd");
  await page.keyboard.press("t");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "latte");
  expect(await jeton(page, "up")).not.toBe("#99eedd");
  await bouton(page, "Mocha").click();
  await page.reload();
  expect(await jeton(page, "candle-up")).toBe("#99eedd");
  expect(await jeton(page, "up-rgb")).toBe("153 238 221");
  await bouton(page, "Ouvrir les réglages").click();
  await bouton(page, "Apparence").click();
  await bouton(page, "Personnaliser Mocha").click();
  await bouton(page, "Couleurs d’origine").click();
  expect(await jeton(page, "up")).toBe(origine);
  await bouton(page, "Fermer les réglages").click();
  await expect.poll(() => jeton(page, "up")).toBe("#99eedd");
  await bouton(page, "Ouvrir les réglages").click();
  await bouton(page, "Apparence").click();
  await bouton(page, "Personnaliser Mocha").click();
  await bouton(page, "Couleurs d’origine").click();
  await page.getByRole("group", { name: "Personnaliser Mocha" }).getByRole("button", { name: "Enregistrer" }).click();
  expect(await paletteEnregistree(page)).toBeNull();
  await page.reload();
  expect(await jeton(page, "up")).toBe(origine);
});

test.describe("éditeur tactile", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 568 } });

  test("les erreurs restent visibles et l’annulation est accessible à 320 px", async ({ page }) => {
    await page.goto("/");
    await bouton(page, "Options").tap();
    await bouton(page, "Affichage et études").tap();
    await bouton(page, "Latte").tap();
    await bouton(page, "Personnaliser Latte").tap();
    const editeur = page.getByRole("group", { name: "Personnaliser Latte" });
    await hex(page, "Hausse").fill("xyz");
    await expect(hex(page, "Hausse")).toHaveAttribute("aria-invalid", "true");
    await expect(bouton(page, "Enregistrer")).toBeDisabled();
    await hex(page, "Hausse").fill("#fafafa");
    await expect(editeur).toContainText(/contraste/i);
    expect(await jeton(page, "up")).not.toBe("#fafafa");
    await hex(page, "Hausse").fill("#773611");
    await hex(page, "Baisse").fill("#773611");
    await expect(bouton(page, "Enregistrer")).toBeDisabled();
    expect(await editeur.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await bouton(page, "Annuler").tap();
    await expect(bouton(page, "Personnaliser Latte")).toBeVisible();
  });
});

test("deux onglets partagent le choix enregistré sans propager le brouillon", async ({ page, context }) => {
  await page.goto("/");
  await bouton(page, "Affichage et études").click();
  await bouton(page, "Mocha").click();
  const voisin = await context.newPage();
  await bouchonnerReseau(voisin);
  await voisin.goto("/");
  await expect(voisin.locator("html")).toHaveAttribute("data-theme", "mocha");
  const origine = await jeton(voisin, "accent");
  await bouton(page, "Personnaliser Mocha").click();
  await hex(page, "Accent").fill("#ffc883");
  expect(await jeton(voisin, "accent")).toBe(origine);
  await bouton(page, "Enregistrer").click();
  await expect.poll(() => jeton(voisin, "accent")).toBe("#ffc883");
  await bouton(page, "Personnaliser Mocha").click();
  await bouton(page, "Couleurs d’origine").click();
  await bouton(page, "Enregistrer").click();
  await expect.poll(() => jeton(voisin, "accent")).toBe(origine);
});

test("un stockage bloqué signale l’échec et permet d’annuler", async ({ page }) => {
  await page.addInitScript(() => {
    const ecrire = Storage.prototype.setItem;
    Storage.prototype.setItem = function (cle, valeur) {
      if (cle.startsWith("axiom:palette:")) throw new DOMException("Stockage bloqué", "SecurityError");
      ecrire.call(this, cle, valeur);
    };
  });
  await page.goto("/?vue=courbe&theme=mocha");
  await bouton(page, "Affichage et études").click();
  const accent = await jeton(page, "accent");
  await bouton(page, "Personnaliser Mocha").click();
  await hex(page, "Accent").fill("#ffcd82");
  await bouton(page, "Enregistrer").click();
  await expect(page.getByText(/Stockage local indisponible/)).toBeVisible();
  await bouton(page, "Annuler").click();
  expect(await jeton(page, "accent")).toBe(accent);
  expect(await paletteEnregistree(page)).toBeNull();
  expect(new URL(page.url()).searchParams.get("theme")).toBe("mocha");
});
