import { expect, test } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

test.beforeEach(async ({ page }) => {
  await bouchonnerReseau(page);
  await page.addInitScript(() => {
    localStorage.setItem("axiom:onboarding:v1", JSON.stringify({ completed: true, step: 0 }));
  });
});

test("le thème choisi dans Affichage reste actif dans les réglages après rechargement", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Affichage et études", exact: true }).click();
  const themes = page.getByRole("group", { name: "Thème", exact: true });
  await expect(themes.getByRole("button")).toHaveCount(8);
  for (const [name, id] of [["Brume", "brume"], ["Océan", "ocean"], ["Ambre", "ambre"]]) {
    await themes.getByRole("button", { name, exact: true }).click();
    await expect(themes.getByRole("button", { pressed: true })).toHaveAccessibleName(name);
    await expect(page.locator("html")).toHaveAttribute("data-theme", id);
    expect(await page.evaluate(() => localStorage.getItem("axiom:theme"))).toBe(id);
  }
  await page.reload();
  await page.getByRole("button", { name: "Ouvrir les réglages", exact: true }).click();
  await expect(themes.getByRole("button", { pressed: true })).toHaveAccessibleName("Ambre");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "ambre");
});

test("sur mobile, les aperçus tiennent dans le menu et restent accessibles au toucher", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Options", exact: true }).click();
  await page.getByRole("button", { name: "Affichage et études", exact: true }).click();
  const themes = page.getByRole("group", { name: "Thème", exact: true });
  await themes.getByRole("button", { name: "Océan", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "ocean");
  expect(await themes.evaluate((zone) => zone.scrollWidth <= zone.clientWidth)).toBe(true);
  expect(await themes.getByRole("button").evaluateAll((boutons) => boutons.every(
    (bouton) => bouton.scrollWidth <= bouton.clientWidth && bouton.clientHeight >= 42,
  ))).toBe(true);
});
