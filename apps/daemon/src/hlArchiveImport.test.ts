import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exporterHlPublic } from "../../../scripts/exporter-hl-public";
import { importerHl } from "../../../scripts/importer-hl";

const adresse = "0x" + "bc".repeat(20);
const maker = "0x" + "ed".repeat(20);
const jour = Date.UTC(2025, 9, 2);
const ligne = { coin: "xyz:NVDA", temps: jour + 52, tid: 1, sens: "long", prix: 100.001, quantite: 2, adresse };
async function* ndjson(...lignes: unknown[]) {
  for (const l of lignes) yield JSON.stringify(l);
}

describe("Import NDJSON et export public des liquidations HL", () => {
  test("node_fills_by_block ignore les clôtures ordinaires et ne compte qu'une fois les deux côtés", async () => {
    const d = new Database(":memory:");
    const fill = { coin: "BTC", time: jour + 100, tid: 3, side: "A", px: "80", sz: "10",
      liquidation: { liquidatedUser: adresse, method: "backstop", markPx: "81" } };
    const bloc = { block_number: 25, events: [
      [adresse, fill], [maker, { ...fill, side: "B" }], [maker, { ...fill, tid: 4, liquidation: null, dir: "Close Long" }],
    ] };
    expect(await importerHl(d, ndjson(bloc), "noeud")).toEqual({ lues: 1, ajoutees: 1, doublons: 1, retenues: 2, invalides: 0 });
    expect((await importerHl(d, ndjson(bloc), "noeud")).ajoutees).toBe(0);
    expect(d.query("SELECT sens,adresse,methode,mark,usd FROM hl_archive_liquidations").all())
      .toEqual([{ sens: "long", adresse, methode: "backstop", mark: 81, usd: 800 }]);
    await expect(importerHl(d, ndjson(ligne), "noeud")).rejects.toThrow("sans liste events");
    d.close();
  });

  test("les fichiers publics contiennent seulement les agrégats Reservoir par jour et actif", async () => {
    const d = new Database(":memory:");
    const sortie = await mkdtemp(join(tmpdir(), "axiom-hl-"));
    try {
      await importerHl(d, ndjson({ ...ligne, tid: 4 }, { ...ligne, coin: "BTC" }), "import");
      const rapport = await importerHl(d, ndjson(ligne, { ...ligne, tid: 2, sens: "short", prix: 55 },
        { ...ligne, tid: 3, temps: jour + 86_400_000, prix: 1 }, { ...ligne, tid: -1 }), "reservoir");
      expect(rapport).toMatchObject({ ajoutees: 3, invalides: 1 });
      await exporterHlPublic(d, sortie);
      expect((await readdir(sortie)).sort()).toEqual(["index.json", "x.json"]);
      expect(await Bun.file(join(sortie, "index.json")).json()).toEqual({
        actifs: ["xyz:NVDA"], debut: jour, fin: jour + 2 * 86_400_000 - 1,
      });
      expect(await Bun.file(join(sortie, "x.json")).json()).toEqual({
        "xyz:NVDA": [[jour, 200, 110, 1, 1], [jour + 86_400_000, 2, 0, 1, 0]],
      });
    } finally {
      d.close();
      await rm(sortie, { recursive: true });
    }
  });
});
