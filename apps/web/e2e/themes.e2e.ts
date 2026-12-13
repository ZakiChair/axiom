import { expect, test, type Page } from "@playwright/test";
import { THEMES, THEME_LABEL, type ThemeId } from "../src/store/themeCatalog";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

const clairs: ThemeId[] = ["cute", "brume", "latte", "sable", "papertrade"];
const themes = (page: Page) => page.getByRole("group", { name: "Thème", exact: true });
const bouton = (page: Page, id: ThemeId) => themes(page).getByRole("button", { name: THEME_LABEL[id], exact: true });
const preference = (page: Page) => page.evaluate(() => localStorage.getItem("axiom:theme"));

async function ouvrirAffichage(page: Page) {
  await page.getByRole("button", { name: "Affichage et études", exact: true }).click();
  await expect(themes(page).getByRole("button")).toHaveCount(THEMES.length);
}

async function verifierChoix(page: Page, id: ThemeId) {
  await expect(themes(page).getByRole("button", { pressed: true })).toHaveAccessibleName(THEME_LABEL[id]);
  await expect(page.locator("html")).toHaveAttribute("data-theme", id);
  expect(await preference(page)).toBe(id);
}

test.beforeEach(async ({ page }) => {
  await bouchonnerReseau(page);
  await page.addInitScript(() => {
    localStorage.setItem("axiom:onboarding:v1", JSON.stringify({ completed: true, step: 0 }));
  });
});

test("chaque thème s’applique depuis Affichage et le choix reste actif dans les réglages après rechargement", async ({ page }) => {
  await page.goto("/");
  await ouvrirAffichage(page);
  for (const id of THEMES) {
    await bouton(page, id).click();
    await verifierChoix(page, id);
  }
  await page.reload();
  await page.getByRole("button", { name: "Ouvrir les réglages", exact: true }).click();
  await page.getByRole("button", { name: "Apparence", exact: true }).click();
  await expect(themes(page).getByRole("button")).toHaveCount(THEMES.length);
  await verifierChoix(page, THEMES.at(-1)!);
});

test("les filtres suivent la luminosité des aperçus et la comparaison permet de revenir à Mocha", async ({ page }) => {
  await page.goto("/");
  await ouvrirAffichage(page);
  const filtres = page.getByRole("group", { name: "Filtrer les thèmes", exact: true });
  const filtrer = (name: string) => filtres.getByRole("button", { name, exact: true }).click();
  const choix = themes(page).getByRole("button");
  for (const id of THEMES) {
    const apercu = bouton(page, id).locator(`[data-axiom-swatch="${id}"]`);
    await expect(apercu).toHaveCSS("color-scheme", clairs.includes(id) ? "light" : "dark");
  }

  await bouton(page, "mocha").click();
  await bouton(page, "mocha").press("ArrowRight");
  await expect(bouton(page, "latte")).toBeFocused();
  await verifierChoix(page, "mocha");
  await page.keyboard.press("Enter");
  await verifierChoix(page, "latte");
  await page.keyboard.press("ArrowLeft");
  await expect(bouton(page, "mocha")).toBeFocused();
  await page.keyboard.press("Enter");
  await verifierChoix(page, "mocha");
  await filtrer("Sombres");
  await expect(choix).toHaveText(THEMES.filter(id => !clairs.includes(id)).map(id => THEME_LABEL[id]));
  await verifierChoix(page, "mocha");
  await filtrer("Tous");
  await expect(choix).toHaveCount(THEMES.length);
  await filtrer("Clairs");
  await expect(choix).toHaveText(clairs.map(id => THEME_LABEL[id]));
  // Masquer la sélection dans la liste ne doit pas modifier le thème du terminal.
  await expect(page.locator("html")).toHaveAttribute("data-theme", "mocha");
  expect(await preference(page)).toBe("mocha");
  await bouton(page, "latte").click();
  await verifierChoix(page, "latte");
  await page.getByRole("button", { name: "Revenir à Mocha", exact: true }).click();
  await expect(filtres.getByRole("button", { name: "Tous", exact: true })).toHaveAttribute("aria-pressed", "true");
  await verifierChoix(page, "mocha");
});

test("le thème de la courbe est temporaire jusqu’au choix explicite et un paramètre invalide est ignoré", async ({ page }) => {
  // Amorcer une préférence existante une seule fois, sans la réécrire à chaque rechargement.
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("axiom:theme", "brume"));
  await page.goto("/?vue=courbe&theme=mocha");
  await ouvrirAffichage(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "mocha");
  await expect(bouton(page, "mocha")).toHaveAttribute("aria-pressed", "true");
  expect(await preference(page)).toBe("brume");

  await bouton(page, "sauge").click();
  await verifierChoix(page, "sauge");
  const params = new URL(page.url()).searchParams;
  expect(params.has("theme")).toBe(false);
  expect(params.get("vue")).toBe("courbe");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "sauge");

  await page.goto("/?vue=courbe&theme=inconnu");
  await ouvrirAffichage(page);
  await verifierChoix(page, "sauge");
});

test("Conserver Mocha enregistre l’aperçu sans devoir choisir un autre thème", async ({ page }) => {
  await page.goto("/?vue=courbe&theme=mocha");
  const conserver = page.getByRole("button", { name: "Conserver Mocha", exact: true });
  await expect(conserver).toBeVisible();
  expect(await preference(page)).toBeNull();
  await conserver.click();
  await expect(conserver).toBeHidden();
  expect(await preference(page)).toBe("mocha");
  expect(new URL(page.url()).searchParams.has("theme")).toBe(false);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "mocha");
});

test("un stockage indisponible ne bloque pas la sortie de l’aperçu", async ({ page }) => {
  await page.addInitScript(() => {
    const ecrire = Storage.prototype.setItem;
    Storage.prototype.setItem = function (cle, valeur) {
      if (cle === "axiom:theme") throw new DOMException("Stockage bloqué", "SecurityError");
      ecrire.call(this, cle, valeur);
    };
  });
  await page.goto("/?vue=courbe&theme=mocha&partage=1#test");
  await ouvrirAffichage(page);
  await bouton(page, "latte").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "latte");
  await expect(page).toHaveURL(/\?vue=courbe&partage=1#test$/);
  expect(await preference(page)).toBeNull();
});

test.describe("sélecteur tactile", () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const width of [320, 390]) {
    test(`les aperçus restent lisibles et tactiles à ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      await page.getByRole("button", { name: "Options", exact: true }).tap();
      await ouvrirAffichage(page);
      // Vérifier chaque bouton sélectionné : le témoin du choix prend aussi de la place.
      for (const id of THEMES) {
        const cible = bouton(page, id);
        await cible.tap();
        await verifierChoix(page, id);
        const dimensions = await cible.evaluate(el => ({
          hauteur: el.getBoundingClientRect().height, debordement: el.scrollWidth - el.clientWidth,
        }));
        expect(dimensions.hauteur, id).toBeGreaterThanOrEqual(42);
        expect(dimensions.debordement, id).toBeLessThanOrEqual(0);
      }
      expect(await themes(page).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    });
  }
});
