import type { Candle, ExchangeId } from "@axiom/types";
import { getAdapter } from "./adapters";
import { projeterPreuveDeclenchement, type DeclenchementEnrichi } from "./decisionDossier";
import { mediane } from "./regimeTransversal";
import { mapPool } from "./screenerRun";
import { fetchKlinesTwelveData } from "./twelvedata";

const MINUTE = 60_000;
export const HORIZONS = [1, 4, 24] as const;
export const TAILLE_PAGE = 10;

interface Reference {
  symbol: string;
  source: ExchangeId;
  prix: number;
}

export type Mesure = "En attente" | "Indisponible" | { fin: number; prix: number; variation: number };
interface Ligne {
  alerte: DeclenchementEnrichi;
  reference?: Reference;
  motif?: string;
  mesures: Mesure[];
}

/** Le prix enregistré par le moteur peut provenir d’une clôture antérieure lors d’un
 * rattrapage. Ni la valeur de la condition ni le graphique ouvert ne font référence. */
function preparer(alerte: DeclenchementEnrichi, maintenant: number): Ligne {
  const exclure = (motif: string): Ligne => ({ alerte, motif, mesures: [] });
  const preuve = projeterPreuveDeclenchement(alerte);
  if (!preuve) return exclure("Sans preuve");
  if (!Number.isSafeInteger(alerte.ts) || alerte.ts <= 0 || alerte.ts > maintenant) return exclure("Date invalide");
  const { symbol, source, condition } = preuve.origine;
  // Les alertes globales peuvent avoir un symbole porteur neutre, notamment BTCUSDT.
  if (!condition || ["regime-seuil", "whale-flux", "onchain-seuil", "flux-capitaux-seuil"].includes(condition.type)) {
    return exclure("Alerte globale");
  }
  if (source === "synthetic") return exclure("Série synthétique non prise en charge");
  if (!source || !symbol || !/^[\p{L}0-9]+(?:[./:_-][\p{L}0-9]+)*$/u.test(symbol)) return exclure("Marché invalide");
  const prix = preuve.contexte.dernierPrix;
  if (prix === undefined || prix <= 0) return exclure("Sans prix enregistré");
  return {
    alerte, reference: { symbol, source, prix },
    mesures: HORIZONS.map(h => alerte.ts + h * 3_600_000 > maintenant ? "En attente" : "Indisponible"),
  };
}

export type LectureClotures = (source: ExchangeId, symbol: string, fin: number, signal: AbortSignal) => Promise<Candle[]>;

const clotures: LectureClotures = (source, symbol, fin, signal) => {
  // Kraken ignore endTime. Une unique page des 720 dernières minutes pour tout le marché.
  if (source === "kraken") return getAdapter(source).fetchKlines(symbol, "1m", { limit: 720 });
  // Twelve Data marque la dernière ligne comme ouverte, même sur l’historique.
  // Inclure l’ouverture suivante et ne retenir que la minute strictement demandée.
  if (source === "twelvedata") return fetchKlinesTwelveData(symbol, "1m", { limit: 2, endTime: fin },
    { signal, attenteMaxMs: 0 });
  return getAdapter(source).fetchKlines(symbol, "1m", { limit: 2, endTime: fin - 1 });
};

interface Lecture {
  source: ExchangeId;
  symbol: string;
  fin: number;
  cibles: { ligne: Ligne; index: number; fin: number; prix: number }[];
}

/** Page figée sur demande. La minute d’arrivée se termine au plus tard à l’échéance,
 * sans interpolation, report d’une clôture ancienne ni remplacement de place. */
export async function bilanAlertes(
  journal: readonly DeclenchementEnrichi[],
  maintenant: number,
  signal: AbortSignal,
  lire: LectureClotures = clotures,
) {
  signal.throwIfAborted();
  const lignes = journal.slice(0, TAILLE_PAGE).map(d => preparer(d, maintenant));
  const lectures = new Map<string, Lecture>();
  for (const ligne of lignes) {
    if (!ligne.reference) continue;
    const { source, symbol, prix } = ligne.reference;
    HORIZONS.forEach((h, index) => {
      if (ligne.mesures[index] === "En attente") return;
      const fin = Math.floor((ligne.alerte.ts + h * 3_600_000) / MINUTE) * MINUTE;
      const cle = JSON.stringify([source, symbol, source === "kraken" ? null : fin]);
      const req: Lecture = lectures.get(cle) ?? { source, symbol, fin, cibles: [] };
      req.cibles.push({ ligne, index, fin, prix });
      lectures.set(cle, req);
    });
  }

  // Les adaptateurs sans AbortSignal peuvent finir une lecture en vol. Le délai
  // commun arrête la file, libère l’écran et interdit toute écriture tardive.
  const arret = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
  const limite = new Promise<void>(resolve => arret.addEventListener("abort", () => resolve(), { once: true }));
  const travaux = mapPool([...lectures.values()], 3, async req => {
    if (arret.aborted) return;
    try {
      const bougies = await lire(req.source, req.symbol, req.fin, arret);
      if (arret.aborted) return;
      for (const cible of req.cibles) {
        const lot = bougies.filter(c => c.time === cible.fin - MINUTE);
        const c = lot[0];
        if (lot.length !== 1 || !c?.closed || !Number.isFinite(c.close) || c.close <= 0) continue;
        const variation = (c.close - cible.prix) / cible.prix * 100;
        if (Number.isFinite(variation)) cible.ligne.mesures[cible.index] = { fin: cible.fin, prix: c.close, variation };
      }
    } catch {
      // L’échec d’une minute laisse sa case indisponible sans invalider les autres.
    }
  });
  await Promise.race([travaux, limite]);
  signal.throwIfAborted();
  const synthese = HORIZONS.map((_, i) => {
    const valeurs = lignes.flatMap(l => {
      const mesure = l.mesures[i];
      return typeof mesure === "object" ? [mesure.variation] : [];
    });
    return { mediane: mediane(valeurs), nombre: valeurs.length };
  });
  return { lignes, synthese, instant: maintenant };
}
