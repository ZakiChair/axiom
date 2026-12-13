import { expect, test, type Page } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";

const routeMarche = "**/api.binance.com/api/v3/ticker/24hr?symbolStatus=TRADING";
const paires = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "ADAUSDC", "DOGEUSDT", "XRPUSDC"];
const cotations = paires.map((symbol, i) => ({
  symbol, lastPrice: "50000", priceChangePercent: String(i - 2), quoteVolume: String(1000 - i),
  highPrice: "52000", lowPrice: "41000",
}));

async function ouvrir(page: Page) {
  await page.keyboard.press("Control+k");
  const champ = page.getByRole("textbox", { name: "Saisie de commande" });
  await champ.fill("EQS");
  await champ.press("Enter");
  const marche = page.getByRole("region", { name: "Marché 24 h" });
  await expect(marche).toBeVisible();
  return marche;
}

test.beforeEach(async ({ page }) => {
  await bouchonnerReseau(page);
  await page.addInitScript(() => localStorage.setItem("axiom:onboarding:v1", JSON.stringify({ completed: true, step: 0 })));
  await page.route(routeMarche, route => route.fulfill({ json: cotations }));
  await page.goto("/");
  await expect(page.locator(".axiom-toolbar")).toBeVisible();
});

test("les filtres rapides opèrent sur une seule photo et l’étoile suit le groupe actif", async ({ page }) => {
  let lectures = 0;
  await page.route(routeMarche, route => { lectures++; return route.fallback(); });
  const m = await ouvrir(page);
  const bouton = (name: string | RegExp) => m.getByRole("button", { name });
  const lignes = bouton(/^Voir .* sur le graphique/);
  await expect(lignes).toHaveCount(6);
  await expect(lignes.first()).toHaveAccessibleName("Voir BTCUSDT sur le graphique");
  await bouton("Page suivante").click();
  await expect(lignes).toHaveCount(1);
  await bouton("Hausses").click();
  await expect(lignes).toHaveCount(4);
  await expect(lignes.first()).toHaveAccessibleName("Voir XRPUSDC sur le graphique");
  await bouton("Baisses").click();
  await expect(lignes).toHaveCount(2);
  await bouton("Toutes").click();
  await m.getByRole("searchbox").fill("xrp/usdt");
  await expect(lignes).toHaveCount(1);
  await bouton("Ajouter XRPUSDT aux favoris").click();
  await bouton(/^Favoris$/).click();
  await bouton("Retirer XRPUSDT des favoris").click();
  await expect(m.getByText(/Aucune paire/)).toBeVisible();
  await bouton("Tout afficher").click();
  await expect(lignes).toHaveCount(6);
  await bouton("Replier le marché 24 h").click();
  await expect(lignes).toHaveCount(0);
  await bouton("Déplier le marché 24 h").click();
  expect(lectures).toBe(1);
  await page.route(routeMarche, route => route.fulfill({ status: 429 }));
  await bouton("Actualiser les cotations").click();
  await expect(m.getByRole("alert")).toContainText("Dernier instantané conservé");
  await expect(lignes).toHaveCount(6);
});

test("un accès refusé autorise un nouvel essai et préserve les scans avancés", async ({ page }) => {
  await page.route(routeMarche, route => route.fulfill({ status: 451 }), { times: 1 });
  const m = await ouvrir(page);
  await expect(m.getByRole("alert")).toContainText("Accès à Binance refusé");
  await expect(page.getByRole("button", { name: "Lancer le screen" })).toBeEnabled();
  await m.getByRole("button", { name: "Actualiser les cotations" }).click();
  await expect(m.getByRole("alert")).toHaveCount(0);
  await expect(m.getByRole("searchbox")).toBeVisible();
});

for (const largeur of [320, 1440]) {
  test("tri par volume et retour au graphique à " + largeur + " px", async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: largeur === 320 ? 640 : 940 });
    const m = await ouvrir(page);
    const paire = m.getByRole("button", { name: /^Voir .* sur le graphique/ }).first();
    await expect(paire).toBeInViewport({ ratio: 0.9 });
    expect(await m.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await m.getByRole("button", { name: /Trier par Volume/ }).click();
    await expect(paire).toHaveAccessibleName("Voir XRPUSDC sur le graphique");
    await m.getByRole("searchbox").fill("ETH/USDT");
    await paire.click();
    await expect(m).toBeHidden();
    await expect(page.locator("[data-chart-banner]").first()).toContainText("ETHUSDT");
    await ouvrir(page);
    await expect(m.getByRole("searchbox")).toHaveValue("ETH/USDT");
  });
}

test("l’étoile garde la source d’un autre groupe et distingue USDT d’USDC", async ({ page }) => {
  await page.evaluate(async () => {
    const chemin = "/src/store/watchlist.ts";
    const { watchlistStore } = await import(chemin);
    watchlistStore.getState().setAll(["XRPUSDT"], { XRPUSDT: "mexc" });
    watchlistStore.getState().addGroup("Étude");
  });
  const m = await ouvrir(page);
  await m.getByRole("searchbox").fill("xrp");
  await m.getByRole("button", { name: "Ajouter XRPUSDT aux favoris" }).click();
  await m.getByRole("button", { name: "Favoris", exact: true }).click();
  await expect(m.getByRole("button", { name: "Voir XRPUSDT sur le graphique" })).toBeVisible();
  await expect(m.getByRole("button", { name: "Voir XRPUSDC sur le graphique" })).toHaveCount(0);
  await expect(m.getByText(/Groupe « Étude »/)).toContainText("d’autres places");
  await m.getByRole("button", { name: "Retirer XRPUSDT des favoris" }).click();
  const liste = await page.evaluate(async () => {
    const chemin = "/src/store/watchlist.ts";
    const { watchlistStore } = await import(chemin);
    const { groups, sources } = watchlistStore.getState();
    return { symbole: groups[0].symbols, source: sources.XRPUSDT };
  });
  expect(liste).toEqual({ symbole: ["XRPUSDT"], source: "mexc" });
});

test("le radar mesure la liste à la demande et ouvre la paire à l’échelle choisie", async ({ page }) => {
  const instant = Date.UTC(2026, 8, 12, 9, 10);
  await page.clock.setFixedTime(instant);
  await ouvrir(page);
  let lectures = 0;
  await page.route("**/api.binance.com/api/v3/klines*", route => {
    const params = new URL(route.request().url()).searchParams;
    const durees = new Map([["15m", 900_000], ["1h", 3_600_000], ["4h", 14_400_000], ["1d", 86_400_000]]);
    const pas = durees.get(params.get("interval") ?? "");
    if (!pas || params.get("limit") !== "201") return route.fallback();
    lectures++;
    const fin = Math.floor(instant / pas) * pas;
    const json = Array.from({ length: 201 }, (_, i) => {
      const t = fin - (200 - i) * pas;
      const cours = String(100 + i);
      return [t, cours, cours, cours, cours, "10", t + pas - 1];
    });
    return route.fulfill({ json });
  });
  await page.getByRole("button", { name: "Radar", exact: true }).click();
  const radar = page.getByRole("region", { name: "Radar de marché" });
  const bouton = (name: string) => radar.getByRole("button", { name, exact: true });
  const cellule = bouton("Ouvrir ETHUSDT en 4h");
  await expect(cellule).toBeDisabled();
  expect(lectures).toBe(0);
  await bouton("Lancer le radar").click();
  await expect(radar.getByRole("status")).toContainText("12 / 12 mesurées");
  await expect(cellule).toContainText("▲");
  await bouton("RSI").click();
  await expect(cellule).toContainText("100.0");
  await bouton("Volume relatif").click();
  await expect(cellule).toContainText("1.00×");
  expect(lectures).toBe(12);
  await cellule.click();
  await expect(radar).toBeHidden();
  const bandeau = page.locator("[data-chart-banner]").first();
  await expect(bandeau).toContainText("ETHUSDT");
  await expect(bandeau).toContainText("4h");
});
