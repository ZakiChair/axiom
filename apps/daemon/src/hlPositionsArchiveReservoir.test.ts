import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { importerPositionsReservoir } from "./hlPositionsArchiveReservoir";

const ligne = {
  user: "0x" + "aB".repeat(20), market: "xyz:NVDA", size: -2.5, notional: 300, entry_price: 110,
  liquidation_price: 0, leverage: 3, leverage_type: "cross", funding_pnl: -1, account_value: 100, account_mode: "unified"
};
const jour = Date.UTC(2026, 10, 17);

test("Reservoir · import d’un jour idempotent et sans heure inventée, plusieurs DEX, conservation des petites positions", async () => {
  const d = new Database(":memory:");
  const flux = [ligne, { ...ligne, market: "kPEPE", size: 10, notional: 0.5, liquidation_price: 0.01 }].map(l => JSON.stringify(l));
  expect(await importerPositionsReservoir(d, jour, flux)).toBe(2);
  expect(await importerPositionsReservoir(d, jour, flux)).toBe(0);
  expect(d.query("SELECT * FROM hl_positions_reservoir ORDER BY coin").all()).toEqual([
    {
      coin: "kPEPE", jour, adresse: ligne.user.toLowerCase(), taille: 10, usd: 0.5, seuil: 0.01, entree: 110,
      levier: 3, type_levier: "cross", funding: -1, valeur: 100, mode_compte: "unified"
    },
    {
      coin: "xyz:NVDA", jour, adresse: ligne.user.toLowerCase(), taille: -2.5, usd: 300, seuil: null, entree: 110,
      levier: 3, type_levier: "cross", funding: -1, valeur: 100, mode_compte: "unified"
    },
  ]);
  expect(d.query("SELECT COUNT(*) AS n FROM hl_jours_reservoir").get()).toEqual({ n: 2 });
  d.close();
});

test("Reservoir · une ligne corrompue annule le jour entier", async () => {
  const d = new Database(":memory:");
  await expect(importerPositionsReservoir(d, jour, [JSON.stringify(ligne), '{"market":"BTC"}'])).rejects.toThrow("ligne 2");
  expect(d.query("SELECT COUNT(*) AS n FROM hl_positions_reservoir").get()).toEqual({ n: 0 });
  expect(d.query("SELECT COUNT(*) AS n FROM hl_jours_reservoir").get()).toEqual({ n: 0 });
  await expect(importerPositionsReservoir(d, jour + 500, [])).rejects.toThrow("UTC");
  await expect(importerPositionsReservoir(d, jour, [])).rejects.toThrow("vide");
  d.close();
});
