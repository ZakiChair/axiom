import { expect, test, type Page } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

const journal = (page: Page) => page.locator('[data-window-id="expy"]');

async function ouvrir(page: Page) {
  await page.goto("/");
  await expect(page.locator(".axiom-toolbar")).toBeVisible();
  await page.keyboard.press("Control+k");
  const commande = page.getByRole("textbox", { name: "Saisie de commande" });
  await commande.fill("EXPY");
  await commande.press("Enter");
  await expect(journal(page)).toBeVisible();
  return journal(page);
}

async function exemples(page: Page) {
  await page.addInitScript(() => {
    const jour = 86400000;
    const maintenant = Date.now();
    const exemple = { direction: "long", symbol: "BTCUSDT", entree: 100, taille: 2, stopInitial: 90,
      tags: [], ouvertTs: maintenant - 42 * jour, fermeTs: maintenant - jour };
    localStorage.setItem("axiom:expy:v1", JSON.stringify([
      { ...exemple, id: "1", sortie: 120, fermeTs: maintenant - 40 * jour, note: "Première analyse" },
      { ...exemple, id: "2", sortie: 90, symbol: "ETHUSDT", source: "binance", tags: ["paper", "matin"] },
      { ...exemple, id: "3", sortie: 110, stopInitial: 100, source: "binance", tags: ["paper"] },
      { ...exemple, id: "4", sortie: null, fermeTs: null, ouvertTs: maintenant - 1000 },
    ]));
  });
}

test.beforeEach(async ({ page }) => {
  await bouchonnerReseau(page);
  await page.addInitScript(() => localStorage.setItem("axiom:onboarding:v1", JSON.stringify({ completed: true, step: 0 })));
});

test("journal manuel · saisie décimale, dates, résultat en R et annotation persistante", async ({ page }) => {
  const expy = await ouvrir(page);
  await expy.getByRole("button", { name: "Saisir mon premier trade" }).click();
  await expy.getByPlaceholder("Symbole", { exact: true }).fill("btcusdt");
  await expy.getByRole("button", { name: "Short", exact: true }).click();
  await expy.getByPlaceholder("Entrée").fill("100,50");
  await expy.getByPlaceholder("Stop").fill("105,50");
  await expy.getByPlaceholder("Taille").fill("2");
  await expy.getByPlaceholder("Sortie (opt.)").fill("90,50");
  await expy.getByText(/Dates du trade/).click();
  await expy.getByLabel("Ouverture", { exact: true }).fill("2024-01-02T10:00");
  await expy.getByLabel("Clôture", { exact: true }).fill("2024-01-01T10:00");
  const ajouter = expy.getByRole("button", { name: "Ajouter", exact: true });
  await ajouter.click();
  await expect(expy.getByRole("status")).toContainText("Vérifiez les deux dates");
  await expy.getByLabel("Clôture", { exact: true }).fill("2024-01-03T10:00");
  await ajouter.click();
  await expect(expy.getByRole("slider")).toHaveAttribute("aria-valuetext", /cumul \+2.00 R/);
  await expect(expy.getByText("Aucune perte")).toBeVisible();
  await expy.getByRole("button", { name: "Ajouter une note" }).click();
  await expy.getByLabel("Note du trade").fill("Respect du plan");
  await expy.getByRole("button", { name: "Enregistrer la note" }).click();
  await expect(expy.getByText("Respect du plan")).toBeVisible();
  const lignes = await page.evaluate(() => JSON.parse(localStorage.getItem("axiom:expy:v1")!));
  expect(lignes).toHaveLength(1);
  expect(lignes[0]).toMatchObject({ symbol: "BTCUSDT", note: "Respect du plan", taille: 2, sortie: 90.5 });
  expect(lignes[0].fermeTs - lignes[0].ouvertTs).toBe(86400000);
});

test("la courbe et la liste suivent les mêmes filtres, PAPER sans stop reste hors du calcul", async ({ page }) => {
  await exemples(page);
  const expy = await ouvrir(page);
  const courbe = expy.getByRole("slider");
  const liste = expy.getByRole("article");
  await expect(liste).toHaveCount(4);
  await expect(expy.getByText("1 clôturé sans R")).toBeVisible();
  await expect(courbe).toHaveAttribute("aria-valuetext", /ETHUSDT.*cumul \+1.00 R/);
  await courbe.press("ArrowLeft");
  await expect(courbe).toHaveAttribute("aria-valuetext", /BTCUSDT.*cumul \+2.00 R/);
  await expy.getByLabel("Période", { exact: true }).selectOption("7");
  await expect(liste).toHaveCount(3);
  await expect(courbe).toHaveAttribute("aria-valuetext", /cumul -1.00 R/);
  await expy.getByLabel("Tag", { exact: true }).selectOption("paper");
  await expect(liste).toHaveCount(2);
  await expy.getByLabel("Instrument", { exact: true }).selectOption("BTCUSDT");
  await expect(liste).toHaveCount(1);
  await expect(courbe).toHaveCount(0);
  await expect(expy.getByText("R indisponible")).toBeVisible();
  await expy.getByRole("button", { name: "Réinitialiser", exact: true }).click();
  await expy.getByRole("searchbox").fill("analyse");
  await expect(liste).toHaveCount(1);
  await expect(courbe).toHaveAttribute("aria-valuetext", /cumul \+2.00 R/);
});

test("les filtres restent explicites après suppression de leur dernier résultat", async ({ page }) => {
  await exemples(page);
  const expy = await ouvrir(page);
  const instrument = expy.getByLabel("Instrument", { exact: true });
  const tag = expy.getByLabel("Tag", { exact: true });
  await instrument.selectOption("ETHUSDT");
  await tag.selectOption("matin");
  await expy.getByRole("button", { name: "Supprimer le trade ETHUSDT" }).click();
  await expy.getByRole("button", { name: "Confirmer la suppression du trade ETHUSDT" }).click();
  await expect(expy.getByText("Aucun trade pour ces filtres")).toBeVisible();
  await expect(instrument).toHaveValue("ETHUSDT");
  await expect(tag).toHaveValue("matin");
  await expy.getByRole("button", { name: "Réinitialiser", exact: true }).click();
  await expect(expy.getByRole("article")).toHaveCount(3);
});

test("les dates hors domaine ou inversées restent consultables hors performance", async ({ page }) => {
  await page.addInitScript(() => {
    const exemple = { direction: "long", symbol: "BTCUSDT", entree: 100, taille: 2,
      stopInitial: 90, tags: [], ouvertTs: 1000, sortie: 110 };
    localStorage.setItem("axiom:expy:v1", JSON.stringify([
      { ...exemple, id: "ancien", fermeTs: 999 },
      { ...exemple, id: "hors-domaine", fermeTs: 1e20 },
    ]));
  });
  const expy = await ouvrir(page);
  await expect(expy.getByRole("article")).toHaveCount(2);
  await expect(expy.getByText("Date invalide · résultat exclu")).toHaveCount(2);
  await expect(expy.getByText("Dates invalides · 2 hors calcul")).toBeVisible();
  await expect(expy).not.toContainText("Invalid Date");
  await expect(expy.getByRole("slider")).toHaveCount(0);
});

async function refuserProchaineSauvegarde(page: Page) {
  await page.evaluate(() => {
    const ecrire = Storage.prototype.setItem;
    Storage.prototype.setItem = function (cle, valeur) {
      if (cle === "axiom:expy:v1") {
        Storage.prototype.setItem = ecrire;
        throw new DOMException("Stockage plein", "QuotaExceededError");
      }
      ecrire.call(this, cle, valeur);
    };
  });
}

test("une création en attente garde une seule saisie pour la note et la sortie", async ({ page }) => {
  const expy = await ouvrir(page);
  await refuserProchaineSauvegarde(page);
  await expy.getByRole("button", { name: "+ Trade" }).click();
  await expy.getByPlaceholder("Entrée").fill("100");
  await expy.getByPlaceholder("Stop").fill("95");
  await expy.getByPlaceholder("Taille").fill("4");
  await expy.getByRole("button", { name: "Ajouter", exact: true }).click();
  await expect(expy.getByRole("alert")).toBeVisible();
  await expy.getByRole("button", { name: "Masquer" }).click();
  await expect(expy.getByRole("button", { name: "Ajouter une note" })).toHaveCount(0);
  await expect(expy.getByRole("button", { name: "Clôturer" })).toHaveCount(0);
  await expy.getByRole("button", { name: "Modifier la saisie en attente" }).click();
  await expy.getByPlaceholder("Note (optionnel)").fill("Ajout après refus");
  await expy.getByPlaceholder("Sortie (opt.)").fill("110");
  await expy.getByRole("button", { name: "Réessayer", exact: true }).click();
  const lignes = await page.evaluate(() => JSON.parse(localStorage.getItem("axiom:expy:v1")!));
  expect(lignes).toHaveLength(1);
  expect(lignes[0]).toMatchObject({ note: "Ajout après refus", sortie: 110, fermeTs: expect.any(Number) });
});

test("réessayer une note ne clôture pas un autre trade en cours d’édition", async ({ page }) => {
  await exemples(page);
  const expy = await ouvrir(page);
  await expy.getByRole("button", { name: "Clôturer" }).click();
  await expy.getByLabel("Prix de sortie", { exact: true }).fill("120");
  await refuserProchaineSauvegarde(page);
  await expy.getByRole("button", { name: "Modifier la note" }).click();
  await expy.getByLabel("Note du trade").fill("Annotation corrigée");
  await expy.getByRole("button", { name: "Enregistrer la note" }).click();
  await expect(expy.getByRole("alert")).toContainText("Non enregistré");
  await expect(expy.getByText("Annotation corrigée")).toBeVisible();
  await expy.getByRole("button", { name: "Réessayer" }).click();
  await expect(expy.getByRole("alert")).toHaveCount(0);
  const lignes = await page.evaluate(() => JSON.parse(localStorage.getItem("axiom:expy:v1")!));
  expect(lignes).toHaveLength(4);
  expect(lignes[0].note).toBe("Annotation corrigée");
  expect(lignes[3]).toMatchObject({ sortie: null, fermeTs: null });
  await expect(expy.getByLabel("Prix de sortie", { exact: true })).toHaveValue("120");
});

test.describe("téléphone", () => {
  test.use({ viewport: { width: 320, height: 740 }, isMobile: true, hasTouch: true });
  test("la courbe répond au toucher et la saisie reste dans la fenêtre à 320 px", async ({ page }) => {
    await exemples(page);
    const expy = await ouvrir(page);
    const courbe = expy.getByRole("slider");
    await expect(courbe).toBeInViewport({ ratio: 1 });
    await expy.getByRole("button", { name: "Filtres · 0" }).tap();
    await expy.getByLabel("Période", { exact: true }).selectOption("7");
    await expy.getByRole("button", { name: "Filtres · 1" }).tap();
    await expy.getByRole("button", { name: "Réinitialiser", exact: true }).tap();
    await courbe.tap({ position: { x: 15, y: 30 } });
    await expect(courbe).toHaveAttribute("aria-valuenow", "1");
    await expy.getByRole("button", { name: "+ Trade" }).tap();
    await expy.getByText(/Dates du trade/).tap();
    await expect(expy.getByLabel("Ouverture", { exact: true })).toBeVisible();
    expect(await expy.locator(".expy-journal").evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  });
});
