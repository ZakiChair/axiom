#!/usr/bin/env bun
/**
 * Import hors ligne d'un fichier positions_YYYY-MM-DD.parquet de Reservoir.
 * Conversion préalable dans DuckDB, sans modification des colonnes :
 * COPY (SELECT * FROM 'positions_2026-11-17.parquet') TO 'positions.ndjson' (FORMAT JSON, ARRAY false);
 * bun scripts/importer-positions-hl.ts 2026-11-17 positions.ndjson [chemin.db]
 * Après import des positions et liquidations, inscription facultative des
 * comptes des deux archives dans la rotation (sans activer la collecte) :
 * bun scripts/importer-positions-hl.ts --adresses [chemin.db]
 */
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { Database } from "bun:sqlite";
import { assurerArchivePositions, inscrireComptesReservoir } from "../apps/daemon/src/hlPositionsArchiveBase";
import { CHEMIN_DB } from "../apps/daemon/src/db";
import { importerPositionsReservoir } from "../apps/daemon/src/hlPositionsArchiveReservoir";

const [date, fichier, chemin = CHEMIN_DB] = Bun.argv.slice(2);
if (date === "--adresses") {
  // Option volontaire. Ne démarre aucune collecte et ne modifie pas le drapeau KV.
  const base = new Database(fichier ?? CHEMIN_DB, { readwrite: true, create: false });
  try {
    base.run("PRAGMA busy_timeout = 10000");
    assurerArchivePositions(base);
    console.log(`${inscrireComptesReservoir(base)} comptes inscrits ou actualisés pour la rotation`);
  } finally {
    base.close();
  }
  process.exit(0);
}
const jour = Date.parse(date + "T00:00:00Z");
if (!date || !fichier || !Number.isSafeInteger(jour) || new Date(jour).toISOString().slice(0, 10) !== date) {
  throw new Error("Usage : bun scripts/importer-positions-hl.ts YYYY-MM-DD positions.ndjson [chemin.db]");
}
const base = new Database(chemin, { create: true });
try {
  base.run("PRAGMA busy_timeout = 10000");
  base.run("PRAGMA journal_mode = WAL");
  const flux = createInterface({ input: createReadStream(fichier, { encoding: "utf8" }), crlfDelay: Infinity });
  const nb = await importerPositionsReservoir(base, jour, flux);
  console.log(`${date} UTC · ${nb} positions ajoutées · Hydromancer Reservoir (CC BY 4.0)`);
} finally {
  base.close();
}
