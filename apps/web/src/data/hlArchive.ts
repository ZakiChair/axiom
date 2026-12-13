import {
  COIN_ARCHIVE_HL, type ArchiveHl, type ArchivePositionsHl, type BarreArchiveHl, type CatalogueArchiveHl,
  type SensArchiveHl,
} from "../../../../shared/hlArchive";
import { detectDaemon, kvPut, urlDaemon } from "./daemon";
import { adresseHlValide, type LiquidationHl } from "./futuresHl";

export type { ArchiveHl, ArchivePositionsHl, BarreArchiveHl, CatalogueArchiveHl };
export type PeriodeHl = "tout" | "1h" | "24h" | "7j" | "30j";
export interface PlageHl { depuis: number; jusqua: number; pas: number }
export interface DemandeHl extends PlageHl {
  coin: string;
  sens: "tous" | SensArchiveHl;
  adresse?: string;
  jour?: number;
  offset?: number;
  offsetPositions?: number;
}

const MINUTE = 60_000;
export const HEURE_HL = 60 * MINUTE;
export const JOUR_HL = 24 * HEURE_HL;
export const TAILLE_PAGE_HL = 25;
const FENETRES = {
  "1h": [HEURE_HL, MINUTE],
  "24h": [JOUR_HL, 30 * MINUTE],
  "7j": [7 * JOUR_HL, 3 * HEURE_HL],
  "30j": [30 * JOUR_HL, 12 * HEURE_HL],
} as const;

/** Intervalles inclusifs, UTC, sans chevauchement à minuit. */
export function fenetreArchive(periode: PeriodeHl, jusqua: number, premiere: number | null): PlageHl {
  if (periode !== "tout") {
    const [duree, pas] = FENETRES[periode];
    return { depuis: jusqua - duree + 1, jusqua, pas };
  }
  const depuis = premiere ?? jusqua - JOUR_HL + 1;
  const duree = jusqua - depuis + 1;
  const unite = duree >= 30 * JOUR_HL ? JOUR_HL : duree >= 2 * JOUR_HL ? HEURE_HL : MINUTE;
  return { depuis, jusqua, pas: Math.max(1, Math.ceil(duree / (96 * unite))) * unite };
}

type Niveau = ArchivePositionsHl["niveaux"][number];
export interface ColonneHl {
  debut: number;
  fin: number;
  barre?: BarreArchiveHl;
  niveaux: Niveau[];
}

function vide(ts: number): BarreArchiveHl {
  return { ts, longUsd: 0, shortUsd: 0, nbLong: 0, nbShort: 0 };
}

function ajouter(b: BarreArchiveHl, sens: SensArchiveHl, usd: number, n: number) {
  if (sens === "long") { b.longUsd += usd; b.nbLong += n; }
  else { b.shortUsd += usd; b.nbShort += n; }
}

/** En l’absence du daemon, seules les liquidations déjà dédoublonnées de FUT sont utilisables. */
export function barresDirect(executions: LiquidationHl[], pas: number) {
  const parHeure = new Map<number, BarreArchiveHl>();
  for (const l of executions) {
    const t = Math.floor(l.temps / pas) * pas;
    const b = parHeure.get(t) ?? vide(t);
    ajouter(b, l.sens, l.notionnel, 1);
    parHeure.set(t, b);
  }
  return [...parHeure.values()];
}

/** Une lacune n'est jamais assimilée à une valeur mesurée de zéro. */
export function colonnesTemps({ depuis, jusqua, pas }: PlageHl, barres: BarreArchiveHl[]): ColonneHl[] {
  const index = new Map(barres.map(b => [b.ts, b]));
  const colonnes: ColonneHl[] = [];
  for (let ts = Math.floor(depuis / pas) * pas; ts <= jusqua; ts += pas) {
    colonnes.push({ debut: Math.max(depuis, ts), fin: Math.min(jusqua, ts + pas - 1), barre: index.get(ts), niveaux: [] });
  }
  return colonnes;
}

/** Prix de liquidation parfois très éloignés en marge croisée. Échelle logarithmique
 * pour garder l’amplitude complète sans couper les extrêmes. Les classes indiquent leur étendue dans le détail. */
export function colonnesPrix(niveaux: Niveau[]): ColonneHl[] {
  if (!niveaux.length) return [];
  const prix = niveaux.map(n => n.prix);
  const min = Math.min(...prix);
  const max = Math.max(...prix);
  const ecart = Math.log(max) - Math.log(min);
  const n = ecart > 0 ? 36 : 1;
  const borne = (i: number) => i === 0 ? min : i === n ? max : Math.exp(Math.log(min) + i / n * ecart);
  const colonnes = Array.from({ length: n }, (_, i): ColonneHl => ({ debut: borne(i), fin: borne(i + 1), niveaux: [] }));
  for (const niveau of niveaux) {
    const index = n === 1 ? 0 : Math.min(n - 1, Math.floor((Math.log(niveau.prix) - Math.log(min)) * n / ecart));
    const colonne = colonnes[index]!;
    colonne.niveaux.push(niveau);
    ajouter(colonne.barre ??= vide(0), niveau.sens, niveau.usd, niveau.nombre);
  }
  return colonnes;
}

const entier = (v: number) => Number.isSafeInteger(v) && v >= 0;
const date = (v: number) => entier(v) && v < 8.64e15;
const montant = (v: number) => Number.isFinite(v) && v >= 0;
const optionnel = (v: number | null) => v === null || montant(v);
const source = (s: string) => ["flux", "import", "reservoir", "noeud"].includes(s);
function catalogueValide(a: CatalogueArchiveHl) {
  return a && Array.isArray(a.actifs) && a.actifs.every(c => typeof c === "string" && COIN_ARCHIVE_HL.test(c))
    && (a.premiere === null || date(a.premiere)) && (a.derniere === null || date(a.derniere));
}

/** Vérifie identité, grain, filtres et parité des totaux avant de tracer un montant. */
export function lireArchive(brut: unknown, d: DemandeHl): ArchiveHl | null {
  const a = brut as ArchiveHl;
  if (!catalogueValide(a) || a.coin !== d.coin || a.depuis !== d.depuis || a.jusqua !== d.jusqua || a.pas !== d.pas
    || !entier(a.total) || a.offset !== (d.offset ?? 0) || a.limite !== TAILLE_PAGE_HL
    || !Array.isArray(a.sources) || !a.sources.every(source) || !Array.isArray(a.liquidations)
    || !Array.isArray(a.barres) || a.barres.length > 2000) return null;
  const sens = (s: SensArchiveHl) => (s === "long" || s === "short") && (d.sens === "tous" || s === d.sens);
  const compte = (v: string | null) => (v === null || adresseHlValide(v)) && (!d.adresse || v?.toLowerCase() === d.adresse);
  const plage = (t: number) => date(t) && t >= d.depuis && t <= d.jusqua;
  const totaux = (b: BarreArchiveHl | ArchivePositionsHl) => entier(b.nbLong) && entier(b.nbShort)
    && montant(b.longUsd) && montant(b.shortUsd)
    && (d.sens !== "short" || (!b.nbLong && !b.longUsd)) && (d.sens !== "long" || (!b.nbShort && !b.shortUsd));
  if (!a.barres.every(b => b && date(b.ts) && b.ts % d.pas === 0 && b.ts <= d.jusqua
      && b.ts + d.pas > d.depuis && totaux(b))
    || new Set(a.barres.map(b => b.ts)).size !== a.barres.length
    || a.barres.reduce((nb, b) => nb + b.nbLong + b.nbShort, 0) !== a.total
    || !a.liquidations.every(l => l && l.coin === d.coin && entier(l.tid) && plage(l.temps) && sens(l.sens)
      && compte(l.adresse) && source(l.source) && [l.prix, l.quantite, l.usd].every(n => montant(n) && n > 0)
      && optionnel(l.mark) && (l.methode === null || l.methode === "market" || l.methode === "backstop"))) return null;
  const p = a.positions;
  if (!p || !totaux(p) || typeof p.actif !== "boolean" || ![p.connues, p.lues, p.erreurs, p.nbNiveaux, p.sansSeuil].every(entier)
    || ![p.premiere, p.derniere, p.jour].every(t => t === null || date(t))
    || !Array.isArray(p.jours) || !p.jours.every(date) || !["reservoir", "api"].includes(p.source)
    || !Array.isArray(p.niveaux) || !p.niveaux.every(n => n && montant(n.prix) && n.prix > 0 && sens(n.sens)
      && (n.prixMin === undefined || (montant(n.prixMin) && n.prixMin > 0))
      && (n.prixMax === undefined || (montant(n.prixMax) && n.prixMax > 0))
      && montant(n.usd) && entier(n.nombre))
    || !Array.isArray(p.positions) || !p.positions.every(r => r && r.source === p.source && date(r.ts)
      && (r.source === "api" ? plage(r.ts) : r.ts === p.jour) && sens(r.sens) && adresseHlValide(r.adresse)
      && compte(r.adresse) && montant(r.quantite) && montant(r.usd) && optionnel(r.entree)
      && optionnel(r.seuil) && optionnel(r.levier) && (r.pnl === null || Number.isFinite(r.pnl)))) return null;
  return a;
}

async function lire(chemin: string, signal: AbortSignal): Promise<unknown> {
  const r = await fetch(urlDaemon("/hlhistory" + chemin), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]), cache: "no-store",
  });
  if (!r.ok) throw new Error("Lecture de l’historique impossible.");
  return r.json();
}

export async function catalogueArchive(signal: AbortSignal) {
  if (!await detectDaemon("hl")) return null;
  const c = await lire("", signal) as CatalogueArchiveHl;
  if (!catalogueValide(c)) throw new Error("Catalogue d’archives invalide.");
  return c;
}

export async function chargerArchive(d: DemandeHl, signal: AbortSignal) {
  if (!COIN_ARCHIVE_HL.test(d.coin) || (d.adresse !== undefined && !adresseHlValide(d.adresse))) {
    throw new Error("Filtre d’archives invalide.");
  }
  const params = new URLSearchParams({ limite: String(TAILLE_PAGE_HL) });
  for (const [k, v] of Object.entries(d)) {
    if (k !== "coin" && v !== undefined) params.set(k, String(v));
  }
  const brut = await lire("/" + encodeURIComponent(d.coin) + "?" + params, signal);
  const archive = lireArchive(brut, d);
  if (!archive) throw new Error("Données d’archive incohérentes.");
  return archive;
}

export async function definirArchivage(actif: boolean) {
  return await detectDaemon(["kv", "hl"]) && await kvPut("hl", "historique", { actif }) !== null;
}
