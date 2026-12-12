import type { Candle } from "@axiom/types";
import { sameMarketIdentity, type MarketIdentity } from "../store/market";

/** Historique d'affichage uniquement. Aucun accès depuis le moteur de calcul ou les alertes. */
export interface Releve {
  marche: MarketIdentity;
  points: [number, number][];
}
const CLE = "axiom:historiqueVisuel:v1";
const NB_POINTS = 144;

function valide(points: unknown): points is Releve["points"] {
  return Array.isArray(points) && points.length >= 2 && points.length <= NB_POINTS &&
    points.every((point, i) => Array.isArray(point) && point.length === 2 &&
      Number.isSafeInteger(point[0]) && point[0] > 0 && point[0] <= Date.now() &&
      Number.isFinite(point[1]) && point[1] > 0 && (i === 0 || point[0] > points[i - 1][0]));
}

export function lireReleve(marche: MarketIdentity): Releve | null {
  try {
    const contenu = JSON.parse(localStorage.getItem(CLE) ?? "[]") as Releve[];
    return contenu.find((item) => item?.marche && sameMarketIdentity(item.marche, marche) && valide(item.points)) ?? null;
  } catch {
    return null;
  }
}

/** Au chargement du graphique uniquement, hors bougie en formation. Trois séries
 * au plus pour ne pas remplir le stockage en parcourant les marchés. */
export function garderReleve(marche: MarketIdentity, bougies: Candle[]): void {
  if (marche.exchange === "synthetic" || marche.exchange === "twelvedata") return;
  const points: Releve["points"] = bougies.slice(-NB_POINTS - 1, -1).map(b => [b.time, b.close]);
  if (!valide(points)) return;
  try {
    const contenu = JSON.parse(localStorage.getItem(CLE) ?? "[]") as Releve[];
    const autres = Array.isArray(contenu) ? contenu.filter(r =>
      r?.marche && !sameMarketIdentity(r.marche, marche) && valide(r.points)).slice(0, 2) : [];
    localStorage.setItem(CLE, JSON.stringify([{ marche, points }, ...autres]));
  } catch {
    // L'affichage en direct reste disponible même en navigation privée ou si le quota est atteint.
  }
}
