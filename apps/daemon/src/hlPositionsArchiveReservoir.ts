/**
 * Instantanés journaliers de positions Hyperliquid de Hydromancer Reservoir,
 * https://huggingface.co/datasets/Hydromancer/hyperliquid-reservoir (CC BY 4.0).
 * La date figure dans le nom du fichier. Minuit UTC code le JOUR, jamais
 * l'heure de la photographie. Cette importation n'alimente pas la file de scan.
 */
import type { Database } from "bun:sqlite";
import { COIN_ARCHIVE_HL } from "../../../shared/hlArchive";

export const ADRESSE_HL = /^0x[0-9a-f]{40}$/i;
export const MARCHE_HL = COIN_ARCHIVE_HL;

export function assurerReservoir(d: Database): void {
  d.run(`CREATE TABLE IF NOT EXISTS hl_positions_reservoir (
    coin TEXT NOT NULL, jour INTEGER NOT NULL, adresse TEXT NOT NULL, taille REAL NOT NULL,
    usd REAL NOT NULL, seuil REAL, entree REAL, levier REAL, type_levier TEXT, funding REAL,
    valeur REAL, mode_compte TEXT, PRIMARY KEY(coin,jour,adresse)
  ) WITHOUT ROWID`);
  // Catalogue compact. Lire 13 dates ne doit pas parcourir les millions de positions.
  d.run(`CREATE TABLE IF NOT EXISTS hl_jours_reservoir (
    coin TEXT NOT NULL, jour INTEGER NOT NULL, PRIMARY KEY(coin,jour)
  ) WITHOUT ROWID`);
}

/** Connexion dédiée du CLI, jamais appelée sur la connexion active du daemon. */
export async function importerPositionsReservoir(
  d: Database, jour: number, lignes: Iterable<string> | AsyncIterable<string>,
): Promise<number> {
  if (!Number.isSafeInteger(jour) || jour <= 0 || jour % 86_400_000 !== 0) throw new Error("Jour UTC invalide.");
  assurerReservoir(d);
  const inserer = d.query(`INSERT INTO hl_positions_reservoir
    (coin,jour,adresse,taille,usd,seuil,entree,levier,type_levier,funding,valeur,mode_compte)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(coin,jour,adresse) DO NOTHING`);
  const indexer = d.query("INSERT OR IGNORE INTO hl_jours_reservoir(coin,jour) VALUES (?,?)");
  const coins = new Set<string>();
  let n = 0, numero = 0;
  d.run("BEGIN IMMEDIATE");
  try {
    for await (const ligne of lignes) {
      numero++;
      if (!ligne.trim()) continue;
      try {
        const p = JSON.parse(ligne);
        if (!p || typeof p.user !== "string" || !ADRESSE_HL.test(p.user) ||
          typeof p.market !== "string" || !MARCHE_HL.test(p.market) ||
          !Number.isFinite(p.size) || p.size === 0 || !Number.isFinite(p.notional) || p.notional <= 0 ||
          ![p.entry_price, p.liquidation_price, p.leverage, p.funding_pnl, p.account_value].every(x => x == null || Number.isFinite(x)) ||
          ![p.leverage_type, p.account_mode].every(x => x == null || typeof x === "string")) throw new Error();
        n += inserer.run(p.market, jour, p.user.toLowerCase(), p.size, p.notional,
          p.liquidation_price > 0 ? p.liquidation_price : null, p.entry_price ?? null, p.leverage ?? null,
          p.leverage_type ?? null, p.funding_pnl ?? null, p.account_value ?? null, p.account_mode ?? null).changes;
        coins.add(p.market);
      } catch (cause) {
        throw new Error(`Échec de l’import à la ligne ${numero}.`, { cause });
      }
    }
    if (!coins.size) throw new Error("Fichier de positions vide.");
    for (const coin of coins) indexer.run(coin, jour);
    d.run("COMMIT");
    return n;
  } catch (e) {
    d.run("ROLLBACK");
    throw e;
  }
}
