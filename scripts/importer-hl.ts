#!/usr/bin/env bun
/**
 * Import local, idempotent, en flux. Une ligne JSON par bloc (node_fills_by_block)
 * ou, sur option explicite, une ligne par liquidation déjà identifiée.
 *   lz4 -dc fichier.lz4 | bun scripts/importer-hl.ts [--db chemin]
 *   bun scripts/importer-hl.ts --reservoir [--db chemin] < liquidations.ndjson
 *   bun scripts/importer-hl.ts --normalise [--db chemin] < liquidations.ndjson
 * Champs normalisés : coin, temps (ms), tid, sens (long/short liquidé), prix, quantite,
 * adresse (liquidé), mark et methode (market/backstop). Les trois derniers sont facultatifs.
 */
import { Database } from "bun:sqlite";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { CHEMIN_DB } from "../apps/daemon/src/db";
import {
  archiverLiquidationsHl, assurerArchiveLiquidations, liquidationConfirmeeHl, normaliserLiquidationHl,
} from "../apps/daemon/src/hlArchiveIngestion";
import type { LiquidationArchiveHl } from "../shared/hlArchive";

export async function importerHl(d: Database, lignes: AsyncIterable<string>, source: "noeud" | "import" | "reservoir") {
  assurerArchiveLiquidations(d);
  const lot: LiquidationArchiveHl[] = [];
  let lues = 0, retenues = 0, ajoutees = 0, invalides = 0;
  const vider = () => {
    ajoutees += archiverLiquidationsHl(d, lot);
    lot.length = 0;
  };
  const ajouter = (ligne: LiquidationArchiveHl | null) => {
    if (!ligne) { invalides++; return; }
    retenues++;
    lot.push(ligne);
    if (lot.length >= 5000) vider();
  };
  for await (const ligne of lignes) {
    if (!ligne.trim()) continue;
    lues++;
    let brut;
    try {
      brut = JSON.parse(ligne);
    } catch {
      throw new Error(`JSON illisible à la ligne ${lues}. Les lots précédents restent acquis, le fichier peut être rejoué.`);
    }
    if (source === "noeud") {
      if (!Array.isArray(brut?.events)) throw new Error(`Ligne ${lues} sans liste events de node_fills_by_block.`);
      for (const paire of brut.events) {
        if (!Array.isArray(paire) || paire.length < 2 || !paire[1]) { invalides++; continue; }
        if (paire[1].liquidation != null) ajouter(liquidationConfirmeeHl(paire[0], paire[1], source));
      }
    } else {
      ajouter(normaliserLiquidationHl(brut, source));
    }
    if (lues % 500_000 === 0) console.error(`[HL] ${lues} lignes lues, ${ajoutees} liquidations ajoutées, ${invalides} invalides`);
  }
  vider();
  return { lues, retenues, ajoutees, doublons: retenues - ajoutees, invalides };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    db: { type: "string", default: CHEMIN_DB }, reservoir: { type: "boolean" }, normalise: { type: "boolean" },
  } });
  if (values.reservoir && values.normalise) throw new Error("Indiquer une seule source.");
  const d = new Database(values.db!, { create: true });
  try {
    d.run("PRAGMA busy_timeout = 15000");
    d.run("PRAGMA journal_mode = WAL");
    d.run("PRAGMA cache_size = -262144");
    const rapport = await importerHl(d, createInterface({ input: process.stdin, crlfDelay: Infinity }),
      values.reservoir ? "reservoir" : values.normalise ? "import" : "noeud");
    console.log(JSON.stringify(rapport));
    if (rapport.invalides) process.exitCode = 1;
  } finally {
    d.close();
  }
}
