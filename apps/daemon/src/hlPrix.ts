/** Profils d'exécution HL. Une lecture par requête, indépendante des pages de détail. */
import { Database } from "bun:sqlite";
import { COIN_ARCHIVE_HL, type SensArchiveHl } from "../../../shared/hlArchive";
import type { NiveauPrixHl, ProfilPrixHl } from "../../../shared/hlPrix";
import { entetesCors } from "./cors";
import { CHEMIN_DB } from "./db";
import { ADRESSE_HL } from "./hlArchiveIngestion";
import { avecGardeErreur, type Routeur } from "./router";

const TRANCHES = 160;
const LOT = 4096;

interface FiltrePrixHl {
  coin: string;
  depuis: number;
  jusqua: number;
  sens?: SensArchiveHl;
  adresse?: string;
  /** Uniquement pour la publication hors ligne. */
  reservoir?: boolean;
}

function lireFiltre(url: URL): FiltrePrixHl | null {
  const p = url.searchParams;
  for (const cle of p.keys()) {
    if (!["depuis", "jusqua", "sens", "adresse"].includes(cle) || p.getAll(cle).length !== 1) return null;
  }
  let coin: string;
  try { coin = decodeURIComponent(url.pathname.slice("/hlprix/".length)); }
  catch { return null; }
  const date = (cle: string, defaut: number) => {
    const s = p.get(cle);
    if (s === null) return defaut;
    return /^\d+$/.test(s) && Number.isSafeInteger(+s) && +s < 8.64e15 ? +s : NaN;
  };
  const depuis = date("depuis", 0);
  const jusqua = date("jusqua", Date.now());
  const sens = p.get("sens") ?? "tous";
  const adresse = p.get("adresse")?.toLowerCase();
  if (!COIN_ARCHIVE_HL.test(coin) || !(depuis <= jusqua)
    || (sens !== "long" && sens !== "short" && sens !== "tous")
    || (adresse !== undefined && !ADRESSE_HL.test(adresse))) return null;
  return { coin, depuis, jusqua, adresse, sens: sens === "tous" ? undefined : sens };
}

type Ligne = { prix: number; sens: SensArchiveHl; usd: number };

function cumuler(niveaux: Map<number, NiveauPrixHl>, tranche: number, ligne: Ligne) {
  const { prix, sens, usd } = ligne;
  const cle = tranche * 2 + (sens === "long" ? 0 : 1);
  const n = niveaux.get(cle);
  if (!n) {
    niveaux.set(cle, { prix, prixMin: prix, prixMax: prix, sens, usd, nombre: 1, tranche });
    return;
  }
  n.nombre++;
  n.usd += usd;
  n.prixMin = Math.min(n.prixMin, prix);
  n.prixMax = Math.max(n.prixMax, prix);
  n.prix += (prix - n.prix) * (usd / n.usd);
}

/**
 * Le premier passage mesure l'étendue et détecte les sélections assez petites
 * pour conserver chaque prix. Le second cumule le montant au prix exécuté.
 * Mémoire bornée à 160 tranches par côté, quelle que soit la taille du marché.
 * La connexion dédiée garde le même instantané SQLite pendant les deux scans.
 */
export async function lireProfilPrixHl(
  d: Database, filtre: FiltrePrixHl, signal?: AbortSignal,
): Promise<ProfilPrixHl> {
  const { coin, depuis, jusqua, adresse, sens, reservoir } = filtre;
  const profil: ProfilPrixHl = { coin, depuis, jusqua, niveaux: [], total: 0 };
  signal?.throwIfAborted();
  if (!d.query("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='hl_archive_liquidations'").get()) return profil;
  const table = adresse ? "hl_archive_liquidations INDEXED BY hl_archive_adresse" : "hl_archive_liquidations";
  const clauses = " FROM " + table + " WHERE coin=? AND temps BETWEEN ? AND ?"
    + (adresse ? " AND adresse=?" : "") + (reservoir ? " AND source='reservoir'" : "");
  const params = [coin, depuis, jusqua, ...(adresse ? [adresse] : [])];
  const prixExacts = new Set<number>();
  const niveaux = new Map<number, NiveauPrixHl>();
  let min = Infinity, max = 0;

  // Le filtrage du sens après lecture garantit un retour à la boucle d'événements
  // même si des centaines de milliers d'exécutions consécutives ont le sens opposé.
  async function parcourir(champs: string, traiter: (ligne: Ligne) => void) {
    const requete = d.prepare("SELECT " + champs + clauses);
    try {
      let lues = 0;
      for (const ligne of requete.iterate(...params) as Iterable<Ligne>) {
        if (!sens || ligne.sens === sens) traiter(ligne);
        if (++lues % LOT === 0) {
          await new Promise<void>(resolve => setImmediate(resolve));
          signal?.throwIfAborted();
        }
      }
    } finally { requete.finalize(); }
  }

  d.run("BEGIN");
  try {
    await parcourir(sens ? "prix,sens" : "prix", ({ prix }) => {
      min = Math.min(min, prix);
      max = Math.max(max, prix);
      if (prixExacts.size <= TRANCHES) prixExacts.add(prix);
    });
    if (!prixExacts.size) return profil;
    const indices = prixExacts.size <= TRANCHES
      ? new Map([...prixExacts].sort((a, b) => a - b).map((prix, i) => [prix, i])) : null;
    const bas = Math.log(min);
    const amplitude = Math.log(max) - bas;
    await parcourir("prix,sens,usd", ligne => {
      const tranche = indices ? indices.get(ligne.prix)! :
        Math.min(TRANCHES - 1, Math.floor((Math.log(ligne.prix) - bas) / amplitude * TRANCHES));
      cumuler(niveaux, tranche, ligne);
      profil.total++;
    });
    profil.niveaux = [...niveaux.values()].sort((a, b) => a.prix - b.prix || a.sens.localeCompare(b.sens));
    return profil;
  } finally { d.run("ROLLBACK"); }
}

export function enregistrerHlPrix(routeur: Routeur, chemin = CHEMIN_DB): void {
  let lectures = 0;
  routeur.enregistrerPrefixe("/hlprix", avecGardeErreur("prix HL", async (req, url) => {
    const json = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status, headers: {
      ...entetesCors(req), "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    } });
    if (req.method !== "GET") return json({ erreur: "méthode non autorisée" }, 405);
    const filtre = lireFiltre(url);
    if (!filtre) return json({ erreur: "paramètres de profil invalides" }, 400);
    if (lectures >= 4) return json({ erreur: "trop de profils simultanés" }, 429);
    const d = new Database(chemin, { readonly: true });
    lectures++;
    try {
      return json(await lireProfilPrixHl(d, filtre, req.signal));
    } catch (erreur) {
      if (req.signal.aborted) return json({ erreur: "lecture annulée" }, 499);
      throw erreur;
    } finally {
      lectures--;
      d.close();
    }
  }));
}
