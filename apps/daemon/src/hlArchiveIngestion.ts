/** Historique durable des seules liquidations exécutées Hyperliquid, indépendant
 * de la fenêtre glissante multi-places. Le couple victime/contrepartie partage
 * (block_time, coin, tid) selon la documentation WsTrade de Hyperliquid.
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 */
import type { Database } from "bun:sqlite";
import { COIN_ARCHIVE_HL, type LiquidationArchiveHl, type SourceArchiveHl } from "../../../shared/hlArchive";

export const HEURE_HL = 3_600_000;
export const ADRESSE_HL = /^0x[a-fA-F0-9]{40}$/;

export function assurerArchiveLiquidations(d: Database): void {
  d.run(`CREATE TABLE IF NOT EXISTS hl_archive_liquidations(
    coin TEXT NOT NULL, temps INTEGER NOT NULL, tid INTEGER NOT NULL,
    sens TEXT NOT NULL, adresse TEXT, prix REAL NOT NULL, quantite REAL NOT NULL,
    usd REAL NOT NULL, mark REAL, methode TEXT, source TEXT NOT NULL,
    PRIMARY KEY(coin,temps,tid)
  ) WITHOUT ROWID`);
  d.run("CREATE INDEX IF NOT EXISTS hl_archive_adresse ON hl_archive_liquidations(coin,adresse,temps)");
  // Évite de reparcourir des millions d'exécutions à chaque déplacement du graphe.
  d.run(`CREATE TABLE IF NOT EXISTS hl_archive_heures(
    coin TEXT NOT NULL, heure INTEGER NOT NULL, sens TEXT NOT NULL, source TEXT NOT NULL,
    nombre INTEGER NOT NULL, usd REAL NOT NULL,
    PRIMARY KEY (coin,heure,sens,source)
  ) WITHOUT ROWID`);
}

function objet(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function nombre(v: unknown): number {
  return typeof v === "number" ? v : typeof v === "string" && /^\d+(\.\d+)?$/.test(v) ? Number(v) : NaN;
}

/** Seulement pour une ligne déjà identifiée comme liquidation par la source sélectionnée. */
export function normaliserLiquidationHl(brut: unknown, source: SourceArchiveHl): LiquidationArchiveHl | null {
  if (!objet(brut)) return null;
  const { coin, sens } = brut;
  const adresse = brut.adresse ?? null;
  const temps = nombre(brut.temps);
  const tid = nombre(brut.tid);
  const prix = nombre(brut.prix);
  const quantite = nombre(brut.quantite);
  const usd = prix * quantite;
  const mark = brut.mark == null ? null : nombre(brut.mark);
  const methode = brut.methode ?? null;
  if (typeof coin !== "string" || !COIN_ARCHIVE_HL.test(coin)
    || (adresse !== null && (typeof adresse !== "string" || !ADRESSE_HL.test(adresse)))
    || (sens !== "long" && sens !== "short") || (methode !== null && methode !== "market" && methode !== "backstop")
    || !Number.isSafeInteger(temps) || temps <= 0 || temps > 8.64e15
    || !Number.isSafeInteger(tid) || tid < 0 || !(prix > 0 && quantite > 0 && usd > 0 && Number.isFinite(usd))
    || (mark !== null && !(mark > 0 && Number.isFinite(mark)))) return null;
  return { coin, temps, tid, sens, adresse: adresse?.toLowerCase() ?? null, prix, quantite, usd, mark, methode, source };
}

/** Ne pas inférer une liquidation depuis le PnL, dir, le niveau de prix ou la disparition d'une position. */
export function liquidationConfirmeeHl(
  compte: unknown, fill: unknown, source: "flux" | "noeud",
): LiquidationArchiveHl | null {
  if (!objet(fill) || !objet(fill.liquidation) || (fill.side !== "A" && fill.side !== "B")
    || typeof compte !== "string" || !ADRESSE_HL.test(compte)) return null;
  const adresse = fill.liquidation.liquidatedUser;
  if (typeof adresse !== "string" || !ADRESSE_HL.test(adresse)) return null;
  const victime = adresse.toLowerCase() === compte.toLowerCase();
  // Un achat de la contrepartie liquide un long. Un achat de la victime ferme son short.
  const sens = (fill.side === "A") === victime ? "long" : "short";
  return normaliserLiquidationHl({
    coin: fill.coin, temps: fill.time, tid: fill.tid, sens, adresse, prix: fill.px, quantite: fill.sz,
    mark: fill.liquidation.markPx, methode: fill.liquidation.method,
  }, source);
}

/** Appeler après assurerArchiveLiquidations. Un lot et ses agrégats sont atomiques. */
export function archiverLiquidationsHl(d: Database, lignes: readonly LiquidationArchiveHl[]): number {
  if (!lignes.length) return 0;
  const inserer = d.query(`INSERT INTO hl_archive_liquidations
    (coin,temps,tid,sens,adresse,prix,quantite,usd,mark,methode,source)
    VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(coin,temps,tid) DO NOTHING`);
  const agreger = d.query(`INSERT INTO hl_archive_heures (coin,heure,sens,source,nombre,usd)
    VALUES (?,?,?,?,?,?) ON CONFLICT(coin,heure,sens,source)
    DO UPDATE SET nombre=nombre+excluded.nombre, usd=usd+excluded.usd`);
  return d.transaction(() => {
    let n = 0;
    const heures = new Map<string, { coin: string; heure: number; sens: string; source: string; nombre: number; usd: number }>();
    for (const { coin, temps, tid, sens, adresse, prix, quantite, usd, mark, methode, source } of lignes) {
      if (!inserer.run(coin, temps, tid, sens, adresse, prix, quantite, usd, mark, methode, source).changes) continue;
      n++;
      const heure = Math.floor(temps / HEURE_HL) * HEURE_HL;
      const cle = `${coin}|${heure}|${sens}|${source}`;
      const seau = heures.get(cle) ?? { coin, heure, sens, source, nombre: 0, usd: 0 };
      seau.nombre++;
      seau.usd += usd;
      heures.set(cle, seau);
    }
    for (const h of heures.values()) agreger.run(h.coin, h.heure, h.sens, h.source, h.nombre, h.usd);
    return n;
  })();
}
