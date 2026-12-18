/**
 * Fonctions de dessin canvas de la fenêtre « Options » (OMON) — extraites d'OptionsWindow.tsx.
 *
 * POURQUOI ce fichier : OptionsWindow atteignait sa dernière marge de lisibilité (revue finale
 * v1.2) ; les trois routines de tracé (smile IV, heatmap OI, term structure)
 * et leurs helpers/constantes propres vivent désormais ici. ZÉRO changement de comportement :
 * couper-coller à l'identique, signatures inchangées. Les constantes de padding et quelques helpers
 * (formatStrike, joursAvant, SurvolHeatmap) sont partagés avec les survols/JSX du
 * composant hôte : ils sont exportés puis réimportés par OptionsWindow (imports uni-directionnels —
 * ce module NE dépend PAS d'OptionsWindow, pour éviter tout cycle).
 */
import type { OptionPoint } from "../../data/deribit";
import type { PointTermIv } from "../../data/termIv";
import type { SegmentVolForward } from "../../data/volForward";
import { intensiteCellule, type GrilleOi } from "../../data/oiHeatmap";
import type { CelluleDeltaOi } from "../../data/deltaOiStrikes";
import { formatUsd } from "../../lib/format";
import { lireTokenCanvas, rgbaTokenCanvas } from "../../lib/canvasTokens";
import { indicesVisibles, valeurVersPixel, type Domaine } from "../../lib/domaineAxe";

const POLICE_CANVAS = "12px ui-sans-serif, system-ui, sans-serif";

/** Formatte un strike de façon compacte (ex. 78 000 → 78K ; 44,5 reste « 44.5 », distinct de 45). */
export function formatStrike(v: number): string {
  if (v >= 1000) return `${Number((v / 1000).toFixed(3))}K`;
  if (!Number.isInteger(v)) return String(Number(v.toFixed(2)));
  return v.toFixed(v < 10 ? 1 : 0);
}

// ─────────────────────────── Dessin du smile ───────────────────────────

// Marges du plot du smile — partagées avec le curseur du composant hôte (onSurvolSmile) pour
// que la conversion pixel↔strike du survol retombe EXACTEMENT sur la zone tracée par px(s).
export const SMILE_PAD_L = 52;
export const SMILE_PAD_R = 10;

/**
 * Dessine le smile IV (axe X = strike, axe Y = IV mark %). Calls et puts en deux séries
 * (ligne + points). Repères verticaux : prix du sous-jacent et max pain.
 */
export function dessinerSmile(
  canvas: HTMLCanvasElement,
  points: OptionPoint[],
  underlying: number,
  maxPain: number | null,
  domaine: Domaine,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const cssW = canvas.clientWidth || 380;
  const cssH = canvas.clientHeight || 200;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const padL = SMILE_PAD_L;
  const padR = SMILE_PAD_R;
  const padT = 38;
  const padB = 22;
  const plotW = Math.max(1, cssW - padL - padR);
  const plotH = Math.max(1, cssH - padT - padB);

  // Couleurs du thème (lues au dessin pour suivre le thème courant).
  const couleurDim = lireTokenCanvas("--text-dim", "#9ca3af");
  const couleurBordure = lireTokenCanvas("--border", "#262626");
  const couleurSerie3 = lireTokenCanvas("--serie-3", "#f59e0b");
  const couleurCall = lireTokenCanvas("--serie-1", "#a78bfa");
  const couleurPut = lireTokenCanvas("--serie-2", "#f9cb58");
  const couleurBg = lireTokenCanvas("--bg", "#0a0a0a");

  // Triées par strike croissant : contrat requis par indicesVisibles (fenêtre de zoom).
  const finiesTri = points
    .filter((p) => Number.isFinite(p.markIv) && p.markIv > 0)
    .sort((a, b) => a.strike - b.strike);
  if (finiesTri.length === 0) {
    ctx.fillStyle = couleurDim;
    ctx.font = POLICE_CANVAS;
    ctx.fillText("Volatilité indisponible", padL, padT + plotH / 2);
    return;
  }
  const { debut, fin } = indicesVisibles(finiesTri, (p) => p.strike, domaine);
  const finies = finiesTri.slice(debut, fin + 1);

  const ivs = finies.map((p) => p.markIv);
  let yMin = Math.min(...ivs);
  let yMax = Math.max(...ivs);
  if (yMax - yMin < 1) {
    const centre = (yMin + yMax) / 2;
    yMin = centre - 0.5;
    yMax = centre + 0.5;
  }
  const marge = (yMax - yMin) * 0.1;
  yMin = Math.max(0, yMin - marge);
  yMax += marge;

  const px = (s: number) => padL + valeurVersPixel(domaine, s, plotW);
  const py = (iv: number) => padT + (1 - (iv - yMin) / (yMax - yMin)) * plotH;

  // Grille + étiquettes Y (IV %).
  ctx.strokeStyle = couleurBordure;
  ctx.fillStyle = couleurDim;
  ctx.font = POLICE_CANVAS;
  ctx.lineWidth = 1;
  for (const val of [yMin, (yMin + yMax) / 2, yMax]) {
    const y = py(val);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(cssW - padR, y);
    ctx.stroke();
    ctx.fillText(`${val.toFixed(yMax - yMin < 4 ? 1 : 0)}%`, 2, y + 4);
  }
  // Étiquettes X (strike min / max du domaine visible).
  ctx.fillText(formatStrike(domaine.min), padL, cssH - 6);
  const txtMax = formatStrike(domaine.max);
  ctx.fillText(txtMax, cssW - padR - ctx.measureText(txtMax).width, cssH - 6);
  const pas = plotW > 380 ? 4 : 2;
  for (let i = 1; i < pas; i++) {
    const x = domaine.min + i * (domaine.max - domaine.min) / pas;
    const label = formatStrike(x);
    const largeur = ctx.measureText(label).width;
    if (largeur * 1.65 < plotW / pas) ctx.fillText(label, px(x) - largeur / 2, cssH - 6);
  }

  /**
   * Repère vertical (sous-jacent / max pain). Le trait pointillé démarre SOUS la bande
   * du libellé et un halo opaque (--bg) est peint derrière le texte : ainsi aucune
   * pointillée (la sienne ni la voisine) ne barre les glyphes (audit #6/#13). yLibelle
   * étage les deux libellés en hauteur quand ils sont proches en x.
   */
  const repere = (val: number, couleur: string, etiquette: string, yLibelle: number) => {
    if (!Number.isFinite(val) || val < domaine.min || val > domaine.max) return;
    const x = px(val);
    ctx.strokeStyle = couleur;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(x, yLibelle + 4);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
    const larg = ctx.measureText(etiquette).width;
    const lx = Math.min(x + 3, cssW - padR - larg);
    ctx.fillStyle = couleurBg;
    ctx.fillRect(lx - 2, yLibelle - 8, larg + 4, 12);
    ctx.fillStyle = couleur;
    ctx.fillText(etiquette, lx, yLibelle);
  };
  // Étager les libellés quand max pain et sous-jacent sont proches (sinon ils se chevauchent).
  const xSj = Number.isFinite(underlying) ? px(underlying) : NaN;
  const xMp = maxPain !== null && Number.isFinite(maxPain) ? px(maxPain) : NaN;
  const proches = Number.isFinite(xSj) && Number.isFinite(xMp) && Math.abs(xSj - xMp) < 120;
  repere(underlying, couleurDim, "Terme", 12);
  if (maxPain !== null) repere(maxPain, couleurSerie3, "Max pain", proches ? 28 : 12);

  /** Trace une série (calls ou puts) : ligne + points. */
  const tracer = (serie: OptionPoint[], couleur: string, pointille: boolean) => {
    const pts = serie
      .filter((p) => Number.isFinite(p.markIv) && p.markIv > 0)
      .sort((a, b) => a.strike - b.strike)
      .map((p) => ({ x: px(p.strike), y: py(p.markIv) }));
    if (pts.length === 0) return;
    ctx.strokeStyle = couleur;
    // À strike égal, les deux IV mark coïncident souvent. Conserver les
    // deux tracés perceptibles même quand les valeurs sont identiques.
    ctx.lineWidth = pointille ? 2 : 2.6;
    ctx.setLineDash(pointille ? [5, 5] : []);
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = couleur;
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, pointille ? 1.6 : 2.9, 0, Math.PI * 2);
      ctx.fill();
    }
  };
  tracer(finies.filter((p) => p.type === "call"), couleurCall, false);
  tracer(finies.filter((p) => p.type === "put"), couleurPut, true);
}

/**
 * Graduations Y dont l'étiquette reste lisible : prises dans l'ordre (priorité décroissante),
 * écartée toute valeur à moins de `ecartMinPx` d'une étiquette déjà retenue (police canvas 10 px).
 * Ne touche ni l'échelle ni les lignes de grille. PURE.
 */
export function graduationsLisibles(
  valeurs: readonly number[],
  py: (v: number) => number,
  ecartMinPx = 12,
): { valeur: number; y: number }[] {
  const retenues: { valeur: number; y: number }[] = [];
  for (const valeur of valeurs) {
    const y = py(valeur);
    if (retenues.every((g) => Math.abs(g.y - y) >= ecartMinPx)) retenues.push({ valeur, y });
  }
  return retenues;
}

// ─────────────────────────── Dessin de la heatmap OI strike × échéance ───────────────────────────

/** Cellule survolée (repérée par échéance + strike) — pilote l'infobulle et le liseré. */
export interface SurvolHeatmap {
  expiryMs: number;
  strike: number;
}

// Marges du plot de la heatmap — partagées entre le dessin (dessinerHeatmapOi) et l'inversion
// pixel→cellule du survol (onSurvolHeatmap) : même modèle que SMILE_PAD_L/R, pour que les deux
// retombent EXACTEMENT sur la même géométrie (sinon le tooltip dérive du tracé).
export const HEATMAP_PAD_L = 53;
export const HEATMAP_PAD_R = 10;
export const HEATMAP_PAD_T = 12;
export const HEATMAP_PAD_B = 22;

/**
 * Dessine la heatmap OI/GEX : axe X ordinal = échéances (triées), axe Y ordinal = strikes de la
 * bande utile (ordonnés DÉCROISSANT, strike haut en haut, spot au milieu). Chaque cellule est un
 * `fillRect` teinté par `intensiteCellule` — métriques OI et Volume : rampe neutre → `--accent` ;
 * métrique GEX : signe porté par la teinte `--up`/`--down`, intensité = |gex|. Métrique ΔOI : OI en
 * hausse `--accent`, en baisse `--ui-amber` (teintes non directionnelles : le ΔOI n'est pas signé),
 * intensité = |Δ| ; point au centre des cellules dont un instrument est nouveau. Marqueur ◆ du max
 * pain par colonne, ligne horizontale pointillée du spot. DPR et tokens du thème lus au dessin.
 * `deltaOi` (clé « échéance|strike ») n'est lu qu'en métrique ΔOI ; null = aucune référence.
 */
export function dessinerHeatmapOi(
  canvas: HTMLCanvasElement,
  grille: GrilleOi,
  bandeDesc: number[],
  metrique: "oi" | "gex" | "volume" | "doi",
  spot: number,
  survol: SurvolHeatmap | null,
  deltaOi: { cellules: ReadonlyMap<string, CelluleDeltaOi>; deltaAbsMax: number } | null = null,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const cssW = canvas.clientWidth || 380;
  const cssH = canvas.clientHeight || 300;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const padL = HEATMAP_PAD_L;
  const padR = HEATMAP_PAD_R;
  const padT = HEATMAP_PAD_T;
  const padB = HEATMAP_PAD_B;
  const plotW = Math.max(1, cssW - padL - padR);
  const plotH = Math.max(1, cssH - padT - padB);

  const couleurDim = lireTokenCanvas("--text-dim", "#9ca3af");
  ctx.font = POLICE_CANVAS;

  const echeances = grille.echeances;
  // bandeDesc arrive déjà triée décroissant (strike haut en haut) — hoistée dans le useMemo
  // du composant hôte, partagée avec onSurvolHeatmap.
  if (echeances.length === 0 || bandeDesc.length === 0) {
    ctx.fillStyle = couleurDim;
    ctx.font = POLICE_CANVAS;
    ctx.fillText("Pas d'open interest à afficher…", padL, padT + plotH / 2);
    return;
  }
  if (metrique === "doi" && deltaOi === null) {
    ctx.fillStyle = couleurDim;
    ctx.fillText("Référence ΔOI absente", padL, padT + plotH / 2);
    return;
  }

  const colW = plotW / echeances.length;
  const rowH = plotH / bandeDesc.length;
  const indexEcheance = new Map(echeances.map((e, i) => [e, i]));
  const indexBande = new Map(bandeDesc.map((s, i) => [s, i]));

  // ΔOI : cellules de la variation (mêmes axes que la grille courante ; un strike hors bande n'est
  // pas tracé mais reste dans le top 5). Point central = instrument nouveau (Δ = OI entier).
  if (metrique === "doi" && deltaOi !== null) {
    for (const c of deltaOi.cellules.values()) {
      const ci = indexEcheance.get(c.expiryMs);
      const ri = indexBande.get(c.strike);
      if (ci === undefined || ri === undefined || c.delta === null || c.delta === 0) continue;
      const intensite = intensiteCellule(Math.abs(c.delta), deltaOi.deltaAbsMax);
      if (intensite <= 0) continue;
      ctx.fillStyle = c.delta > 0
        ? rgbaTokenCanvas("--accent", 0.1 + 0.85 * intensite, "#38bdf8")
        : rgbaTokenCanvas("--ui-amber", 0.1 + 0.85 * intensite, "#f59e0b");
      ctx.fillRect(padL + ci * colW, padT + ri * rowH, colW - (colW > 4 ? 1 : 0), rowH - (rowH > 4 ? 1 : 0));
      if (c.nouveau) {
        ctx.fillStyle = couleurDim;
        ctx.beginPath();
        ctx.arc(padL + (ci + 0.5) * colW, padT + (ri + 0.5) * rowH, Math.max(1, Math.min(2, rowH / 4, colW / 4)), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const vMax =
    metrique === "oi" ? grille.oiMax : metrique === "gex" ? grille.gexAbsMax : grille.volumeMax;

  // Cellules teintées par intensité (métriques OI, |GEX| et Volume ; ΔOI tracé ci-dessus).
  for (const c of metrique === "doi" ? [] : grille.cellules) {
    const ci = indexEcheance.get(c.expiryMs);
    const ri = indexBande.get(c.strike);
    if (ci === undefined || ri === undefined) continue;
    const valeur = metrique === "oi" ? c.oiTotal : metrique === "gex" ? Math.abs(c.gex) : c.volume24h;
    const intensite = intensiteCellule(valeur, vMax);
    if (intensite <= 0) continue;
    const alpha = 0.1 + 0.85 * intensite; // plancher visible pour les petites tailles.
    // GEX : teinte selon le signe. OI et Volume : rampe accent.
    const token = metrique === "gex" ? (c.gex >= 0 ? "--up" : "--down") : "--accent";
    const repli = metrique === "gex" ? (c.gex >= 0 ? "#2dc08e" : "#f92855") : "#38bdf8";
    ctx.fillStyle = rgbaTokenCanvas(token, alpha, repli);
    ctx.fillRect(padL + ci * colW, padT + ri * rowH, colW - (colW > 4 ? 1 : 0), rowH - (rowH > 4 ? 1 : 0));
  }

  // Marqueur ◆ du max pain par colonne (strike de bande le plus proche du max pain de l'échéance).
  ctx.fillStyle = lireTokenCanvas("--text", "#eeeeee");
  ctx.strokeStyle = lireTokenCanvas("--bg", "#15171c");
  ctx.lineWidth = 1;
  for (let ci = 0; ci < echeances.length; ci++) {
    const exp = echeances[ci];
    if (exp === undefined) continue;
    const mp = grille.maxPainParEcheance.get(exp);
    if (mp === undefined || !Number.isFinite(mp)) continue;
    let ri = 0;
    let best = Infinity;
    for (let i = 0; i < bandeDesc.length; i++) {
      const s = bandeDesc[i];
      if (s === undefined) continue;
      const d = Math.abs(s - mp);
      if (d < best) {
        best = d;
        ri = i;
      }
    }
    const cx = padL + (ci + 0.5) * colW;
    const cy = padT + (ri + 0.5) * rowH;
    const r = Math.min(4, colW / 3, rowH / 2);
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r, cy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Ligne horizontale pointillée du spot (interpolée sur l'axe ordinal des strikes).
  if (Number.isFinite(spot)) {
    const premier = bandeDesc[0] ?? NaN;
    const dernier = bandeDesc[bandeDesc.length - 1] ?? NaN;
    let ySpot: number | null = null;
    if (spot >= premier) ySpot = padT + 0.5 * rowH;
    else if (spot <= dernier) ySpot = padT + (bandeDesc.length - 0.5) * rowH;
    else {
      for (let i = 0; i < bandeDesc.length - 1; i++) {
        const hi = bandeDesc[i];
        const lo = bandeDesc[i + 1];
        if (hi === undefined || lo === undefined) continue;
        if (spot <= hi && spot >= lo) {
          const frac = hi === lo ? 0 : (hi - spot) / (hi - lo);
          ySpot = padT + (i + 0.5) * rowH + frac * rowH;
          break;
        }
      }
    }
    if (ySpot !== null) {
      ctx.strokeStyle = couleurDim;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(padL, ySpot);
      ctx.lineTo(cssW - padR, ySpot);
      ctx.stroke();
      ctx.setLineDash([]);
      const y = Math.max(padT + 8, ySpot - 2);
      ctx.fillStyle = lireTokenCanvas("--bg", "#15171c");
      ctx.fillRect(cssW - padR - 37, y - 11, 37, 14);
      ctx.fillStyle = lireTokenCanvas("--text", "#eeeeee");
      ctx.fillText("Spot", cssW - padR - 33, y);
    }
  }

  // Liseré de la cellule survolée.
  if (survol) {
    const ci = indexEcheance.get(survol.expiryMs);
    const ri = indexBande.get(survol.strike);
    if (ci !== undefined && ri !== undefined) {
      ctx.strokeStyle = lireTokenCanvas("--text", "#eeeeee");
      ctx.lineWidth = 1.5;
      ctx.strokeRect(padL + ci * colW + 0.5, padT + ri * rowH + 0.5, colW - 1, rowH - 1);
    }
  }

  // Étiquettes Y (strikes) — sous-échantillonnées pour rester lisibles.
  ctx.fillStyle = couleurDim;
  const pasY = Math.max(1, Math.ceil(bandeDesc.length / 12));
  for (let i = 0; i < bandeDesc.length; i += pasY) {
    const s = bandeDesc[i];
    if (s === undefined) continue;
    ctx.fillText(formatStrike(s), 2, padT + (i + 0.5) * rowH + 3);
  }

  // Étiquettes X (échéances, jours restants) — sous-échantillonnées si les colonnes sont étroites.
  const pasX = Math.max(1, Math.ceil(42 / colW));
  for (let ci = 0; ci < echeances.length; ci += pasX) {
    const exp = echeances[ci];
    if (exp === undefined) continue;
    const txt = joursAvant(exp);
    const cx = padL + (ci + 0.5) * colW - ctx.measureText(txt).width / 2;
    ctx.fillText(txt, Math.max(padL, Math.min(cx, cssW - ctx.measureText(txt).width)), cssH - 6);
  }
}

// ─────────────────────────── Dessin de la term structure IV ───────────────────────────

// Marges du plot de la term structure — axe IV à gauche, axe RR25 à droite (d'où padR large) ;
// partagées entre le dessin (dessinerTermIv), l'inversion pixel→échéance du survol (onSurvolTermIv)
// et le positionnement de l'infobulle (leçon HEATMAP_PAD : même géométrie des deux côtés).
export const TERMIV_PAD_L = 52;
export const TERMIV_PAD_R = 48;
export const TERMIV_PAD_T = 14;
export const TERMIV_PAD_B = 22;

/**
 * Dessine la term structure IV : axe X ordinal = échéances (étiquettes « j »/« h » courtes),
 * ligne IV ATM (accent) sur l'échelle de gauche, ligne RR25 (segments/points up si ≥ 0, down
 * sinon) sur une échelle PROPRE à droite, ligne horizontale pointillée du DVOL (sur l'échelle IV,
 * libellée) et annotation de pente contango/backwardation (premier vs dernier point). DPR, tokens
 * lus au dessin. `survol` = index du point survolé (anneau d'emphase), ou null. `segments` = vols
 * forward entre échéances consécutives : trait pointillé (échelle IV) entre les deux points et
 * libellé court des événements ECO de la fenêtre ; rien pour les fenêtres masquées.
 */
export function dessinerTermIv(
  canvas: HTMLCanvasElement,
  points: PointTermIv[],
  dvol: number | null,
  survol: number | null,
  segments: readonly SegmentVolForward[] = [],
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const cssW = canvas.clientWidth || 380;
  const cssH = canvas.clientHeight || 200;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const padL = TERMIV_PAD_L;
  const padR = TERMIV_PAD_R;
  const padT = TERMIV_PAD_T;
  const padB = TERMIV_PAD_B;
  const plotW = Math.max(1, cssW - padL - padR);
  const plotH = Math.max(1, cssH - padT - padB);

  const couleurDim = lireTokenCanvas("--text-dim", "#9ca3af");
  const couleurBordure = lireTokenCanvas("--border", "#262626");
  const couleurAccent = lireTokenCanvas("--accent", "#38bdf8");
  const couleurUp = lireTokenCanvas("--up", "#2dc08e");
  const couleurDown = lireTokenCanvas("--down", "#f92855");
  const couleurBg = lireTokenCanvas("--bg", "#0a0a0a");
  const couleurSerie3 = lireTokenCanvas("--serie-3", "#f59e0b");

  ctx.font = POLICE_CANVAS;

  if (points.length === 0) {
    ctx.fillStyle = couleurDim;
    ctx.font = POLICE_CANVAS;
    ctx.fillText("Volatilité indisponible", padL, padT + plotH / 2);
    return;
  }

  // Échelle IV (gauche) : bornes = ATM de tous les points (toujours finies, garanties par
  // termStructureIv), ÉLARGIES au DVOL seulement si fini (sinon NaN empoisonnerait la plage).
  const ivs = points.map((p) => p.ivAtm);
  let ivMin = Math.min(...ivs);
  let ivMax = Math.max(...ivs);
  if (Number.isFinite(dvol)) {
    ivMin = Math.min(ivMin, dvol as number);
    ivMax = Math.max(ivMax, dvol as number);
  }
  // Élargie aux vols forward tracées (null = masquée ou incohérente, jamais tracée).
  for (const s of segments) {
    if (s.sigmaFwd === null) continue;
    ivMin = Math.min(ivMin, s.sigmaFwd);
    ivMax = Math.max(ivMax, s.sigmaFwd);
  }
  ivMax = Math.max(ivMax, ivMin + 1);
  const margeIv = (ivMax - ivMin) * 0.1;
  ivMin = Math.max(0, ivMin - margeIv);
  ivMax += margeIv;

  // Échelle RR25 (droite) : bornes sur les rr25 FINIS uniquement, 0 inclus (repère du signe).
  // Si AUCUN rr25 fini (chaîne illiquide/début de session), l'axe droit ne s'affiche pas.
  const rrs = points.map((p) => p.rr25).filter((v): v is number => Number.isFinite(v));
  const aRr25 = rrs.length > 0;
  let rrMin = 0;
  let rrMax = 0;
  if (aRr25) {
    rrMin = Math.min(0, ...rrs);
    rrMax = Math.max(0, ...rrs);
    rrMax = Math.max(rrMax, rrMin + 0.25);
    const margeRr = (rrMax - rrMin) * 0.1;
    rrMin -= margeRr;
    rrMax += margeRr;
  }

  const n = points.length;
  const colW = plotW / n;
  const px = (i: number) => padL + (i + 0.5) * colW;
  const pyIv = (v: number) => padT + (1 - (v - ivMin) / (ivMax - ivMin)) * plotH;
  const pyRr = (v: number) => padT + (1 - (v - rrMin) / (rrMax - rrMin)) * plotH;

  // Grille + étiquettes Y : IV (%) à gauche, RR25 (pts, signés) à droite aux mêmes 3 hauteurs.
  ctx.lineWidth = 1;
  const niveaux = [
    { frac: 0, iv: ivMax, rr: rrMax },
    { frac: 0.5, iv: (ivMin + ivMax) / 2, rr: (rrMin + rrMax) / 2 },
    { frac: 1, iv: ivMin, rr: rrMin },
  ];
  for (const niv of niveaux) {
    const y = padT + niv.frac * plotH;
    ctx.strokeStyle = couleurBordure;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(cssW - padR, y);
    ctx.stroke();
    ctx.fillStyle = couleurDim;
    ctx.fillText(`${niv.iv.toFixed(ivMax - ivMin < 4 ? 1 : 0)}%`, 4, y + 3);
    if (aRr25) {
      const txt = `${niv.rr >= 0 ? "+" : ""}${niv.rr.toFixed(1)}`;
      ctx.fillStyle = niv.rr >= 0 ? couleurUp : couleurDown;
      ctx.fillText(txt, cssW - padR + 3, y + 3);
    }
  }

  // Ligne horizontale pointillée du DVOL (sur l'échelle IV), libellée. Rien si DVOL non fini.
  if (Number.isFinite(dvol)) {
    const y = pyIv(dvol as number);
    ctx.strokeStyle = couleurDim;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(cssW - padR, y);
    ctx.stroke();
    ctx.setLineDash([]);
    const etiquette = `DVOL ${(dvol as number).toFixed(0)}%`;
    const larg = ctx.measureText(etiquette).width;
    const lx = padL + 4;
    ctx.fillStyle = couleurBg;
    ctx.fillRect(lx - 2, y - 10, larg + 4, 11);
    ctx.fillStyle = couleurDim;
    ctx.fillText(etiquette, lx, y - 2);
  }

  // Ligne RR25 (échelle droite) : segments et points colorés par le signe (up si ≥ 0, down sinon).
  // Les points null coupent la ligne (segment tracé seulement entre voisins finis consécutifs).
  if (aRr25) {
    for (let i = 0; i < n - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      if (!a || !b || a.rr25 === null || b.rr25 === null) continue;
      ctx.strokeStyle = a.rr25 >= 0 ? couleurUp : couleurDown;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(px(i), pyRr(a.rr25));
      ctx.lineTo(px(i + 1), pyRr(b.rr25));
      ctx.stroke();
    }
    for (let i = 0; i < n; i++) {
      const p = points[i];
      if (!p || p.rr25 === null) continue;
      ctx.fillStyle = p.rr25 >= 0 ? couleurUp : couleurDown;
      ctx.beginPath();
      ctx.arc(px(i), pyRr(p.rr25), 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Vols forward (échelle IV) : trait pointillé du point i au point i+1, et libellé court des
  // événements ECO de la fenêtre en haut du tracé (sous l'annotation de pente) s'il tient dans la
  // colonne, sinon simple repère. Fenêtres masquées (< 12 h) : rien.
  for (let i = 0; i < n - 1; i++) {
    const s = segments.find((seg) => seg.debutMs === points[i]?.expiryMs);
    if (!s || s.masque) continue;
    if (s.sigmaFwd !== null) {
      const y = pyIv(s.sigmaFwd);
      ctx.strokeStyle = couleurSerie3;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(px(i), y);
      ctx.lineTo(px(i + 1), y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (s.evenements.length > 0) {
      const milieu = (px(i) + px(i + 1)) / 2;
      const libelles = [...new Set(s.evenements.map((e) => e.libelle))];
      const premier = libelles[0] ?? "";
      const txt = libelles.length > 1 ? `${premier}+` : premier;
      const larg = ctx.measureText(txt).width;
      ctx.fillStyle = couleurSerie3;
      if (larg <= colW - 4) {
        ctx.fillText(txt, milieu - larg / 2, padT + 10);
      } else {
        ctx.fillRect(milieu - 1, padT + 2, 2, 6);
      }
    }
  }

  // Ligne IV ATM (échelle gauche, accent) : ligne pleine + points. Anneau d'emphase sur le survol.
  ctx.strokeStyle = couleurAccent;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(px(i), pyIv(p.ivAtm)) : ctx.lineTo(px(i), pyIv(p.ivAtm))));
  ctx.stroke();
  for (let i = 0; i < n; i++) {
    const p = points[i];
    if (!p) continue;
    ctx.fillStyle = couleurAccent;
    ctx.beginPath();
    ctx.arc(px(i), pyIv(p.ivAtm), 2.2, 0, Math.PI * 2);
    ctx.fill();
    if (survol === i) {
      ctx.strokeStyle = couleurAccent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px(i), pyIv(p.ivAtm), 4.5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Annotation de pente : premier vs dernier ATM (contango si l'IV monte avec l'échéance).
  if (n >= 2) {
    const premier = points[0]?.ivAtm ?? NaN;
    const dernier = points[n - 1]?.ivAtm ?? NaN;
    if (Number.isFinite(premier) && Number.isFinite(dernier)) {
      const txt = dernier === premier ? "Extrémités égales" : dernier > premier ? "IV plus haute à long terme" : "IV plus haute à court terme";
      ctx.fillStyle = couleurDim;
      if (ctx.measureText(txt).width <= plotW) ctx.fillText(txt, padL, padT - 2);
    }
  }

  // Étiquettes X (échéances) — sous-échantillonnées si les colonnes sont étroites.
  ctx.fillStyle = couleurDim;
  const pasX = Math.max(1, Math.ceil(42 / colW));
  for (let i = 0; i < n; i += pasX) {
    const p = points[i];
    if (!p) continue;
    const txt = joursAvant(p.expiryMs);
    const cx = px(i) - ctx.measureText(txt).width / 2;
    ctx.fillText(txt, Math.max(padL, Math.min(cx, cssW - padR - ctx.measureText(txt).width)), cssH - 6);
  }
}

// ─────────────────────────── Format utilitaire ───────────────────────────

export function joursAvant(expiryMs: number): string {
  const j = (expiryMs - Date.now()) / 86_400_000;
  if (j < 1) return `${(j * 24).toFixed(0)} h`;
  return `${j.toFixed(0)} j`;
}
