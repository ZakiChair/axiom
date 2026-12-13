/** Rotation durable des états Hyperliquid. Le scanner de la heatmap est
 * prioritaire. Quand il tourne, ses réponses alimentent la même archive,
 * avant le filtre de notionnel et de prix de liquidation de LIQHL. */
import type { Database } from "bun:sqlite";
import { etatCompte, INTERVALLE_LOT_MS, TTL_POOL_MS } from "../../../shared/hyperliquidScan";
import { getDb } from "./db";
import { assurerTableKv, chargerPool, scanHlEnCours } from "./hyperliquid";
import {
  archiverEtatHl, assurerArchivePositions, lireDrapeauHistorique, prochainesLecturesHl, suspendreRotationHl,
} from "./hlPositionsArchiveBase";

export * from "./hlPositionsArchiveBase";

function horodatage(d: Database, cle: string): number {
  const r = d.query("SELECT ts FROM hl_rotation WHERE cle=?").get(cle) as { ts: number } | null;
  return r?.ts ?? 0;
}

/** Un seul lot par tour. Retour en millisecondes avant l'essai suivant. */
export async function tourPositionsHl(
  d: Database, fetchImpl: typeof fetch, maintenant: () => number = Date.now, arret?: AbortSignal,
): Promise<number> {
  const actif = () => !arret?.aborted && lireDrapeauHistorique(d);
  if (!actif()) return 10_000;
  if (scanHlEnCours()) return INTERVALLE_LOT_MS;
  const t = maintenant();
  const attente = horodatage(d, "pause") - t;
  if (attente > 0) return Math.min(attente, 60_000);
  // Un échec du classement n'empêche pas de continuer avec les comptes
  // persistés. Sans ce délai une erreur de téléchargement relancerait 40 Mo par lot.
  if (t - horodatage(d, "classement") >= TTL_POOL_MS && t - horodatage(d, "tentative") >= 300_000) {
    d.query("INSERT OR REPLACE INTO hl_rotation VALUES('tentative',?)").run(t);
    await chargerPool(d, fetchImpl, t, true);
    if (!actif() || scanHlEnCours()) return INTERVALLE_LOT_MS;
  }
  const debut = maintenant();
  const numeroLot = horodatage(d, "lot");
  const lot = prochainesLecturesHl(d, debut, numeroLot);
  if (lot.length === 0) return 10_000;
  d.query("INSERT OR REPLACE INTO hl_rotation VALUES('lot',?)").run((numeroLot + 1) % 8);
  const lectures = await Promise.all(lot.map(adresse => etatCompte(adresse, fetchImpl, {}, {
    surEtat: (addr, etat) => { if (actif()) archiverEtatHl(d, addr, etat, maintenant()); },
    surQuota: attente => suspendreRotationHl(d, attente, maintenant()),
  })));
  const fin = maintenant();
  if (!actif()) return 10_000;
  let echecs = 0;
  lectures.forEach((r, i) => {
    if (r.positions !== null) return;
    echecs++;
    d.query("UPDATE hl_comptes SET echec=1,prochain=? WHERE adresse=?").run(fin + 60_000, lot[i]!);
  });
  if (lectures.some(r => r.limite)) return 60_000;
  if (echecs === lot.length) return 15_000;
  return Math.max(1, INTERVALLE_LOT_MS - (fin - debut));
}

/** La clé KV hl/historique doit contenir {actif:true}. Aucun téléchargement
 * ni appel de compte lors d'un démarrage sans consentement. */
export function demarrerArchivePositions(d: Database = getDb()): () => void {
  assurerTableKv(d);
  assurerArchivePositions(d);
  const arret = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tour = async () => {
    let attente = 60_000;
    try {
      attente = await tourPositionsHl(d, fetch, Date.now, arret.signal);
    } catch {
      console.warn("[axiomd] archivage des positions HL indisponible, nouvel essai dans une minute.");
    }
    if (!arret.signal.aborted) timer = setTimeout(tour, attente);
  };
  void tour();
  return () => {
    arret.abort();
    clearTimeout(timer);
  };
}
