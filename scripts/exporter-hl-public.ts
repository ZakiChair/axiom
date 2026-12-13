#!/usr/bin/env bun
/**
 * bun scripts/exporter-hl-public.ts [--db chemin] [--sortie répertoire]
 * Publication hors ligne des seuls totaux journaliers de liquidations d'Hydromancer
 * Reservoir (CC BY 4.0, https://huggingface.co/datasets/Hydromancer/hyperliquid-reservoir).
 * Aucune ligne individuelle, position ou adresse ne quitte la base.
 */
import { Database } from "bun:sqlite";
import { mkdir, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { CHEMIN_DB } from "../apps/daemon/src/db";
import { COIN_ARCHIVE_HL } from "../shared/hlArchive";

const JOUR = 86_400_000;

export async function exporterHlPublic(d: Database, sortie: string) {
  type Point = [number, number, number, number, number];
  const fichiers = new Map<string, Record<string, Point[]>>();
  const actifs = new Set<string>();
  let debut = Infinity, fin = 0;
  const lignes = d.query(`SELECT coin, (heure / ${JOUR}) * ${JOUR} AS jour,
      round(sum(CASE WHEN sens='long' THEN usd ELSE 0 END),2) AS longUsd,
      round(sum(CASE WHEN sens='short' THEN usd ELSE 0 END),2) AS shortUsd,
      sum(CASE WHEN sens='long' THEN nombre ELSE 0 END) AS nbLong,
      sum(CASE WHEN sens='short' THEN nombre ELSE 0 END) AS nbShort
    FROM hl_archive_heures WHERE source='reservoir'
    GROUP BY coin, jour ORDER BY coin, jour`).all() as {
      coin: string; jour: number; longUsd: number; shortUsd: number; nbLong: number; nbShort: number;
    }[];
  if (!lignes.length) throw new Error("Aucun agrégat Reservoir.");
  for (const { coin, jour, longUsd, shortUsd, nbLong, nbShort } of lignes) {
    if (!COIN_ARCHIVE_HL.test(coin) || !/^[a-z0-9]/i.test(coin)
      || !Number.isSafeInteger(jour) || jour <= 0 || jour % JOUR
      || ![longUsd, shortUsd, nbLong, nbShort].every(n => Number.isFinite(n) && n >= 0)) {
      throw new Error("Agrégat Reservoir invalide.");
    }
    const initiale = coin[0]!.toLowerCase();
    const fichier = fichiers.get(initiale) ?? Object.create(null);
    (fichier[coin] ??= []).push([jour, longUsd, shortUsd, nbLong, nbShort]);
    fichiers.set(initiale, fichier);
    actifs.add(coin);
    debut = Math.min(debut, jour);
    fin = Math.max(fin, jour + JOUR - 1);
  }
  await mkdir(sortie, { recursive: true });
  for (const [initiale, contenu] of fichiers) {
    await writeFile(resolve(sortie, initiale + ".json"), JSON.stringify(contenu));
  }
  await writeFile(resolve(sortie, "index.json"), JSON.stringify({ actifs: [...actifs], debut, fin }));
  return { debut, fin, marches: actifs.size, joursParMarche: lignes.length, fichiers: fichiers.size + 1 };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    db: { type: "string", default: CHEMIN_DB },
    sortie: { type: "string", default: resolve(import.meta.dir, "../apps/web/public/hl-reservoir") },
  } });
  const d = new Database(values.db!, { readonly: true });
  try { console.log(JSON.stringify(await exporterHlPublic(d, values.sortie!))); }
  finally { d.close(); }
}
