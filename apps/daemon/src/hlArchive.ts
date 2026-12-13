/** Historique localhost des perpétuels HL. Les filtres ne modifient pas la collecte. */
import type { Database } from "bun:sqlite";
import {
  COIN_ARCHIVE_HL, type ArchiveHl, type BarreArchiveHl, type CatalogueArchiveHl,
  type LiquidationArchiveHl, type SensArchiveHl, type SourceArchiveHl,
} from "../../../shared/hlArchive";
import { entetesCors } from "./cors";
import { getDb } from "./db";
import { ADRESSE_HL, assurerArchiveLiquidations, HEURE_HL } from "./hlArchiveIngestion";
import { assurerArchivePositions, cataloguePositionsHl, lireArchivePositions } from "./hlPositionsArchive";
import { avecGardeErreur, type Routeur } from "./router";

const JOUR = 24 * HEURE_HL;
const MAX_DATE = 8.64e15 - 1;
const MAX_BARRES = 2000;

interface Plage {
  coin: string;
  depuis: number;
  jusqua: number;
  pas: number;
  sens?: SensArchiveHl;
  adresse?: string;
  offset: number;
  offsetPositions: number;
  limite: number;
  jour?: number;
}

function lirePlage(p: URLSearchParams, coin: string, premiere: number | null): Plage | null {
  function entier(cle: string, defaut: number): number {
    const v = p.get(cle);
    if (v === null) return defaut;
    return /^\d+$/.test(v) && Number.isSafeInteger(+v) && +v <= MAX_DATE ? +v : NaN;
  }
  const jusqua = entier("jusqua", Date.now());
  const origine = entier("depuis", 0);
  const depuis = origine === 0 ? Math.min(jusqua, premiere ?? Math.max(0, jusqua - JOUR + 1)) : origine;
  const unite = jusqua - depuis > JOUR * 2 ? HEURE_HL : 60_000;
  const pas = entier("pas", Math.max(1, Math.ceil((jusqua - depuis + 1) / (180 * unite))) * unite);
  const offset = entier("offset", 0);
  const offsetPositions = entier("offsetPositions", 0);
  const limite = entier("limite", 50);
  const jour = p.has("jour") ? entier("jour", 0) : undefined;
  const adresse = p.get("adresse")?.toLowerCase();
  const sens = p.get("sens") ?? "tous";
  if (![depuis, jusqua, pas, offset, offsetPositions, limite].every(Number.isSafeInteger)
    || (jour !== undefined && (!Number.isSafeInteger(jour) || !jour || jour % JOUR !== 0))
    || depuis > jusqua || pas < 60_000 || pas > 365 * JOUR || limite < 1 || limite > 200
    || Math.floor(jusqua / pas) - Math.floor(depuis / pas) >= MAX_BARRES
    || (adresse !== undefined && !ADRESSE_HL.test(adresse))
    || (sens !== "long" && sens !== "short" && sens !== "tous")) return null;
  return { coin, depuis, jusqua, pas, offset, offsetPositions, limite, jour, adresse, sens: sens === "tous" ? undefined : sens };
}

/** Un saut d'index par coin au lieu d'un DISTINCT qui relirait chaque exécution. */
function catalogue(d: Database) {
  const bornes = d.query(`WITH RECURSIVE marches(coin) AS (
      SELECT MIN(coin) FROM hl_archive_liquidations
      UNION ALL SELECT (SELECT MIN(coin) FROM hl_archive_liquidations WHERE coin > m.coin)
        FROM marches m WHERE m.coin IS NOT NULL
    ) SELECT coin,
      (SELECT MIN(temps) FROM hl_archive_liquidations WHERE coin = m.coin) AS premiere,
      (SELECT MAX(temps) FROM hl_archive_liquidations WHERE coin = m.coin) AS derniere
    FROM marches m WHERE coin IS NOT NULL`).all() as { coin: string; premiere: number; derniere: number }[];
  const lignes = [...bornes, ...cataloguePositionsHl(d)];
  const donnees: CatalogueArchiveHl = {
    actifs: [...new Set(lignes.map(r => r.coin))].sort(),
    premiere: lignes.length ? Math.min(...lignes.map(r => r.premiere)) : null,
    derniere: lignes.length ? Math.max(...lignes.map(r => r.derniere)) : null,
  };
  return { donnees, bornes };
}

function lireLiquidations(d: Database, p: Plage) {
  const { coin, depuis, jusqua, pas, adresse, sens, offset, limite } = p;
  // Le plan par défaut préfère parfois la plage temporelle à une adresse
  // précise, ce qui relit tout le BTC même pour un compte à quelques lignes.
  const executions = adresse ? "hl_archive_liquidations INDEXED BY hl_archive_adresse" : "hl_archive_liquidations";
  const filtre = (adresse ? " AND adresse=?" : "") + (sens ? " AND sens=?" : "");
  const valeurs = [...(adresse ? [adresse] : []), ...(sens ? [sens] : [])];
  const sources = new Set<SourceArchiveHl>();
  const barres = new Map<number, BarreArchiveHl>();
  let total = 0;
  function cumuler(debut: number, fin: number, agrege: boolean) {
    if (debut > fin) return;
    const table = agrege ? "hl_archive_heures" : executions;
    const date = agrege ? "heure" : "temps";
    const compte = agrege ? "sum(nombre)" : "count(*)";
    const seaux = d.query(`SELECT CAST(${date} / ? AS INTEGER) * ? AS ts, sens, source,
        ${compte} AS n, sum(usd) AS montant
      FROM ${table} WHERE coin=? AND ${date} BETWEEN ? AND ? ${filtre}
      GROUP BY ts,sens,source`).all(pas, pas, coin, debut, fin, ...valeurs) as {
        ts: number; sens: SensArchiveHl; source: SourceArchiveHl; n: number; montant: number;
      }[];
    for (const { ts, sens: cote, n, montant, source } of seaux) {
      const barre = barres.get(ts) ?? { ts, longUsd: 0, shortUsd: 0, nbLong: 0, nbShort: 0 };
      if (cote === "long") { barre.longUsd += montant; barre.nbLong += n; }
      else { barre.shortUsd += montant; barre.nbShort += n; }
      barres.set(ts, barre);
      sources.add(source);
      total += n;
    }
  }

  // Une heure à cheval sur les limites exige les exécutions brutes. Les heures
  // complètes sont préagrégées à l'insertion, jamais arrondies en base.
  const debutPlein = Math.ceil(depuis / HEURE_HL) * HEURE_HL;
  const finPleine = Math.floor((jusqua + 1) / HEURE_HL) * HEURE_HL;
  if (!adresse && pas % HEURE_HL === 0 && debutPlein < finPleine) {
    cumuler(depuis, debutPlein - 1, false);
    cumuler(debutPlein, finPleine - 1, true);
    cumuler(finPleine, jusqua, false);
  } else {
    cumuler(depuis, jusqua, false);
  }
  const liquidations = offset >= total ? [] : d.query(`SELECT * FROM ${executions}
    WHERE coin=? AND temps BETWEEN ? AND ? ${filtre}
    ORDER BY temps DESC, tid DESC LIMIT ? OFFSET ?`)
    .all(coin, depuis, jusqua, ...valeurs, limite, offset) as LiquidationArchiveHl[];
  return { barres: [...barres.values()].sort((a, b) => a.ts - b.ts), sources: [...sources], liquidations, total };
}

export function traiterHlArchive(req: Request, url: URL, d: Database): Response {
  function json(corps: unknown, status = 200) {
    return new Response(JSON.stringify(corps), { status, headers: {
      ...entetesCors(req), "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    } });
  }
  if (req.method !== "GET") return json({ erreur: "méthode non autorisée" }, 405);
  let coin: string;
  try { coin = decodeURIComponent(url.pathname.slice("/hlhistory/".length)); }
  catch { return json({ erreur: "actif invalide" }, 400); }
  if (coin && !COIN_ARCHIVE_HL.test(coin)) return json({ erreur: "actif invalide" }, 400);
  assurerArchiveLiquidations(d);
  assurerArchivePositions(d);
  // Capture un état cohérent même pendant un import depuis un autre processus.
  return d.transaction(() => {
    const { donnees, bornes } = catalogue(d);
    if (!coin) return json(donnees);
    const p = lirePlage(url.searchParams, coin, donnees.premiere);
    if (!p) return json({ erreur: "plage ou filtre invalide (2 000 intervalles maximum)" }, 400);
    const { depuis, jusqua, pas, offset, limite, offsetPositions, adresse, sens, jour } = p;
    const bornesCoin = bornes.find(b => b.coin === coin);
    const resultat: ArchiveHl = {
      coin, depuis, jusqua, pas, offset, limite, actifs: donnees.actifs,
      premiere: bornesCoin?.premiere ?? null, derniere: bornesCoin?.derniere ?? null,
      ...lireLiquidations(d, p),
      positions: lireArchivePositions(d, coin, depuis, jusqua, offsetPositions, limite, adresse, sens, jour),
    };
    return json(resultat);
  })();
}

export function enregistrerHlArchive(routeur: Routeur): void {
  routeur.enregistrerPrefixe("/hlhistory", avecGardeErreur("historique HL", (req, url) => traiterHlArchive(req, url, getDb())));
}
