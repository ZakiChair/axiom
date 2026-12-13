/** Historique local des états publics de comptes. Un compte lu à t remplace
 * seulement SON propre état à t. Les observations sont asynchrones. Une
 * disparition ne prouve jamais qu'il y a eu liquidation. */
import type { Database } from "bun:sqlite";
import type { ArchivePositionsHl, PositionArchiveHl, SensArchiveHl } from "../../../shared/hlArchive";
import { ADRESSE_HL, MARCHE_HL, assurerReservoir } from "./hlPositionsArchiveReservoir";

// Extrémité exclusive du dernier relevé de chaque compte.
const OUVERT = Number.MAX_SAFE_INTEGER;
const ATTENTE_COMPTE_MS = 300_000;

export function assurerArchivePositions(d: Database): void {
  assurerReservoir(d);
  d.run(`CREATE TABLE IF NOT EXISTS hl_comptes (
    id INTEGER PRIMARY KEY, adresse TEXT NOT NULL UNIQUE, flux INTEGER NOT NULL,
    prochain INTEGER NOT NULL, dernier INTEGER, echec INTEGER NOT NULL DEFAULT 0
  )`);
  d.run("CREATE INDEX IF NOT EXISTS idx_hl_file ON hl_comptes(flux,prochain)");
  d.run("CREATE INDEX IF NOT EXISTS idx_hl_erreur ON hl_comptes(echec) WHERE echec=1");
  // Le relevé existe même quand la liste des positions est vide. Le champ fin
  // permet de reconstruire un état passé sans reparcourir tout l'historique.
  d.run(`CREATE TABLE IF NOT EXISTS hl_releves (
    compte INTEGER NOT NULL, ts INTEGER NOT NULL, fin INTEGER NOT NULL, temps_source INTEGER,
    PRIMARY KEY(compte,ts)
  ) WITHOUT ROWID`);
  d.run("CREATE INDEX IF NOT EXISTS idx_hl_releves ON hl_releves(fin,ts)");
  // Complément local des positions brutes, notamment les marges et soldes.
  // Table séparée pour préserver les relevés historiques déjà en base.
  d.run(`CREATE TABLE IF NOT EXISTS hl_etats_comptes (
    compte INTEGER NOT NULL, ts INTEGER NOT NULL, brut TEXT NOT NULL,
    PRIMARY KEY(compte,ts)
  ) WITHOUT ROWID`);
  d.run(`CREATE TABLE IF NOT EXISTS hl_positions (
    compte INTEGER NOT NULL, ts INTEGER NOT NULL, fin INTEGER NOT NULL, coin TEXT NOT NULL,
    taille REAL NOT NULL, usd REAL NOT NULL, seuil REAL, brut TEXT NOT NULL,
    PRIMARY KEY(compte,ts,coin)
  ) WITHOUT ROWID`);
  d.run("CREATE INDEX IF NOT EXISTS idx_hl_coin ON hl_positions(coin,fin,ts)");
  d.run(`CREATE TABLE IF NOT EXISTS hl_periodes (
    coin TEXT PRIMARY KEY, premiere INTEGER NOT NULL, derniere INTEGER NOT NULL
  ) WITHOUT ROWID`);
  d.run("CREATE TABLE IF NOT EXISTS hl_rotation (cle TEXT PRIMARY KEY, ts INTEGER NOT NULL)");
}

export function lireDrapeauHistorique(d: Database): boolean {
  try {
    const r = d.query("SELECT valeur FROM kv WHERE namespace='hl' AND cle='historique'").get() as { valeur: string } | null;
    return !!r && JSON.parse(r.valeur)?.actif === true;
  } catch {
    return false;
  }
}

/** Les nouveaux comptes du flux ont une file séparée. Une adresse qui
 * apparaît ensuite au classement rejoint sa file sans perdre son historique. */
export function ajouterAdressesHl(
  d: Database, adresses: readonly string[], ts: number, source: "classement" | "flux" = "classement",
): number {
  if (!Number.isSafeInteger(ts) || ts < 0) throw new Error("Horodatage invalide.");
  const requete = d.query(`INSERT INTO hl_comptes(adresse,flux,prochain) VALUES(?,?,?)
    ON CONFLICT(adresse) DO UPDATE SET flux=excluded.flux,prochain=MAX(0,prochain) WHERE excluded.flux<hl_comptes.flux`);
  return d.transaction(() => {
    let n = 0;
    for (const adresse of adresses) {
      if (typeof adresse === "string" && ADRESSE_HL.test(adresse)) {
        n += requete.run(adresse.toLowerCase(), source === "flux" ? 1 : 0, ts).changes;
      }
    }
    if (source === "classement" && adresses.length) {
      d.query("INSERT OR REPLACE INTO hl_rotation VALUES('classement',?)").run(ts);
    }
    return n;
  })();
}

function nombre(x: unknown): number | null {
  if (typeof x === "string" && /^-?\d+(\.\d+)?$/.test(x)) x = Number(x);
  return typeof x === "number" && Number.isFinite(x) ? x : null;
}

function positionsBrutes(etat: unknown) {
  const compte = etat as { assetPositions?: unknown; time?: unknown } | null;
  if (!Array.isArray(compte?.assetPositions)) throw new Error("État de compte invalide.");
  const { assetPositions, ...complement } = compte;
  const vus = new Set<string>();
  const positions = [];
  for (const ligne of assetPositions) {
    const p = ligne?.position;
    const coin = p?.coin;
    const taille = nombre(p?.szi);
    if (typeof coin !== "string" || !MARCHE_HL.test(coin) || vus.has(coin) || taille === null) {
      throw new Error("Position incomplète ou dédoublée.");
    }
    vus.add(coin);
    if (taille === 0) continue;
    const usd = nombre(p.positionValue);
    if (usd === null || usd < 0) throw new Error("Valeur de position absente.");
    const px = nombre(p.liquidationPx);
    positions.push({ coin, taille, usd, seuil: px !== null && px > 0 ? px : null, brut: JSON.stringify(ligne) });
  }
  const temps = typeof compte.time === "number" && Number.isSafeInteger(compte.time) ? compte.time : null;
  return { positions, temps, brut: JSON.stringify(complement) };
}

/**
 * Insertions idempotentes par compte et heure effective de lecture. Une
 * réponse malformée échoue en entier afin de ne jamais solder les positions
 * précédentes par erreur. Les imports désordonnés réparent les intervalles.
 */
export function archiverEtatHl(d: Database, adresse: string, etat: unknown, ts: number): number {
  if (!ADRESSE_HL.test(adresse) || !Number.isSafeInteger(ts) || ts <= 0 || ts >= OUVERT) {
    throw new Error("Adresse ou heure du relevé invalide.");
  }
  const addr = adresse.toLowerCase();
  const { positions, temps, brut } = positionsBrutes(etat);
  return d.transaction(() => {
    d.query("INSERT OR IGNORE INTO hl_comptes(adresse,flux,prochain) VALUES(?,0,?)").run(addr, ts);
    const { id } = d.query("SELECT id FROM hl_comptes WHERE adresse=?").get(addr) as { id: number };
    // Un rejeu peut compléter un relevé antérieur à l'ajout de cette table.
    d.query("INSERT OR IGNORE INTO hl_etats_comptes VALUES(?,?,?)").run(id, ts, brut);
    const suivant = d.query("SELECT MIN(ts) AS ts FROM hl_releves WHERE compte=? AND ts>=?").get(id, ts) as { ts: number | null };
    if (suivant.ts === ts) return 0;
    const fin = suivant.ts ?? OUVERT;
    const precedent = d.query("SELECT MAX(ts) AS ts FROM hl_releves WHERE compte=? AND ts<?").get(id, ts) as { ts: number | null };
    if (precedent.ts !== null) {
      d.query("UPDATE hl_releves SET fin=? WHERE compte=? AND ts=?").run(ts, id, precedent.ts);
      d.query("UPDATE hl_positions SET fin=? WHERE compte=? AND ts=?").run(ts, id, precedent.ts);
    }
    d.query("INSERT INTO hl_releves VALUES (?,?,?,?)").run(id, ts, fin, temps);
    if (!suivant.ts) {
      d.query("UPDATE hl_comptes SET dernier=?,prochain=?,echec=0 WHERE id=?").run(ts, ts + ATTENTE_COMPTE_MS, id);
    }
    const inserer = d.query("INSERT INTO hl_positions VALUES(?,?,?,?,?,?,?,?)");
    const periode = d.query(`INSERT INTO hl_periodes VALUES(?,?,?) ON CONFLICT(coin) DO UPDATE SET
      premiere=MIN(premiere,excluded.premiere), derniere=MAX(derniere,excluded.derniere)`);
    for (const p of positions) {
      inserer.run(id, ts, fin, p.coin, p.taille, p.usd, p.seuil, p.brut);
      periode.run(p.coin, ts, ts);
    }
    return positions.length;
  })();
}

/** Inscription volontaire des adresses des journées importées. Un nombre
 * négatif trie les comptes encore jamais tentés par date de présence
 * décroissante. Après lecture, même rotation que pour les autres files. */
export function inscrireComptesReservoir(d: Database): number {
  const positions = d.query(`INSERT INTO hl_comptes(adresse,flux,prochain)
    SELECT adresse,2,-MAX(jour) FROM hl_positions_reservoir GROUP BY adresse
    ON CONFLICT(adresse) DO UPDATE SET flux=2,
      prochain=CASE WHEN prochain<0 THEN excluded.prochain ELSE prochain END
    WHERE flux=3 OR (flux=2 AND prochain<0 AND prochain>excluded.prochain)`).run().changes;
  // La table des exécutions est facultative. Les comptes connus uniquement
  // via une liquidation sont moins prioritaires que les détenteurs de positions.
  if (!d.query("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='hl_archive_liquidations'").get()) {
    return positions;
  }
  const victimes = d.query(`INSERT INTO hl_comptes(adresse,flux,prochain)
    SELECT adresse,3,-MAX(temps) FROM hl_archive_liquidations WHERE adresse IS NOT NULL GROUP BY adresse
    ON CONFLICT(adresse) DO UPDATE SET prochain=excluded.prochain
    WHERE flux=3 AND prochain<0 AND prochain>excluded.prochain`).run().changes;
  return positions + victimes;
}

/** Chaque file non vide progresse même si de nouvelles adresses arrivent.
 * Le classement utilise les places libres. Pour les comptes connus uniquement
 * par une liquidation, on réserve une place tous les huit lots. */
export function prochainesLecturesHl(d: Database, now: number, numeroLot = 0): string[] {
  const q = d.query("SELECT adresse FROM hl_comptes WHERE flux=? AND prochain<=? ORDER BY prochain,id LIMIT 4");
  const file = (flux: number) => (q.all(flux, now) as { adresse: string }[]).map(r => r.adresse);
  const classement = file(0);
  const flux = file(1);
  const archive = file(2);
  const victimes = file(3);
  const placeVictime = numeroLot % 8 === 7 && victimes.length ? 1 : 0;
  const priorite = 4 - (flux.length ? 1 : 0) - (archive.length ? 1 : 0) - placeVictime;
  return [...classement.slice(0, priorite), ...flux.slice(0, 1), ...archive.slice(0, 1),
  ...victimes.slice(0, placeVictime), ...flux.slice(1), ...archive.slice(1), ...victimes.slice(placeVictime)].slice(0, 4);
}

export function cataloguePositionsHl(d: Database): { coin: string; premiere: number; derniere: number }[] {
  return d.query(`SELECT coin,MIN(premiere) AS premiere,MAX(derniere) AS derniere FROM (
    SELECT coin,premiere,derniere FROM hl_periodes UNION ALL SELECT coin,jour,jour FROM hl_jours_reservoir
  ) GROUP BY coin ORDER BY coin`).all() as { coin: string; premiere: number; derniere: number }[];
}

type Couverture = Pick<ArchivePositionsHl, "connues" | "lues" | "erreurs" | "premiere" | "derniere">;

function couvertureApi(d: Database, depuis: number, jusqua: number, adresse?: string): Couverture {
  const condition = adresse ? "WHERE adresse=?" : "";
  const args = adresse ? [adresse] : [];
  const comptes = d.query(`SELECT
    (SELECT COUNT(*) FROM hl_comptes ${condition}) AS connues,
    (SELECT COUNT(*) FROM hl_comptes WHERE echec=1 ${adresse ? "AND adresse=?" : ""}) AS erreurs`)
    .get(...args, ...args) as Pick<Couverture, "connues" | "erreurs">;
  const dates = d.query(`SELECT COUNT(*) AS lues,MIN(ts) AS premiere,MAX(ts) AS derniere FROM hl_releves
    WHERE fin>? AND ts BETWEEN ? AND ? ${adresse ? "AND compte=(SELECT id FROM hl_comptes WHERE adresse=?)" : ""}`)
    .get(jusqua, depuis, jusqua, ...args) as Pick<Couverture, "lues" | "premiere" | "derniere">;
  return { ...comptes, ...dates };
}

type Niveaux = ArchivePositionsHl["niveaux"];

/** Quantiles des prix distincts par sens. Les deux extrêmes sont isolés
 * pour qu'un seuil très éloigné ne déplace aucun autre groupe. Le centre
 * de chaque groupe est pondéré par le notionnel, les bornes sont observées. */
function regrouperNiveaux(lignes: Niveaux): Niveaux {
  if (lignes.length <= 500) return lignes;
  const resultat: Niveaux = [];
  for (const sens of ["long", "short"] as const) {
    // La requête SQL est ordonnée par prix, y compris après ce filtrage.
    const niveaux = lignes.filter(n => n.sens === sens);
    if (niveaux.length <= 250) {
      resultat.push(...niveaux);
      continue;
    }
    let debut = 0;
    for (let i = 0; i < 250; i++) {
      const fin = i === 249 ? niveaux.length : 1 + Math.floor(i * (niveaux.length - 2) / 248);
      const premier = niveaux[debut]!;
      const c = { ...premier, prixMin: premier.prix, prixMax: niveaux[fin - 1]!.prix };
      for (let j = debut + 1; j < fin; j++) {
        const n = niveaux[j]!;
        c.nombre += n.nombre;
        c.usd += n.usd;
        if (c.usd > 0) c.prix += (n.prix - c.prix) * (n.usd / c.usd);
      }
      resultat.push(c);
      debut = fin;
    }
  }
  return resultat;
}

/** Une requête ne mélange jamais les deux sources. Pour Reservoir, une
 * journée = une photographie indépendante, y compris si un compte disparaît.
 * Pour l'API, on ne retient que le dernier état LU par compte dans la plage. */
export function lireArchivePositions(
  d: Database, coin: string, depuis: number, jusqua: number, offset = 0, limite = 50,
  adresse?: string, sens?: SensArchiveHl, jourChoisi?: number,
): ArchivePositionsHl {
  const jours = (d.query("SELECT jour FROM hl_jours_reservoir WHERE coin=? ORDER BY jour").all(coin) as { jour: number }[]).map(r => r.jour);
  // L'heure des photos est inconnue. Une sélection automatique exige que
  // la fenêtre contienne la journée UTC entière, deux bornes incluses.
  const cible = jourChoisi ?? jours.filter(t => t >= depuis && t + 86_400_000 - 1 <= jusqua).at(-1);
  const compte = adresse?.toLowerCase();
  let couverture = jourChoisi !== undefined || coin.includes(":")
    ? { connues: 0, lues: 0, erreurs: 0, premiere: null, derniere: null } : couvertureApi(d, depuis, jusqua, compte);
  const jour = cible !== undefined && (jourChoisi !== undefined || (couverture.derniere ?? 0) < cible) ? cible : null;
  const reservoir = jour !== null;
  const source = reservoir ? "reservoir" : "api";
  const filtreAdresse = !compte ? "" : reservoir ? " AND adresse=?" : " AND compte=(SELECT id FROM hl_comptes WHERE adresse=?)";
  const params: (number | string)[] = [coin, ...(reservoir ? [jour] : [jusqua, depuis, jusqua])];
  if (compte) params.push(compte);
  const filtreSens = sens === "long" ? " AND taille>0" : sens === "short" ? " AND taille<0" : "";
  const origine = reservoir ? "hl_positions_reservoir WHERE coin=? AND jour=?" :
    "hl_positions WHERE coin=? AND fin>? AND ts BETWEEN ? AND ?";
  const clause = `FROM ${origine}${filtreAdresse}${filtreSens}`;
  if (reservoir) {
    const { n } = d.query(`SELECT COUNT(*) AS n FROM ${origine}${filtreAdresse}`).get(...params) as { n: number };
    couverture = { connues: n, lues: n, erreurs: 0, premiere: n ? jour : null, derniere: n ? jour : null };
  }
  const totaux = d.query(`SELECT COUNT(*) FILTER (WHERE taille>0) AS nbLong,COUNT(*) FILTER (WHERE taille<0) AS nbShort,
    TOTAL(usd) FILTER (WHERE taille>0) AS longUsd,TOTAL(usd) FILTER (WHERE taille<0) AS shortUsd,
    COUNT(*) FILTER (WHERE seuil IS NULL) AS sansSeuil ${clause}`).get(...params) as Pick<ArchivePositionsHl,
    "nbLong" | "nbShort" | "longUsd" | "shortUsd" | "sansSeuil">;
  const lignes = d.query(`SELECT seuil AS prix,CASE WHEN taille>0 THEN 'long' ELSE 'short' END AS sens,
    SUM(usd) AS usd,COUNT(*) AS nombre ${clause} AND seuil IS NOT NULL
    GROUP BY seuil,sens ORDER BY prix,sens`).all(...params) as Niveaux;
  const champs = reservoir ? "jour AS ts,adresse,entree,levier,NULL AS pnl" :
    "ts,(SELECT adresse FROM hl_comptes WHERE id=compte) AS adresse,brut";
  const brutes = d.query(`SELECT ${champs},taille,usd,seuil ${clause}
    ORDER BY usd DESC,${reservoir ? "adresse" : "compte"} LIMIT ? OFFSET ?`)
    .all(...params, limite, offset) as (PositionArchiveHl & { taille: number; brut?: string })[];
  const positions = brutes.map((ligne): PositionArchiveHl => {
    const p = ligne.brut ? JSON.parse(ligne.brut).position : null;
    return {
      source, ts: ligne.ts, adresse: ligne.adresse, sens: ligne.taille > 0 ? "long" : "short", quantite: Math.abs(ligne.taille),
      usd: ligne.usd, seuil: ligne.seuil, entree: p ? nombre(p.entryPx) : ligne.entree,
      levier: p ? nombre(p.leverage?.value) : ligne.levier, pnl: p ? nombre(p.unrealizedPnl) : null,
    };
  });
  return {
    ...couverture, ...totaux, actif: lireDrapeauHistorique(d), source, jours, jour, positions,
    niveaux: regrouperNiveaux(lignes), nbNiveaux: lignes.length,
  };
}

/** Tous les comptes publics, y compris sans métrique de performance. */
export function enregistrerClassementHl(d: Database, donnees: unknown, ts: number): void {
  const lignes = (donnees as { leaderboardRows?: unknown } | null)?.leaderboardRows;
  if (!Array.isArray(lignes)) return;
  const liste = lignes.filter(l => typeof l?.ethAddress === "string" && ADRESSE_HL.test(l.ethAddress));
  liste.sort((a, b) => (nombre(b.accountValue) ?? 0) - (nombre(a.accountValue) ?? 0));
  if (liste.length) ajouterAdressesHl(d, liste.map(l => l.ethAddress), ts);
}

export function suspendreRotationHl(d: Database, attente: string | null, maintenant: number): void {
  const delai = Number(attente) > 0 ? Number(attente) * 1000 : Date.parse(attente ?? "") - maintenant;
  const jusqua = maintenant + Math.max(60_000, Number.isFinite(delai) ? delai : 0);
  d.query(`INSERT INTO hl_rotation VALUES('pause',?)
    ON CONFLICT(cle) DO UPDATE SET ts=MAX(ts,excluded.ts)`).run(jusqua);
}
