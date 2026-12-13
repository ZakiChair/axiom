import { expect, test, type Page } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";
import { adresseA, bouchonnerArchiveHl, bouchonnerHyperliquid } from "./helpers/futures-hl";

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
    await page.route("**/hl-reservoir/index.json", r => r.fulfill({ path: "public/hl-reservoir/index.json" }));
    await page.route("**/hl-reservoir/b.json", r => r.fulfill({ path: "public/hl-reservoir/b.json" }));
    await panneau.getByRole("button", { name: "Historique HL" }).tap();
    const serie = panneau.locator(".fut-serie");
    const trace = serie.getByRole("slider");
    await expect(trace).toBeVisible();
    await trace.tap({ position: { x: 1, y: 7 } });
    await expect(trace).toHaveAttribute("aria-valuenow", "1");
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

test("sans daemon, les agrégats publics et les exécutions du relevé direct restent séparés", async ({ page }) => {
  const debut = Date.UTC(2026, 0, 1);
  const jour = 86_400_000;
  await page.route("**/hl-reservoir/index.json", r => r.fulfill({ json: { actifs: ["BTC", "xyz:NVDA"], debut, fin: debut + 10 * jour - 1 } }));
  await page.route("**/hl-reservoir/b.json", r => r.fulfill({ json: { BTC: [[debut, 1550, 300, 3, 1]] } }));
  await page.route("**/hl-reservoir/x.json", r => r.fulfill({ json: { "xyz:NVDA": [[debut + jour, 0, 70, 0, 4]] } }));
  const panneau = await commande(page, "FUT");
  await expect(panneau).toContainText("81,103.20");
  await panneau.getByRole("button", { name: "Historique HL" }).click();
  const archive = panneau.getByRole("region", { name: "Archives Hyperliquid" });
  await expect(archive).toContainText("Hydromancer Reservoir");
  await expect(archive).toContainText("$1.55K");
  await expect(archive.getByRole("slider")).toHaveCount(2);
  await expect(archive.getByRole("button", { name: "Activer la collecte" })).toHaveCount(0);
  await archive.getByLabel("Actif des archives").selectOption("xyz:NVDA");
  await expect(archive).toContainText("$70.00");
  await expect(archive).not.toContainText("$1.55K");
  await expect(archive.getByRole("slider")).toHaveCount(1);
});

test("malgré une panne du direct, lecture locale, détail, pagination, compte, positions et collecte", async ({ page }) => {
  await bouchonnerArchiveHl(page);
  await page.reload();
  await expect(page.locator(".axiom-toolbar")).toBeVisible();
  const panneau = await commande(page, "FUT");
  await expect(panneau).toContainText("HTTP 503");
  await panneau.getByRole("button", { name: "Historique HL" }).click();
  const archive = panneau.getByRole("region", { name: "Archives Hyperliquid" });
  const lignes = archive.getByLabel("Exécutions archivées").locator("li");
  await expect(lignes).toHaveCount(25);
  await expect(lignes.first()).toContainText("00:00:00.123");
  await expect(lignes.first()).toContainText("$50,000.00");
  await archive.getByRole("button", { name: "Suivant" }).click();
  await expect(lignes).toHaveCount(1);
  await archive.getByRole("button", { name: "Détail" }).click();
  await expect(lignes).toHaveCount(25);
  await expect(archive.getByRole("button", { name: "Dézoomer" })).toBeVisible();
  const requete = page.waitForRequest(r => new URL(r.url()).searchParams.get("adresse") === adresseA);
  await lignes.first().getByRole("button").click();
  await requete;
  await archive.getByRole("button", { name: "Positions", exact: true }).click();
  await expect(archive).toContainText("heure inconnue");
  await expect(archive.getByLabel("Positions archivées")).toContainText("$42,123.00");
  await expect(archive.getByRole("slider", { name: "Répartition des seuils par prix" })).toBeVisible();
  await expect(archive.getByLabel("Exécutions archivées")).toHaveCount(0);
  await archive.getByRole("button", { name: "Activer la collecte" }).click();
  await expect(archive).toContainText("Collecte locale · activée");
  await archive.getByRole("button", { name: "Arrêter la collecte" }).click();
  await expect(archive).toContainText("Collecte locale · arrêtée");
});

test("le lien direct ouvre l’historique sans marquer la fenêtre de la session normale", async ({ page }) => {
  await bouchonnerArchiveHl(page);
  await page.route("**/hl-reservoir/index.json", r => r.fulfill({ path: "public/hl-reservoir/index.json" }));
  await page.route("**/hl-reservoir/b.json", r => r.fulfill({ path: "public/hl-reservoir/b.json" }));
  await page.goto("/?vue=historique-hl");
  const archive = page.getByRole("region", { name: "Archives Hyperliquid" });
  await expect(archive.getByLabel("Exécutions archivées")).toBeVisible();
  await archive.getByRole("button", { name: "Archive publique" }).click();
  await expect(archive).toContainText("Hydromancer Reservoir");
  await expect(archive.getByLabel("Exécutions archivées")).toHaveCount(0);
  await archive.getByRole("button", { name: "Archives locales" }).click();
  await expect(archive.getByLabel("Exécutions archivées")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("axiom:seen:liquidations"))).toBeNull();
  await expect(page.getByRole("link", { name: "Retrouver ma session" })).toBeVisible();
});

test("par prix inclut toute la période et distingue les exécutions des seuils sur le graphique", async ({ page }) => {
  await bouchonnerArchiveHl(page);
  await page.route("**/hlprix/**", r => {
    const p = new URL(r.request().url()).searchParams;
    const depuis = Number(p.get("depuis")), jusqua = Number(p.get("jusqua"));
    const total = p.get("sens") === "short" ? 0 : 26;
    const niveaux = total ? [{ prix: 50000, prixMin: 50000, prixMax: 50000, nombre: total, usd: 650000, sens: "long" }] : [];
    return r.fulfill({ json: { coin: "BTC", depuis, jusqua, total, niveaux } });
  });
  await page.goto("/?vue=historique-hl");
  const archive = page.getByRole("region", { name: "Archives Hyperliquid" });
  const profil = page.locator("[data-profil-prix-hl]");
  await expect(archive.getByLabel("Exécutions archivées").locator("li")).toHaveCount(25);
  await archive.getByRole("button", { name: "Par prix" }).click();
  const prix = archive.getByRole("slider", { name: "Liquidations par prix d’exécution" });
  await expect(prix).toHaveAttribute("aria-valuetext", /50,000\.00.*Longs 26/);
  await expect(profil).toHaveCount(0);
  await archive.getByRole("button", { name: "Afficher sur le graphique" }).click();
  await expect(profil).toHaveAttribute("data-profil-prix-hl", "executions");
  await archive.getByRole("button", { name: "Positions", exact: true }).click();
  await expect(profil).toHaveAttribute("data-profil-prix-hl", "seuils");
  await archive.getByRole("button", { name: "Liquidations", exact: true }).click();
  await expect(profil).toHaveAttribute("data-profil-prix-hl", "executions");
  await archive.getByRole("button", { name: "Shorts" }).click();
  await expect(archive).toContainText("Aucune liquidation archivée");
  await expect(profil).toHaveCount(0);
  await archive.getByRole("button", { name: "Temps" }).click();
  await archive.getByRole("button", { name: "Tous" }).click();
  await expect(archive.getByRole("slider", { name: "Liquidations par intervalle" })).toBeVisible();
});

test("le lien prix ouvre le profil public au complet sur téléphone et permet de retrouver les bougies", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const debut = Date.UTC(2026, 0, 1), fin = debut + 86400000 - 1;
  const tranche = { prix: 53000, prixMin: 52900, prixMax: 53100, sens: "long", usd: 800, nombre: 5, tranche: 3 };
  const niveaux = [
    { ...tranche, tranche: 1, prixMin: 51000, prixMax: 51000, prix: 51000, usd: 120, nombre: 2 },
    tranche, { ...tranche, sens: "short", prix: 52950, usd: 300, nombre: 3 },
  ];
  await page.route("**/hl-reservoir/index.json", r => r.fulfill({ json: { actifs: ["BTC"], debut, fin } }));
  await page.route("**/hl-prix/b.json", r => r.fulfill({ json: { BTC: { coin: "BTC", depuis: debut, jusqua: fin, niveaux, total: 10 } } }));
  await page.goto("/?vue=prix-hl");
  const archive = page.getByRole("region", { name: "Archives Hyperliquid" });
  const prix = archive.getByRole("slider", { name: "Liquidations par prix d’exécution" });
  await expect(prix).toHaveAttribute("aria-valuetext", /52,900.*53,100.*Longs 5.*Shorts 3/);
  await expect(archive.getByLabel("Jour de fin UTC")).toHaveCount(0);
  await expect(archive).toContainText("Archive publique entière");
  await expect(archive).toContainText("Hydromancer Reservoir");
  await archive.getByRole("button", { name: "Détail", exact: true }).click();
  const detail = archive.getByLabel("Prix exécutés dans la tranche choisie").getByRole("listitem");
  await expect(detail).toHaveCount(2);
  await archive.getByRole("button", { name: "Tranche inférieure" }).click();
  await expect(prix).toHaveAttribute("aria-valuetext", /51,000.*Longs 2/);
  await expect(detail).toHaveCount(1);
  await expect(detail).toContainText("$51000");
  await archive.getByRole("button", { name: "Shorts" }).click();
  await expect(prix).toHaveAttribute("aria-valuetext", /Shorts 3/);
  await expect(prix).not.toHaveAttribute("aria-valuetext", /Longs/);
  const profil = page.locator('[data-profil-prix-hl="executions"]');
  await expect(profil).toHaveCount(1);
  expect(await archive.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  await archive.getByRole("button", { name: "Voir le graphique" }).click();
  await expect(archive).not.toBeVisible();
  await expect(profil).toBeVisible();
  await page.getByLabel("Masquer le profil Hyperliquid").click();
  await expect(profil).toHaveCount(0);
});
