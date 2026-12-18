import { expect, test, type Page } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";
import { preparerPrereglages } from "./helpers/prereglages-indicateurs";

// Dernière bougie de preparerPrereglages, encore ouverte.
const maintenant = Date.UTC(2026, 8, 28, 12, 0, 30);

function barriere() {
  let ouvrir!: () => void;
  const attente = new Promise<void>(ok => { ouvrir = ok; });
  return { attente, ouvrir };
}

async function basculer(page: Page, actif: boolean) {
  await page.evaluate(async actif => {
    const { liqMarksStore } = await import("/src/chart/liquidationMarkers.ts");
    liqMarksStore.getState().setActif(actif);
  }, actif);
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(maintenant);
  await bouchonnerReseau(page);
  await preparerPrereglages(page);
});

test("la carte affiche les montants récents pendant le chargement des archives puis conserve leurs valeurs", async ({ page }) => {
  // Pas de seuil temporel dépendant de la machine. La deuxième réponse reste bloquée
  // jusqu'à ce que le navigateur ait réellement peint le premier montant.
  const archives = barriere();
  const demandes: number[] = [];
  await page.route("**/health", route => route.fulfill({ json: {
    ok: true, service: "axiomd", apiVersion: 1, version: "0.1.0", capabilities: ["liquidations"],
  } }));
  const releves = [
    { t: maintenant - 7_200_000, venue: "okx", side: "short", price: 109, qty: 2, usd: 218 },
    { t: maintenant - 180_000, venue: "bybit", side: "long", price: 110, qty: 3, usd: 330 },
  ];
  await page.route("**/liquidations/BTCUSDT*", async route => {
    const params = new URL(route.request().url()).searchParams;
    const depuis = Number(params.get("depuis"));
    const jusqua = Number(params.get("jusqua") ?? maintenant);
    demandes.push(depuis);
    if (depuis <= releves[0]!.t) await archives.attente;
    await route.fulfill({ json: {
      bybitPosition: true, liquidations: releves.filter(r => r.t >= depuis && r.t <= jusqua),
    } });
  });
  await page.addInitScript(() => {
    const proto = CanvasRenderingContext2D.prototype;
    const original = proto.fillText;
    proto.fillText = function (...args) {
      if (this.canvas.hasAttribute("data-lecture-liquidations") && args[0].includes("$330")) {
        this.canvas.setAttribute("data-recent-peint", "oui");
      }
      return original.apply(this, args);
    };
  });
  await page.goto("/");
  await basculer(page, true);
  const etat = () => page.evaluate(async () => {
    const { liqEventsStore } = await import("/src/chart/liquidationMarkers.ts");
    const { events, chargement } = liqEventsStore.getState();
    return { montants: events.map(e => e.usd), chargement };
  });
  try {
    await expect.poll(() => demandes.length).toBeGreaterThan(0);
    expect(demandes[0]).toBeGreaterThan(releves[0]!.t);
    await expect(page.locator('[data-recent-peint="oui"]')).toBeVisible();
    await expect.poll(etat).toEqual({ montants: [330], chargement: true });
  } finally {
    archives.ouvrir();
  }
  const complet = { montants: [218, 330], chargement: false };
  await expect.poll(etat).toEqual(complet);

  // Le nouveau cadrage doit réagréger le même flux sans relire la semaine.
  const nombre = demandes.length;
  await page.route("**/api.binance.com/api/v3/klines*", route => {
    const json = Array.from({ length: 500 }, (_, i) => {
      const t = maintenant - 30_000 - (499 - i) * 300_000;
      return [t, "109", "112", "108", "110", "2", t + 299_999, "220", 2, "1", "110", "0"];
    });
    return route.fulfill({ json });
  });
  await page.getByRole("button", { name: "5m", exact: true }).first().click();
  await expect.poll(() => page.evaluate(async () => {
    const { marketStore } = await import("/src/store/market.ts");
    const { dataLoad } = marketStore.getState();
    return dataLoad.status === "ready" && dataLoad.loaded?.timeframe === "5m";
  })).toBe(true);
  await expect(page.locator('[data-recent-peint="oui"]')).toBeVisible();
  expect(await etat()).toEqual(complet);
  expect(demandes).toHaveLength(nombre);
});

test("les réglages pendant l’import de la carte ne dupliquent jamais sa couche de lecture", async ({ page }) => {
  const module = barriere();
  let demande = false;
  await page.route("**/src/chart/liquidationHeat.ts*", async route => {
    demande = true;
    await module.attente;
    await route.continue();
  });
  await page.goto("/");
  const couche = page.locator("[data-lecture-liquidations]");
  try {
    await basculer(page, true);
    await expect.poll(() => demande).toBe(true);
    await page.evaluate(async () => {
      const { liqMarksStore } = await import("/src/chart/liquidationMarkers.ts");
      liqMarksStore.getState().setDensite("detail");
      liqMarksStore.getState().setMode("dominance");
      liqMarksStore.getState().setBulles(false);
    });
  } finally {
    module.ouvrir();
  }
  await expect(couche).toHaveCount(1);
  await basculer(page, false);
  await expect(couche).toHaveCount(0);
});
