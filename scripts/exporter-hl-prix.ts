#!/usr/bin/env bun
/**
 * Profils publics de liquidations, Hydromancer Reservoir (https://hydromancer.xyz,
 * CC BY 4.0). Seulement les agrégats par prix et sens, sans compte ni transaction.
 * bun scripts/exporter-hl-prix.ts [--db chemin] [--sortie répertoire]
 */
import { Database } from "bun:sqlite";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { CHEMIN_DB } from "../apps/daemon/src/db";
import { lireProfilPrixHl } from "../apps/daemon/src/hlPrix";
import { COIN_ARCHIVE_HL } from "../shared/hlArchive";
import { initialePrixHl, type ProfilPrixHl } from "../shared/hlPrix";

const JOUR = 86_400_000;

export async function exporterHlPrix(d: Database, sortie: string) {
  const marches = d.query(`SELECT coin, min(heure) AS debut, max(heure) AS fin, sum(nombre) AS nombre
    FROM hl_archive_heures WHERE source='reservoir' GROUP BY coin ORDER BY coin`).all() as {
      coin: string; debut: number; fin: number; nombre: number;
    }[];
  if (!marches.length) throw new Error("Aucun agrégat Reservoir.");
  const depuis = Math.floor(Math.min(...marches.map(m => m.debut)) / JOUR) * JOUR;
  const jusqua = Math.floor(Math.max(...marches.map(m => m.fin)) / JOUR) * JOUR + JOUR - 1;
  const fichiers = new Map<string, Record<string, ProfilPrixHl>>();
  let total = 0;
  for (const { coin, nombre } of marches) {
    const initiale = initialePrixHl(coin);
    if (!COIN_ARCHIVE_HL.test(coin) || !initiale) throw new Error("Marché invalide.");
    const profil = await lireProfilPrixHl(d, { coin, depuis, jusqua, reservoir: true });
    if (profil.total !== nombre) throw new Error("Comptage incomplet pour " + coin);
    total += profil.total;
    const fichier = fichiers.get(initiale) ?? Object.create(null);
    fichier[coin] = profil;
    fichiers.set(initiale, fichier);
  }
  await mkdir(sortie, { recursive: true });
  for (const [initiale, contenu] of fichiers) {
    await writeFile(resolve(sortie, initiale + ".json"), JSON.stringify(contenu));
  }
  return { depuis, jusqua, marches: marches.length, total, fichiers: fichiers.size };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    db: { type: "string", default: CHEMIN_DB },
    sortie: { type: "string", default: resolve(import.meta.dir, "../apps/web/public/hl-prix") },
  } });
  const d = new Database(values.db!, { readonly: true });
  try { console.log(JSON.stringify(await exporterHlPrix(d, values.sortie!))); }
  finally { d.close(); }
}
