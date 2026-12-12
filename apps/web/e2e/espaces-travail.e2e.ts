import { expect, test, type Page } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

const ouvrir = (page: Page) => page.getByTitle("Espaces de travail", { exact: true }).click();
const panneau = (page: Page) => page.locator(".terminal-workspaces");
const bouton = (page: Page, name: string) => panneau(page).getByRole("button", { name, exact: true });
const choix = (page: Page, name: string) => panneau(page).getByRole("menuitem", { name, exact: true });

test.beforeEach(async ({ page }) => {
  await bouchonnerReseau(page);
  await page.addInitScript(() => {
    localStorage.setItem("axiom:onboarding:v1", JSON.stringify({ completed: true, step: 0 }));
  });
});

test("WS crée un espace sans boîte native, vérifie les noms et protège la suppression", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".axiom-toolbar")).toBeVisible();
  await page.keyboard.press("Control+k");
  const commande = page.getByRole("textbox", { name: "Saisie de commande" });
  await commande.fill("WS");
  await commande.press("Enter");
  const nom = panneau(page).getByRole("textbox", { name: "Nom de l’espace" });
  await expect(nom).toBeFocused();
  await nom.fill("  ");
  await nom.press("Enter");
  await expect(panneau(page).getByRole("alert")).toContainText("Saisissez");
  await nom.fill("défaut");
  await bouton(page, "Créer").click();
  await expect(panneau(page).getByRole("alert")).toContainText("déjà utilisé");
  await nom.fill("  Suivi  ");
  await nom.press("Enter");
  await expect(choix(page, "Suivi")).toHaveAttribute("aria-current", "true");
  await bouton(page, "Renommer Suivi").click();
  const nouveau = panneau(page).getByRole("textbox", { name: "Nouveau nom" });
  await expect(nouveau).toHaveValue("Suivi");
  await nouveau.fill("Analyse");
  await nouveau.press("Enter");
  await bouton(page, "Supprimer Analyse").click();
  await expect(bouton(page, "Annuler")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(choix(page, "Analyse")).toBeFocused();
  await bouton(page, "Supprimer Analyse").click();
  await bouton(page, "Supprimer").click();
  await expect(choix(page, "Analyse")).toHaveCount(0);
  await expect(choix(page, "Défaut")).toHaveAttribute("aria-current", "true");
  await expect(bouton(page, "Supprimer Défaut")).toHaveCount(0);
});

test("un quota plein laisse l’espace en mémoire et n’annonce pas de sauvegarde réussie", async ({ page }) => {
  await page.addInitScript(() => {
    const ecrire = Storage.prototype.setItem;
    Storage.prototype.setItem = function (cle, valeur) {
      if (cle === "axiom:workspaces:v1" && !sessionStorage.getItem("quota-libere")) {
        throw new DOMException("Stockage plein", "QuotaExceededError");
      }
      ecrire.call(this, cle, valeur);
    };
  });
  await page.goto("/");
  await ouvrir(page);
  await choix(page, "Enregistrer sous…").click();
  await panneau(page).getByRole("textbox").fill("Suivi");
  await bouton(page, "Créer").click();
  await expect(choix(page, "Suivi")).toHaveAttribute("aria-current", "true");
  const alerte = panneau(page).getByRole("alert");
  await expect(alerte).toContainText("Stockage local indisponible");
  await expect(page.getByText("Espace « Suivi » enregistré")).toHaveCount(0);
  await bouton(page, "Renommer Suivi").click();
  await panneau(page).getByRole("textbox").fill("Analyse");
  await bouton(page, "Renommer").click();
  await expect(alerte).toContainText("perdues au rechargement");
  await expect(page.getByText("Espace « Analyse » renommé")).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem("quota-libere", "1"));
  await choix(page, "Actualiser avec la vue actuelle").click();
  await bouton(page, "Actualiser").click();
  await expect(alerte).toHaveCount(0);
  await expect(page.getByText("Espace « Analyse » actualisé")).toBeVisible();
  await page.reload();
  await ouvrir(page);
  await expect(choix(page, "Analyse")).toHaveAttribute("aria-current", "true");
});

test("un espace actualisé retrouve sa grille et son tracé après rechargement", async ({ page }) => {
  await page.goto("/");
  await ouvrir(page);
  await choix(page, "Enregistrer sous…").click();
  await panneau(page).getByRole("textbox").fill("Analyse");
  await bouton(page, "Créer").click();
  await bouton(page, "Grille 2×2").click();
  await expect(page.locator("[data-chart-slot]")).toHaveCount(4);
  await bouton(page, "Grille 2×2").press("ArrowLeft");
  await expect(bouton(page, "Empilés")).toBeFocused();
  await page.keyboard.press("Enter");
  await bouton(page, "Courbe").click();
  await choix(page, "Actualiser avec la vue actuelle").click();
  await bouton(page, "Actualiser").click();
  await expect(choix(page, "Analyse")).toContainText("Empilés · Courbe");
  await choix(page, "Défaut").click();
  await expect(page.locator("[data-chart-slot]")).toHaveCount(1);
  await page.reload();
  await ouvrir(page);
  await expect(bouton(page, "Bougies")).toHaveAttribute("aria-pressed", "true");
  await choix(page, "Analyse").click();
  await expect(page.locator("[data-chart-slot]")).toHaveCount(2);
  await ouvrir(page);
  await expect(bouton(page, "Empilés")).toHaveAttribute("aria-pressed", "true");
  await expect(bouton(page, "Courbe")).toHaveAttribute("aria-pressed", "true");
  await choix(page, "Presets métiers (groupes liés)").click();
  await expect(panneau(page).getByRole("menuitem", { name: /Macro & Souveraineté/ })).toBeVisible();
  await expect(choix(page, "Exporter la sauvegarde…")).toBeVisible();
  await expect(choix(page, "Importer une sauvegarde…")).toBeVisible();
});

test("rétablir un espace actif ou remplacer un homonyme par un preset exige une confirmation", async ({ page }) => {
  await page.goto("/");
  await ouvrir(page);
  const nom = "Chasse Alpha & Contrats";
  await choix(page, "Enregistrer sous…").click();
  await panneau(page).getByRole("textbox").fill(nom);
  await bouton(page, "Créer").click();
  await bouton(page, "Courbe").click();
  await choix(page, nom).click();
  await expect(bouton(page, "Annuler")).toBeFocused();
  await bouton(page, "Annuler").click();
  await expect(bouton(page, "Courbe")).toHaveAttribute("aria-pressed", "true");
  await choix(page, nom).click();
  await bouton(page, "Rétablir").click();
  await ouvrir(page);
  await expect(bouton(page, "Bougies")).toHaveAttribute("aria-pressed", "true");
  await choix(page, "Presets métiers (groupes liés)").click();
  const preset = panneau(page).getByRole("menuitem", { name: /Chasse Alpha & Contrats EQS/ });
  await preset.click();
  await expect(bouton(page, "Annuler")).toBeFocused();
  await bouton(page, "Annuler").click();
  await expect(choix(page, nom)).toContainText("1m");
  await preset.click();
  await bouton(page, "Remplacer").click();
  await expect(panneau(page)).toHaveCount(0);
  await ouvrir(page);
  await expect(choix(page, nom)).toContainText("4h");
});

test.describe("espaces tactiles", () => {
  test.use({ hasTouch: true, isMobile: true });
  test("créer et retrouver un espace reste accessible sur petit écran", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/");
    await page.getByRole("button", { name: "Options", exact: true }).tap();
    await ouvrir(page);
    await bouton(page, "Côte à côte").tap();
    await choix(page, "Enregistrer sous…").tap();
    const nom = "Veille macroéconomique internationale";
    await panneau(page).getByRole("textbox").fill(nom);
    await bouton(page, "Créer").tap();
    await expect(choix(page, nom)).toHaveAttribute("aria-current", "true");
    await expect(choix(page, nom)).toContainText("Côte à côte");
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 640 });
      await expect.poll(() => panneau(page).evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      expect(await panneau(page).locator(".ws-panel button").evaluateAll(nodes =>
        nodes.every(n => n.getBoundingClientRect().height >= 42 && n.scrollWidth <= n.clientWidth)
      )).toBe(true);
    }
  });
});
