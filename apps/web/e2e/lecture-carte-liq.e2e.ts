import { expect, test, type Page } from "@playwright/test";
import { bouchonnerReseau } from "./helpers/reseau-bouchonne";
import { preparerPrereglages } from "./helpers/prereglages-indicateurs";

type Ligne = { texte: string; x: number; largeur: number; fin: number };
type EtatLecture = { lignesLiq?: Ligne[] };

async function preparer(page: Page) {
  await bouchonnerReseau(page);
  await preparerPrereglages(page);
  await page.addInitScript(() => {
    // Lire les textes de la dernière image du canevas visible au-dessus du prix.
    const proto = CanvasRenderingContext2D.prototype;
    const ecrire = proto.fillText, effacer = proto.clearRect;
    const etat = window as unknown as EtatLecture;
    proto.clearRect = function (...args) {
      if ("lectureLiquidations" in this.canvas.dataset) etat.lignesLiq = [];
      return effacer.apply(this, args);
    };
    proto.fillText = function (...args) {
      if ("lectureLiquidations" in this.canvas.dataset) {
        const [texte, px, , max] = args;
        const largeur = Math.min(this.measureText(texte).width, max ?? Infinity);
        const x = px - (this.textAlign === "center" ? largeur / 2 : this.textAlign === "right" ? largeur : 0);
        (etat.lignesLiq ??= []).push({ texte, x, largeur, fin: this.canvas.clientWidth });
      }
      return ecrire.apply(this, args);
    };
  });
  await page.goto("/");
  await expect.poll(() => page.evaluate(async () => {
    const { getActiveChart } = await import("/src/chart/drawing.ts");
    return getActiveChart()?.getDataList().length ?? 0;
  })).toBeGreaterThan(50);
  const point = await page.evaluate(async () => {
    const { getActiveChart } = await import("/src/chart/drawing.ts");
    const { liqMarksStore, liqEventsStore } = await import("/src/chart/liquidationMarkers.ts");
    const graphique = getActiveChart()!;
    const graphiquePrix = graphique.getDom("candle_pane", "main")!.getBoundingClientRect();
    const bougies = graphique.getDataList();
    const cellule = { time: bougies.at(-13)!.timestamp, price: 111.25, qty: 1, venue: "bybit" };
    liqMarksStore.getState().setActif(true);
    liqEventsStore.setState(s => ({
      rev: s.rev + 1, enAttente: false,
      events: [
        { ...cellule, time: bougies.at(-18)!.timestamp, side: "short", usd: 500_000 },
        { ...cellule, side: "long", usd: 750_000 },
        { ...cellule, side: "short", usd: 250_000 },
      ],
    }));
    const p = graphique.convertToPixel({ timestamp: cellule.time, value: cellule.price }, { paneId: "candle_pane" });
    return { x: graphiquePrix.left + p.x, y: graphiquePrix.top + p.y, fin: graphiquePrix.right };
  });
  await expect(page.locator("[data-lecture-liquidations]")).toBeVisible();
  return point;
}

function lignes(page: Page) {
  return page.evaluate(() => (window as unknown as EtatLecture).lignesLiq ?? []);
}

test("le bord de la bulle et le profil exposent chacun leur propre montant", async ({ page }) => {
  const point = await preparer(page);
  const texte = async () => (await lignes(page)).map(l => l.texte).join("\n");
  await expect.poll(texte).toContain("Liquidations observées · période affichée");
  // Le bord de la bulle est au-delà de la colonne d'origine (pas de 8 px).
  await page.mouse.move(point.x + 10, point.y);
  await expect.poll(texte).toContain("2 relevés");
  expect(await texte()).toContain("Prix de faillite inclus");
  expect(await texte()).toContain("Longs · ventes");
  expect(await texte()).toContain("Shorts · rachats");
  expect(await texte()).toContain("75 %");
  await page.mouse.move(point.fin - 12, point.y);
  await expect.poll(texte).toContain("Cumul par prix");
  expect(await texte()).toContain("50 %");
  expect(await texte()).not.toContain("2 relevés");
  await page.evaluate(async () => (await import("/src/chart/liquidationMarkers.ts")).liqMarksStore.getState().setActif(false));
  await expect(page.locator("[data-lecture-liquidations]")).toHaveCount(0);
});

test("à 320 px, la légende indique les deux côtés et tient dans la fenêtre", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await preparer(page);
  const valeurs = async () => (await lignes(page)).map(l => l.texte);
  await expect.poll(valeurs).toContain("Longs $750.00K");
  expect(await valeurs()).toContain("Shorts $750.00K");
  expect((await lignes(page)).every(l => l.x >= 0 && l.x + l.largeur <= l.fin)).toBe(true);
});

test("le bilan distingue l’amorce en cours, l’historique partiel et la fin du chargement", async ({ page }) => {
  await preparer(page);
  const texte = async () => (await lignes(page)).map(l => l.texte).join("\n");
  const changer = (chargement: boolean, historiqueIncomplet: boolean, vide = false) =>
    page.evaluate(async (etat) => {
      const { liqEventsStore } = await import("/src/chart/liquidationMarkers.ts");
      liqEventsStore.setState(s => ({
        chargement: etat.chargement,
        historiqueIncomplet: etat.historiqueIncomplet,
        ...(etat.vide ? { events: [], rev: s.rev + 1, enAttente: true } : {}),
      }));
    }, { chargement, historiqueIncomplet, vide });
  await expect.poll(texte).toContain("Liquidations observées · période affichée");
  await changer(true, false);
  await expect.poll(texte).toContain("historique en cours");
  expect(await texte()).toContain("Longs $750.00K");
  await changer(false, true);
  await expect.poll(texte).toContain("Historique partiel");
  expect(await texte()).toContain("Shorts $750.00K");
  await changer(false, false);
  await expect.poll(texte).toContain("Liquidations observées · période affichée");
  await changer(false, true, true);
  await expect.poll(texte).toContain("Historique partiel");
  expect(await texte()).not.toContain("en attente du flux");
  expect(await texte()).not.toContain("Longs $");
});
