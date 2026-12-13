/** Contrat JSON du daemon local. Dates en ms UTC, montants en USD. */
export type SensArchiveHl = "long" | "short";

export type SourceArchiveHl = "flux" | "noeud" | "import" | "reservoir";
export const COIN_ARCHIVE_HL = /^(?!\.{1,2}$)(?:[A-Za-z0-9_-]{1,32}:)?[A-Za-z0-9._-]{1,64}$/;

export interface CatalogueArchiveHl {
  actifs: string[];
  premiere: number | null;
  derniere: number | null;
}

export interface LiquidationArchiveHl {
  coin: string;
  /** Identifiant Hyperliquid du trade, partagé par les deux contreparties. */
  tid: number;
  temps: number;
  /** Côté de la position liquidée et adresse de son compte. */
  sens: SensArchiveHl;
  adresse: string | null;
  /** Prix d'exécution, taille en actif de base, notionnel au prix d'exécution. */
  prix: number;
  quantite: number;
  usd: number;
  mark: number | null;
  methode: "market" | "backstop" | null;
  source: SourceArchiveHl;
}

export interface BarreArchiveHl {
  /** Début du seau, multiple de pas. Premier et dernier seaux éventuellement partiels. */
  ts: number;
  longUsd: number;
  shortUsd: number;
  nbLong: number;
  nbShort: number;
}

export interface PositionArchiveHl {
  source: "reservoir" | "api";
  ts: number;
  adresse: string;
  sens: SensArchiveHl;
  quantite: number;
  entree: number | null;
  levier: number | null;
  usd: number;
  seuil: number | null;
  pnl: number | null;
}

export interface ArchivePositionsHl {
  source: "reservoir" | "api";
  /** Dates des relevés journaliers disponibles et date retenue, à minuit UTC. */
  jours: number[];
  jour: number | null;
  actif: boolean;
  connues: number;
  lues: number;
  erreurs: number;
  premiere: number | null;
  derniere: number | null;
  longUsd: number;
  shortUsd: number;
  nbLong: number;
  nbShort: number;
  /** Seuils par sens. Au-delà de 500 niveaux, quantiles des prix distincts et moyenne pondérée. */
  niveaux: { prix: number; prixMin?: number; prixMax?: number; sens: SensArchiveHl; usd: number; nombre: number }[];
  nbNiveaux: number;
  sansSeuil: number;
  /** Dernière observation par compte dans la plage. Ces lectures ne sont pas simultanées. */
  positions: PositionArchiveHl[];
}

export interface ArchiveHl {
  coin: string;
  depuis: number;
  jusqua: number;
  pas: number;
  /** Bornes connues des liquidations de ce coin, avant filtrage de la plage. */
  premiere: number | null;
  derniere: number | null;
  actifs: string[];
  sources: SourceArchiveHl[];
  total: number;
  offset: number;
  limite: number;
  /** Seaux non vides. Une lacune peut provenir d'une collecte manquante. */
  barres: BarreArchiveHl[];
  liquidations: LiquidationArchiveHl[];
  positions: ArchivePositionsHl;
}
