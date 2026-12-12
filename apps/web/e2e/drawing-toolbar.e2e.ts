import { expect, test } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

test("Dessins — choix d’une variante et confirmation avant effacement", async ({ page }) => {
  await bouchonnerReseau(page);
  await page.addInitScript(() => {
    localStorage.setItem("axiom:onboarding:v1", JSON.stringify({ completed: true, step: 0 }));
  });
  await page.goto("/");
  const barre = page.getByRole("navigation", { name: "Outils de dessin" });
  const autres = barre.getByRole("button", { name: /Autres outils de dessin/ });
  await autres.click();
  const choix = page.getByRole("dialog", { name: "Autres outils de dessin" });
  await choix.getByRole("button", { name: "Canal parallèle" }).click();
  await expect(choix).not.toBeVisible();
  await expect(autres).toHaveAttribute("aria-pressed", "true");
  await expect(autres).toHaveAccessibleName(/Canal parallèle/);

  const effacer = barre.getByRole("button", { name: "Effacer tout" });
  await effacer.click();
  const confirmation = page.getByRole("alertdialog", { name: /Effacer tous les dessins/ });
  await expect(confirmation.getByRole("button", { name: "Annuler" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirmation).not.toBeVisible();
  await expect(effacer).toBeFocused();
  await expect(autres).toHaveAttribute("aria-pressed", "true");
  await effacer.click();
  await confirmation.getByRole("button", { name: "Effacer tout" }).click();
  await expect(confirmation).not.toBeVisible();
  await expect(barre.getByRole("button", { name: "Curseur" })).toHaveAttribute("aria-pressed", "true");
});
