import { test, expect } from "@playwright/test";
import { preparerAxisSr } from "./helpers/axis-sr-telephone";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

for (const largeur of [1366, 320]) {
  test(`AXIS à ${largeur} px · changer de mode, retrouver le signal et conserver le choix`, async ({ page }, testInfo) => {
    const mobile = largeur < 600;
    await page.setViewportSize({ width: largeur, height: mobile ? 620 : 850 });
    await bouchonnerReseau(page);
    await preparerAxisSr(page);
    await page.goto("/");
    const ouvrir = async () => {
      if (mobile) await page.getByRole("button", { name: "Options", exact: true }).click();
      await page.getByRole("button", { name: /^Stratégies/ }).click();
    };
    await ouvrir();
    const menu = page.locator(".axiom-strategies");
    await menu.getByRole("searchbox", {name: "Rechercher une stratégie"}).fill("repli");
    await menu.locator("[data-item-strategie]").click();
    await expect(menu.getByRole("button", {name: "Classique", exact: true})).toHaveAttribute("aria-pressed", "true");
    const mode = menu.getByRole("button", {name: "Sur repli", exact: true});
    await mode.click();
    await expect(mode).toHaveAttribute("aria-pressed", "true");
    await expect(menu.getByText(/Mode expérimental/)).toBeVisible();
    await expect.poll(() => page.evaluate(async () => {
      const path = "/src/chart/drawing.ts";
      return (await import(path)).getActiveChart()?.getDataList().length;
    })).toBeGreaterThanOrEqual(1500);
    await expect.poll(() => menu.evaluate(el => el.querySelector(".strategies-contenu")!.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({path: testInfo.outputPath("strategie.png")});
    await menu.getByRole("button", {name: "Voir le dernier signal"}).click();
    await expect(page.getByText(/AXIS · (Achat|Vente) · bougie du/)).toBeVisible();
    await expect(menu).toHaveCount(0);
    if (mobile) await expect(page.getByRole("button", {name: "Fermer les options"})).toBeHidden();
    await page.reload();
    await ouvrir();
    await expect(mode).toHaveAttribute("aria-pressed", "true");
    const persistance = menu.getByRole("button", { name: "3 clôtures", exact: true });
    await persistance.click();
    await expect(mode).toHaveAttribute("aria-pressed", "false");
    await expect(persistance).toHaveAttribute("aria-pressed", "true");
    await expect(menu.getByText(/trois clôtures de suite/)).toBeVisible();
    await expect(menu.getByText(/signaux plus tardifs/)).toBeVisible();
    await expect.poll(() => menu.evaluate(el => el.querySelector(".strategies-contenu")!.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({path: testInfo.outputPath("trois-clotures.png")});
    await menu.getByRole("button", {name: "Voir le dernier signal"}).click();
    await expect(page.getByText(/AXIS · (Achat|Vente) · bougie du/)).toBeVisible();
    await page.reload();
    await ouvrir();
    await expect(persistance).toHaveAttribute("aria-pressed", "true");
    await menu.getByRole("button", {name: "Éditer les paramètres"}).click();
    await expect(menu.getByText("Trois clôtures acheteuses et vente confirmée")).toHaveCount(0);
    const achat = menu.getByRole("spinbutton", {name: "Achat si score ≥"});
    await achat.press("ArrowDown");
    await expect(achat).toHaveValue("4");
    await expect(achat).toBeFocused();
    await page.screenshot({path: testInfo.outputPath("editeur.png")});
    await menu.getByRole("button", {name: "Classique", exact: true}).click();
    await expect(achat).toHaveValue("4");
    await expect(mode).toHaveAttribute("aria-pressed", "false");
    await expect(persistance).toHaveAttribute("aria-pressed", "false");
  });
}

test("le lien AXIS donne accès au signal sans remplacer les études du terminal", async ({ page }) => {
  await bouchonnerReseau(page);
  await preparerAxisSr(page, [{ defId: "rsi", params: {} }]);
  await page.goto("/?vue=axis");
  await expect(page.getByRole("button", {name: "4h", exact: true})).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => page.evaluate(async () => {
    const path = "/src/chart/drawing.ts";
    return (await import(path)).getActiveChart()?.getDataList().length;
  })).toBeGreaterThanOrEqual(1500);
  await page.getByRole("button", {name: "AXIS · Dernier signal"}).click();
  await expect(page.getByText(/AXIS · (Achat|Vente) · bougie du/)).toBeVisible();
  await page.getByRole("link", {name: "Retrouver ma session"}).click();
  await expect.poll(() => page.evaluate(async () => {
    const path = "/src/store/indicators.ts";
    return (await import(path)).indicatorsStore.getState().indicators.map((i: {defId:string}) => i.defId);
  })).toEqual(["rsi"]);
});
