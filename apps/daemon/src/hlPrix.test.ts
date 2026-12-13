import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exporterHlPrix } from "../../../scripts/exporter-hl-prix";
import type { LiquidationArchiveHl } from "../../../shared/hlArchive";
import { initialePrixHl } from "../../../shared/hlPrix";
import { archiverLiquidationsHl, assurerArchiveLiquidations } from "./hlArchiveIngestion";
import { enregistrerHlPrix, lireProfilPrixHl } from "./hlPrix";
import { Routeur } from "./router";

const adresse = "0x" + "ab".repeat(20);
const autre = "0x" + "cd".repeat(20);
const jour = 86_400_000;
const filtre = { coin: "xyz:NVDA", depuis: jour, jusqua: jour + 10_000 };
const evt = (tid: number, options: Partial<LiquidationArchiveHl> = {}): LiquidationArchiveHl => ({
  coin: filtre.coin, temps: jour + tid, tid, prix: 123, quantite: 2, usd: 246, sens: "long",
  adresse, methode: "market", mark: 134, source: "reservoir", ...options,
});

describe("Profil par prix de liquidation", () => {
  test("la répartition des marchés HIP-3 privilégie le ticker et ne produit aucune traversée de chemin", () => {
    expect(initialePrixHl("BTC")).toBe("b");
    expect(initialePrixHl("xyz:NVDA")).toBe("n");
    expect(initialePrixHl("xyz:.ABC")).toBe("x");
    expect(initialePrixHl("abc:_USD")).toBe("a");
    expect(initialePrixHl("xyz:0G")).toBe("0");
    expect(initialePrixHl("_prix")).toBe("p");
    expect(initialePrixHl("..")).toBe("");
  });
  test("prix exécuté exact, sens liquidé, doublons et dates inclusives sans limite de page", async () => {
    const d = new Database(":memory:");
    assurerArchiveLiquidations(d);
    try {
      const longs = Array.from({ length: 250 }, (_, i) => evt(i));
      archiverLiquidationsHl(d, [...longs, ...longs, evt(10_000, { sens: "short" }), evt(10_001), evt(7, { coin: "BTC" })]);
      const p = await lireProfilPrixHl(d, filtre);
      expect(p.total).toBe(251);
      expect(p.niveaux).toEqual([
        { prix: 123, prixMin: 123, prixMax: 123, sens: "long", usd: 61500, nombre: 250, tranche: 0 },
        { prix: 123, prixMin: 123, prixMax: 123, sens: "short", usd: 246, nombre: 1, tranche: 0 },
      ]);
      expect(JSON.stringify(p)).not.toContain(adresse);
    } finally { d.close(); }
  });

  test("tranches communes aux deux sens, extrêmes, moyennes pondérées, sommes et annulation", async () => {
    const d = new Database(":memory:");
    assurerArchiveLiquidations(d);
    try {
      const tous = Array.from({ length: 10_000 }, (_, i) => {
        const prix = Math.floor(i / 2) + 1;
        return evt(i, { prix, usd: prix * 2, sens: i % 2 ? "long" : "short" });
      });
      archiverLiquidationsHl(d, tous);
      const { niveaux, total } = await lireProfilPrixHl(d, filtre);
      expect(total).toBe(10_000);
      expect(niveaux.length).toBeLessThanOrEqual(320);
      const longs = niveaux.filter(e => e.sens === "long");
      const shorts = niveaux.filter(e => e.sens === "short");
      expect(longs.map(l => ({ ...l, sens: "short" }))).toEqual(shorts);
      expect(longs[0]?.prixMin).toBe(1);
      expect(longs.at(-1)?.prixMax).toBe(5000);
      expect(longs.reduce((s, e) => s + e.usd, 0)).toBe(5000 * 5001);
      expect(longs.reduce((s, e) => s + e.nombre, 0)).toBe(5000);
      for (const n of longs) {
        const prix = tous.filter(l => l.sens === "long" && l.prix >= n.prixMin && l.prix <= n.prixMax);
        expect(n.prix).toBeCloseTo(prix.reduce((s, v) => s + v.prix * v.usd, 0) / n.usd, 8);
      }
      const stop = new AbortController();
      setImmediate(() => stop.abort());
      await expect(lireProfilPrixHl(d, filtre, stop.signal)).rejects.toThrow();
      expect(d.inTransaction).toBe(false);
    } finally { d.close(); }
  });

  test("route locale en lecture seule avec filtres et export public uniquement Reservoir", async () => {
    const dossier = await mkdtemp(join(tmpdir(), "axiom-haut-prix-"));
    const chemin = join(dossier, "test.db");
    const d = new Database(chemin, { create: true });
    const routeur = new Routeur();
    enregistrerHlPrix(routeur, chemin);
    async function get(suffixe = "", method = "GET") {
      const url = new URL("http://localhost/hlprix/xyz%3ANVDA" + suffixe);
      return (await routeur.gerer(new Request(url, { method }), url))!;
    }
    try {
      expect((await (await get()).json()).total).toBe(0);
      assurerArchiveLiquidations(d);
      archiverLiquidationsHl(d, [evt(4), evt(5, { adresse: autre }), evt(6, { sens: "short" }),
        evt(7, { source: "flux" }), evt(8, { source: "import" }), evt(9, { coin: "ETH", temps: jour * 3 })]);
      const r = await get("?sens=long&depuis=" + (jour + 4) + "&jusqua=" + (jour + 7) + "&adresse=" + adresse);
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect((await r.json()).total).toBe(2);
      for (const invalide of ["?depuis=1.2", "?jusqua=2&depuis=3", "?adresse=zzz", "?sens=long&sens=short",
        "?sens=achat", "?source=flux", "?adresse=", "/BTC", "%ff", "?depuis=-1", "?jusqua="]) {
        expect((await get(invalide)).status).toBe(400);
      }
      expect((await get("", "POST")).status).toBe(405);
      const sortie = join(dossier, "sortie");
      await exporterHlPrix(d, sortie);
      expect((await readdir(sortie)).sort()).toEqual(["e.json", "n.json"]);
      const texte = await readFile(join(sortie, "n.json"), "utf8");
      expect(texte).not.toContain("0x");
      const publicHl = JSON.parse(texte)[filtre.coin];
      expect(publicHl.total).toBe(3);
      expect(publicHl.depuis).toBe(jour);
      expect(publicHl.jusqua).toBe(jour * 4 - 1);
    } finally {
      d.close();
      await rm(dossier, { recursive: true, force: true });
    }
  });
});
