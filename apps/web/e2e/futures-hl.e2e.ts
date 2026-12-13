import { expect, test, type Page } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";
import { adresseA, bouchonnerHyperliquid } from "./helpers/futures-hl";

test.beforeEach(async ({ page }) => {
  await bouchonnerReseau(page);
  await bouchonnerHyperliquid(page);
  await page.addInitScript(() =>
    localStorage.setItem("axiom:onboarding:v1", JSON.stringify({ completed: true, step: 0 })));
  await page.goto("/");
  await expect(page.locator(".axiom-toolbar")).toBeVisible();
});

async function commande(page: Page, code: string) {
  await page.keyboard.press("Control+k");
  const champ = page.getByRole("textbox", { name: "Saisie de commande" });
  await champ.fill(code);
  await champ.press("Enter");
  return page.locator('[data-window-id="liquidations"]');
}

test("FUT dirige LIQ vers Hyperliquid, distingue prix de liquidation et exécution puis change d’actif localement", async ({ page }) => {
  const symbole = page.locator(".terminal-symbol strong");
  const avant = await symbole.innerText();
  const panneau = await commande(page, "LIQ");
  await expect(panneau.getByRole("button", { name: "Futures" })).toBeVisible();
  await commande(page, "FUT");
  const actif = panneau.getByLabel("Actif Hyperliquid");
  await expect(actif).toHaveValue("BTC");
  await expect(panneau).toContainText("$94,721.40");
  await expect(panneau).toContainText("+0.0013%");
  await expect(panneau).toContainText("81,103.20");
  await expect(panneau).toContainText("112,932.00");
  await panneau.getByRole("button", { name: /^Longs/ }).click();
  await expect(panneau).not.toContainText("112,932.00");
  await panneau.getByRole("button", { name: /^Tous/ }).click();
  await panneau.getByRole("button", { name: /^Exécutions/ }).click();
  for (const texte of ["Ouverture", "Renfort", "Réduction", "Fermeture", "Liquidation"]) {
    await expect(panneau).toContainText(texte);
  }
  const filtre = panneau.getByLabel("Type d’exécution");
  await filtre.selectOption("sorties");
  await expect(panneau.locator(".fut-lignes")).toContainText("Fermeture");
  await expect(panneau.locator(".fut-lignes")).not.toContainText("Renfort");
  await panneau.getByRole("button", { name: /^Shorts/ }).click();
  await panneau.getByRole("button", { name: /Rafraîchir/ }).click();
  await expect(panneau.getByRole("button", { name: /Rafraîchir/ })).toBeEnabled();
  await expect(filtre).toHaveValue("sorties");
  await expect(panneau.getByRole("button", { name: /^Shorts/ })).toHaveAttribute("aria-pressed", "true");
  await expect(panneau.locator(".fut-lignes")).not.toContainText("Liquidation");
  await panneau.getByRole("button", { name: /^Tous/ }).click();
  await panneau.getByRole("button", { name: /^Liquidations/ }).click();
  await expect(panneau).toContainText("94,010.00");
  await expect(panneau).not.toContainText("94,150.00");
  await actif.selectOption("ETH");
  await expect(panneau).toContainText("$3,625.12");
  await expect(panneau).not.toContainText("94,010.00");
  await expect(panneau).toContainText("Aucune liquidation");
  await actif.selectOption("kPEPE");
  await expect(panneau).toContainText("Aucun compte");
  await expect(symbole).toHaveText(avant);
});

test("une adresse doit être valide et n’est envoyée qu’à la validation, sans mémorisation", async ({ page }) => {
  const panneau = await commande(page, "FUT");
  await expect(panneau).toContainText("112,932.00");
  const requetes: string[] = [];
  page.on("request", (r) => {
    if (r.url() === "https://api.hyperliquid.xyz/info") requetes.push(r.postData() ?? "");
  });
  await panneau.getByRole("button", { name: "Filtrer par adresse" }).click();
  const adresse = panneau.getByLabel("Adresse publique");
  await adresse.fill("0x123");
  await adresse.press("Enter");
  await expect(panneau.getByRole("alert")).toContainText("40");
  await adresse.fill(adresseA);
  expect(requetes).toHaveLength(0);
  await adresse.press("Enter");
  await expect(panneau).toContainText("81,103.20");
  await expect(panneau).not.toContainText("112,932.00");
  expect(requetes.some((r) => r.includes(adresseA))).toBe(true);
  expect(await page.evaluate((a) => JSON.stringify(localStorage).includes(a), adresseA)).toBe(false);
  await panneau.getByRole("button", { name: "Retirer le filtre d’adresse" }).click();
  await expect(panneau).toContainText("112,932.00");
});

test.describe("téléphone", () => {
  test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true });
  test("le catalogue donne accès aux positions et aux mouvements sans débordement horizontal", async ({ page }) => {
    await page.getByRole("navigation", { name: "Navigation du terminal" }).getByRole("button", { name: "Fonctions" }).tap();
    await page.getByRole("searchbox", { name: "Rechercher une fonction" }).fill("FUT");
    await page.getByRole("menuitem", { name: /^FUT\b/ }).tap();
    const panneau = page.locator('[data-window-id="liquidations"]');
    await expect(panneau).toContainText("81,103.20");
    const deborde = () => panneau.locator(".futures-hl").evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(await deborde()).toBe(false);
    await panneau.getByRole("button", { name: /^Exécutions/ }).tap();
    await expect(panneau).toContainText("Fermeture");
    expect(await deborde()).toBe(false);
  });
});

test("l’actualisation automatique est facultative et s’arrête dès le premier quota atteint", async ({ page }) => {
  await page.clock.install();
  const panneau = await commande(page, "FUT");
  const auto = panneau.getByRole("button", { name: /Auto · 1 min/ });
  await expect(panneau).toContainText("81,103.20");
  await expect(auto).toHaveAttribute("aria-pressed", "false");
  let lectures = 0;
  await page.route("https://api.hyperliquid.xyz/info", (route) => {
    if (route.request().postDataJSON().type === "userFillsByTime") {
      lectures++;
      return route.fulfill({ status: 429, headers: { "Retry-After": "60" } });
    }
    return route.fallback();
  });
  await page.clock.fastForward(61_000);
  expect(lectures).toBe(0);
  await auto.click();
  await expect(auto).toHaveAttribute("aria-pressed", "true");
  await page.clock.fastForward(61_000);
  await expect(panneau.getByRole("alert")).toContainText("429");
  await expect(auto).toHaveAttribute("aria-pressed", "false");
  await page.clock.fastForward(121_000);
  expect(lectures).toBe(1);
});

test("l’historique est paginé et le filtre de sens s’applique à toutes les pages", async ({ page }) => {
  await page.route("https://api.hyperliquid.xyz/info", (route) => {
    const { type, user } = route.request().postDataJSON();
    if (type !== "userFillsByTime") return route.fallback();
    return route.fulfill({ json: user !== adresseA ? [] : Array.from({ length: 26 }, (_, i) => ({
      coin: "BTC", side: i === 25 ? "A" : "B", startPosition: "0", tid: i + 1,
      px: i === 25 ? "91234" : "94000", sz: "0.025", time: Date.now() - 1000 * (1 + i),
    })) });
  });
  const panneau = await commande(page, "FUT");
  await panneau.getByRole("button", { name: "Exécutions" }).click();
  const liste = panneau.locator(".fut-lignes li");
  await expect(liste).toHaveCount(25);
  await panneau.getByRole("button", { name: "Suivant" }).click();
  await expect(liste).toHaveCount(1);
  await expect(liste).toContainText("91,234.00");
  await panneau.getByRole("button", { name: "Longs" }).click();
  await expect(liste).toHaveCount(25);
  await expect(panneau).not.toContainText("91,234.00");
});
