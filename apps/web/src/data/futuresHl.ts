/**
 * Perpétuels du DEX principal Hyperliquid, en lecture seule et sans clé.
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
 * Formats des fills (y compris liquidation) et trades : API → WebSocket → Subscriptions.
 * Les positions et les exécutions sont publiques PAR COMPTE. L'échantillon de
 * recentTrades ne décrit ni le ratio long/short ni les liquidations du marché entier.
 */
export interface MarcheHl {
  coin: string;
  mark: number;
  /** Taux horaire, en fraction de l'unité. */
  funding: number | null;
  oiUsd: number | null;
  volume24hUsd: number | null;
  /** Variation du mark par rapport au prevDayPx, en points de pourcentage. */
  variation24hPct: number | null;
}

interface ExpositionHl {
  adresse: string;
  coin: string;
  sens: "long" | "short";
  /** Valeurs absolues, en actif de base et en USD respectivement. */
  quantite: number;
  notionnel: number;
}

export interface PositionHl extends ExpositionHl {
  entree: number | null;
  levier: number | null;
  /** Seuil courant communiqué par HL, distinct d'une liquidation exécutée. */
  liquidation: number | null;
  pnl: number | null;
}

interface ExecutionHl extends ExpositionHl {
  id: string;
  temps: number;
  prix: number;
}

export interface MouvementHl extends ExecutionHl {
  action: "ouverture" | "renfort" | "reduction" | "cloture";
  /** Seulement la partie effectivement liquidée du compte suivi. */
  liquidation: boolean;
}

/** L'adresse et le sens sont ceux de la position liquidée. */
export interface LiquidationHl extends ExecutionHl {
  /** Vrai si la seule exécution observée est celle de la contrepartie. */
  contrepartie: boolean;
}

export interface ActiviteHl {
  /** Fenêtre d'exécutions inclusive en ms. Les positions sont lues juste après. */
  debut: number;
  fin: number;
  adresses: string[];
  positions: PositionHl[];
  mouvements: MouvementHl[];
  /** Série séparée, une fois par trade, même si les deux comptes ont été lus. */
  liquidations: LiquidationHl[];
  /** Nombres de comptes lus avec succès, même s'ils n'ont aucune position/exécution. */
  nbPositionsLues: number;
  nbHistoriquesLus: number;
  /** Au moins une page a atteint la limite d'Hyperliquid ou des lignes ont été rejetées. */
  tronque: boolean;
  /** Collecte interrompue par le quota, les résultats déjà lus restent disponibles. */
  limite: boolean;
}

const HEURE = 3_600_000;
// Par IP : 1 200 poids/min dont 750 possibles pour LIQHL. À un relevé/min,
// 3 × (2 + 20 + 2 000/20) + marchés et trades ≈ 407 au maximum.
const NB_COMPTES = 3;
const MAX_FILLS = 2000;
let pauseJusqua = 0;

function erreurQuota() {
  return new Error(`Hyperliquid · quota atteint (429), réessayez dans ${Math.ceil((pauseJusqua - Date.now()) / 1000)} s.`);
}

async function info(corps: object, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted();
  if (Date.now() < pauseJusqua) throw erreurQuota();
  pauseJusqua = 0;
  const reponse = await fetch("https://api.hyperliquid.xyz/info", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corps),
    signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
  }).catch(() => {
    signal.throwIfAborted();
    throw new Error("Hyperliquid · connexion impossible ou délai dépassé.");
  });
  if (reponse.status === 429) {
    const attente = reponse.headers.get("retry-after");
    const secondes = Number(attente);
    const delai = secondes > 0 ? secondes * 1000 : Date.parse(attente ?? "") - Date.now();
    pauseJusqua = Math.max(pauseJusqua, Date.now() + (Number.isFinite(delai) && delai > 0 ? delai : 60_000));
    throw erreurQuota();
  }
  if (!reponse.ok) throw new Error(`Hyperliquid · erreur HTTP ${reponse.status}.`);
  const donnees: unknown = await reponse.json().catch(() => {
    signal.throwIfAborted();
    throw new Error("Hyperliquid · réponse incomplète ou illisible.");
  });
  signal.throwIfAborted();
  return donnees;
}

function objet(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function nombre(v: unknown): number | null {
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v)) v = Number(v);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function positif(v: unknown, zero = false): number | null {
  const n = nombre(v);
  return n !== null && (n > 0 || (zero && n === 0)) ? n : null;
}

function coinValide(v: unknown): v is string {
  return typeof v === "string" && /^[A-Za-z0-9]{1,32}$/.test(v);
}

/** Format public EVM uniquement, jamais de clé privée. */
export function adresseHlValide(v: unknown): v is string {
  return typeof v === "string" && /^0x[a-f0-9]{40}$/i.test(v);
}

/** Le collecteur local indexe les contrats sous leur base USDT, avec quelques alias ×1 000. */
export function symboleLocalHl(coin: string): string | null {
  if (/^k(PEPE|SHIB|BONK|FLOKI|LUNC)$/.test(coin)) return `1000${coin.slice(1)}USDT`;
  return /^[A-Z0-9]{2,10}$/.test(coin) && !/^1000(PEPE|SHIB|BONK|FLOKI|LUNC)$/.test(coin)
    ? `${coin}USDT` : null;
}

/** Marchés actifs avec mark valide. Conserve les noms natifs, par exemple kPEPE. */
export async function chargerMarchesHl(signal: AbortSignal): Promise<MarcheHl[]> {
  const brut = await info({ type: "metaAndAssetCtxs" }, signal);
  const univers = Array.isArray(brut) && objet(brut[0]) ? brut[0].universe : null;
  const contextes = Array.isArray(brut) ? brut[1] : null;
  if (!Array.isArray(univers) || !Array.isArray(contextes) || univers.length !== contextes.length) {
    throw new Error("Hyperliquid · liste des perpétuels incohérente.");
  }
  const marches: MarcheHl[] = [];
  univers.forEach((actif, i) => {
    const ctx = contextes[i];
    if (!objet(actif) || !coinValide(actif.name) || actif.isDelisted || !objet(ctx)) return;
    const mark = positif(ctx.markPx);
    if (mark === null) return;
    const precedent = positif(ctx.prevDayPx);
    const oi = positif(ctx.openInterest, true);
    marches.push({
      coin: actif.name, mark, funding: nombre(ctx.funding),
      oiUsd: oi === null ? null : nombre(mark * oi),
      volume24hUsd: positif(ctx.dayNtlVlm, true),
      variation24hPct: precedent === null ? null : nombre((mark / precedent - 1) * 100),
    });
  });
  if (!marches.length) throw new Error("Hyperliquid · aucun perpétuel exploitable.");
  return marches;
}

type Lecture = "activite" | "clotures";

function execution(v: Record<string, unknown>, coin: string, lecture: Lecture) {
  const { time, tid } = v;
  if (v.coin !== coin || typeof time !== "number" || !Number.isSafeInteger(time)
    || typeof tid !== "number" || !Number.isSafeInteger(tid) || tid < 0) return null;
  const prix = positif(v.px);
  const quantite = positif(v.sz);
  if (!prix || !quantite || !Number.isFinite(prix * quantite)) return null;
  // Une exécution se reconnaît par l’actif, le bloc et le tid. Conserver les
  // identifiants historiques de FUT pour les sélections et filtres existants.
  const id = lecture === "clotures" ? `${coin}:${time}:${tid}` : `${coin}:${tid}`;
  return { coin, temps: time, id, prix, quantite, notionnel: prix * quantite };
}

/** Classe acheteurs et vendeurs par notionnel observé, sans déduire leur position du trade. */
function echantillon(brut: unknown, coin: string, lecture: Lecture): string[] {
  if (!Array.isArray(brut)) throw new Error("Hyperliquid · transactions récentes indisponibles.");
  const volumes = new Map<string, number>();
  const vus = new Set<string>();
  for (const ligne of brut) {
    if (!objet(ligne) || !Array.isArray(ligne.users)) continue;
    const trade = execution(ligne, coin, lecture);
    if (!trade || vus.has(trade.id)) continue;
    vus.add(trade.id);
    const comptes = ligne.users.filter(adresseHlValide).map(u => u.toLowerCase());
    for (const adresse of new Set(comptes)) {
      volumes.set(adresse, (volumes.get(adresse) ?? 0) + trade.notionnel);
    }
  }
  if (brut.length && !volumes.size) throw new Error("Hyperliquid · aucune adresse exploitable dans les derniers échanges.");
  return [...volumes.keys()].sort((a, b) => volumes.get(b)! - volumes.get(a)!).slice(0, NB_COMPTES);
}

function positionsCompte(brut: unknown, coin: string, adresse: string): PositionHl[] {
  if (!objet(brut) || !Array.isArray(brut.assetPositions)) throw new Error("État du compte illisible.");
  for (const ligne of brut.assetPositions) {
    if (!objet(ligne) || !objet(ligne.position)) throw new Error("Position illisible.");
    const p = ligne.position;
    if (typeof p.coin !== "string" || !p.coin.trim()) throw new Error("Actif de position illisible.");
    if (p.coin !== coin) continue;
    const taille = nombre(p.szi);
    if (taille === 0) return [];
    const notionnel = positif(p.positionValue);
    if (taille === null || notionnel === null) throw new Error("Position incomplète.");
    return [{
      coin, adresse, sens: taille > 0 ? "long" : "short", quantite: Math.abs(taille), notionnel,
      entree: positif(p.entryPx), levier: objet(p.leverage) ? positif(p.leverage.value) : null,
      liquidation: positif(p.liquidationPx), pnl: nombre(p.unrealizedPnl),
    }];
  }
  return [];
}

/**
 * Un achat peut aussi fermer un short, puis ouvrir un long. Le champ dir est
 * destiné à l'affichage et peut décrire le liquidé même côté contrepartie.
 */
function ajouterHistorique(r: ActiviteHl, brut: unknown, coin: string, adresse: string,
  liquidations: Map<string, LiquidationHl>, compteUnique: boolean, lecture: Lecture): void {
  if (!Array.isArray(brut)) return;
  let lisible = brut.length === 0;
  // userFillsByTime : 2 000 lignes par page, 10 000 accessibles, tous actifs confondus.
  if (brut.length >= MAX_FILLS) r.tronque = true;
  const vus = new Set<string>();
  for (const ligne of brut) {
    if (!objet(ligne) || typeof ligne.coin !== "string") { r.tronque = true; continue; }
    if (ligne.coin !== coin) {
      if (ligne.coin.trim()) lisible = true;
      else if (lecture === "clotures") r.tronque = true;
      continue;
    }
    const f = execution(ligne, coin, lecture);
    const avant = nombre(ligne.startPosition);
    if (!f || avant === null || (ligne.side !== "A" && ligne.side !== "B")) { r.tronque = true; continue; }
    lisible = true;
    if (f.temps < r.debut || f.temps > r.fin || vus.has(f.id)) continue;
    vus.add(f.id);
    const sens = ligne.side === "B" ? "long" : "short";
    const oppose = sens === "long" ? "short" : "long";
    const reduit = avant !== 0 && (avant > 0) !== (sens === "long");
    const sortie = reduit ? Math.min(Math.abs(avant), f.quantite) : 0;
    const liquide = objet(ligne.liquidation) ? ligne.liquidation.liquidatedUser : null;
    const forcee = sortie > 0 && adresseHlValide(liquide) && liquide.toLowerCase() === adresse;

    if (lecture === "clotures") {
      // Le sens vient de la position initiale et du côté de l’exécution. Un
      // libellé de liquidation sans compte attribuable interdit une conclusion.
      if (!reduit || sortie < Math.abs(avant) || forcee) continue;
      const dir = typeof ligne.dir === "string" ? ligne.dir : "";
      const doute = (ligne.liquidation != null || /liquidat/i.test(dir)) && !adresseHlValide(liquide);
      if (doute || /\badl\b|de[\s-]*leverag/i.test(dir)) { r.tronque = true; continue; }
    }

    if (sortie > 0) {
      r.mouvements.push({
        ...f, id: `${f.id}:${adresse}:sortie`, adresse, sens: oppose, quantite: sortie, notionnel: f.prix * sortie,
        action: sortie === Math.abs(avant) ? "cloture" : "reduction", liquidation: forcee,
      });
    }
    if (lecture === "clotures") continue;
    const entree = f.quantite - sortie;
    if (entree > 0) {
      r.mouvements.push({
        ...f, id: `${f.id}:${adresse}:entree`, adresse, sens, quantite: entree, notionnel: f.prix * entree,
        action: avant === 0 || reduit ? "ouverture" : "renfort", liquidation: false,
      });
    }
    if (forcee) {
      liquidations.set(f.id, { ...f, adresse, sens: oppose, quantite: sortie, notionnel: f.prix * sortie, contrepartie: false });
    } else if (!compteUnique && adresseHlValide(liquide) && liquide.toLowerCase() !== adresse && !liquidations.has(f.id)) {
      // La contrepartie achète quand le long liquidé vend, et inversement.
      liquidations.set(f.id, { ...f, adresse: liquide.toLowerCase(), sens, contrepartie: true });
    }
  }
  if (lisible || lecture === "activite") r.nbHistoriquesLus++;
}

/**
 * Un relevé, sans abonnement ni persistance. Avec adresse, ne lit que ce compte et
 * ses propres liquidations. Sans adresse, inclut aussi celles vues côté contrepartie.
 * Chaque compte est traité séparément pour pouvoir s'arrêter dès un HTTP 429.
 */
export async function chargerActiviteHl(coin: string, signal: AbortSignal, adresse?: string): Promise<ActiviteHl> {
  return lireComptes(coin, signal, "activite", adresse);
}

/** Même échantillon public que FUT, sans les requêtes d’état des positions. */
export function chargerFermeturesHl(coin: string, signal: AbortSignal): Promise<ActiviteHl> {
  return lireComptes(coin, signal, "clotures");
}

async function lireComptes(coin: string, signal: AbortSignal, lecture: Lecture, adresse?: string): Promise<ActiviteHl> {
  if (!coinValide(coin)) throw new Error("Actif Hyperliquid invalide.");
  if (adresse !== undefined && !adresseHlValide(adresse)) throw new Error("Adresse publique invalide.");
  const adresses = adresse ? [adresse.toLowerCase()] : echantillon(await info({ type: "recentTrades", coin }, signal), coin, lecture);
  const fin = Date.now();
  const debut = fin - HEURE;
  const r: ActiviteHl = {
    debut, fin, adresses, positions: [], mouvements: [], liquidations: [],
    nbPositionsLues: 0, nbHistoriquesLus: 0, tronque: false, limite: false,
  };
  const liquidations = new Map<string, LiquidationHl>();
  for (const user of adresses) {
    const [etat, fills] = await Promise.allSettled([
      lecture === "activite" ? info({ type: "clearinghouseState", user }, signal).then(brut => positionsCompte(brut, coin, user)) : null,
      info({ type: "userFillsByTime", user, startTime: debut, endTime: fin, aggregateByTime: false }, signal),
    ]);
    signal.throwIfAborted();
    if (etat.status === "fulfilled" && etat.value) {
      r.positions.push(...etat.value);
      r.nbPositionsLues++;
    }
    if (fills.status === "fulfilled") ajouterHistorique(r, fills.value, coin, user, liquidations, !!adresse, lecture);
    if (Date.now() < pauseJusqua) { r.limite = true; break; }
  }
  if (adresses.length && !r.nbPositionsLues && !r.nbHistoriquesLus) {
    throw r.limite ? erreurQuota() : new Error("Hyperliquid · lecture des comptes impossible.");
  }
  r.positions.sort((a, b) => b.notionnel - a.notionnel);
  r.mouvements.sort((a, b) => b.temps - a.temps);
  r.liquidations = [...liquidations.values()].sort((a, b) => b.temps - a.temps);
  return r;
}
