import { chargerFermeturesHl, chargerMarchesHl, symboleLocalHl } from "./futuresHl";

/** Fenêtre glissante en millisecondes. La borne haute est exclue sauf pour
 * la toute dernière minute, qui comprend l’instant du relevé. */
export type TrancheCloturesHl = {
  debut: number;
  fin: number;
  longUsd: number;
  shortUsd: number;
  nbLong: number;
  nbShort: number;
};

export type ReleveCloturesHl = TrancheCloturesHl & {
  coin: string;
  tranches: TrancheCloturesHl[];
  comptesLus: number;
  comptesDemandes: number;
  tronque: boolean;
  limite: boolean;
};

const MINUTE = 60_000;

/** Les montants correspondent à la seule exécution qui ferme le solde de
 * la position. Une inversion ne contribue que pour la quantité fermée.
 * Cet agrégat ne conserve ni les adresses ni les identifiants d’exécution. */
export async function lireCloturesHl(base: string, signal: AbortSignal): Promise<ReleveCloturesHl> {
  const marches = await chargerMarchesHl(signal);
  const code = base.toUpperCase();
  // Les contrats ×1 000 du collecteur (1000PEPE, etc.) ont un nom natif
  // distinct. Leur prix et leur taille sont déjà exprimés par contrat.
  const coin = marches.find(m => m.coin.toUpperCase() === code)?.coin
    ?? marches.find(m => symboleLocalHl(m.coin) === code + "USDT")?.coin;
  if (!coin) throw new Error("Hyperliquid · aucun perpétuel disponible pour cet actif.");

  const r = await chargerFermeturesHl(coin, signal);
  const tranches = Array.from({ length: 60 }, (_, i): TrancheCloturesHl => ({
    debut: r.debut + i * MINUTE, fin: r.debut + (i + 1) * MINUTE,
    longUsd: 0, shortUsd: 0, nbLong: 0, nbShort: 0,
  }));
  for (const m of r.mouvements) {
    const i = Math.min(59, Math.floor((m.temps - r.debut) / MINUTE));
    const tranche = tranches[i]!;
    if (m.sens === "long") {
      tranche.nbLong++;
      tranche.longUsd += m.notionnel;
    } else {
      tranche.nbShort++;
      tranche.shortUsd += m.notionnel;
    }
  }
  const total = tranches.reduce((t, minute) => ({
    longUsd: t.longUsd + minute.longUsd,
    shortUsd: t.shortUsd + minute.shortUsd,
    nbLong: t.nbLong + minute.nbLong,
    nbShort: t.nbShort + minute.nbShort,
  }), { longUsd: 0, shortUsd: 0, nbLong: 0, nbShort: 0 });
  return {
    debut: r.debut, fin: r.fin, coin, tranches, ...total,
    comptesLus: r.nbHistoriquesLus, comptesDemandes: r.adresses.length,
    tronque: r.tronque, limite: r.limite,
  };
}
