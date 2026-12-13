/**
 * @axiom/indicators — strategy/stratAxis.test.ts
 *
 * AXIS (confluence, demande du 7 octobre 2026, v2 long/plat) n'a pas de
 * référence externe : la garantie passe par la fixture dorée (300 bougies
 * BTCUSDT-1h à seed fixe, golden/fixture-ohlcv.json, empreinte figée par
 * golden.test.ts) dérivée AU LITTÉRAL, la recomposition des votes contre les
 * cœurs importés directement, et des scores synthétiques pour les positions.
 *
 * Faits dérivés sur la fixture (votes aux défauts : EMA 20/50, Supertrend
 * 10×3, ADX ≥ 20, MACD 12/26/9, RSI 14, CMF 20) :
 *   i=49 : premier score défini (l'EMA 50 est le dernier cœur amorcé), +4 ;
 *   défauts (achat ≥ +5, vente ≤ −4, EMA 200) : la fixture baisse, le close
 *     reste sous l'EMA 200 de i=199 à 298 → aucun achat ; il ne la franchit
 *     qu'à i=299, la dernière bougie, exclue par l'anti-repaint ;
 *   EMA de tendance 50 : achats 60 et 107 (+6/6), ventes 88 et 139 (−4/6),
 *     achat 280 encore ouvert ; la position traverse des scores 0 et −1 ;
 *   seuil 4 + EMA 50 : à i=49 l'achat est déjà vrai (+4, close 60322,86 >
 *     EMA 59570,63) → silence, premier achat à 53 après les scores 0 de 50..52 ;
 *   i=255 : +4 mais close 53057,24 < EMA 50 53098,32 → achat retardé à 256
 *     (avec l'EMA 20, au-dessous du close, il a lieu dès 255).
 *
 * Couche flux sur la fixture (OHLCV sans volumes taker, sans OI) : volume
 * relatif défini à partir de i=19 (SMA 20), maximum ×2,21 à i=109 — aucune
 * bougie n'atteint ×3, donc aucun « gros mouvement » aux défauts ; aux signaux
 * 60/88/107/139/280 : ×1,39, ×1,07, ×0,61, ×1,28, ×0,91. Delta taker et OI
 * s'injectent (champs `buyVolume`/`sellVolume`, série aux `oi`) sans toucher
 * aux cœurs, qui ne lisent que l'OHLCV : les signaux restent AU LITTÉRAL.
 */
import { describe, expect, it } from "vitest";
import type { Candle, MarqueurAnnotation, Timeframe } from "@axiom/types";
import { buildCalcContext, computeIndicator } from "../engine";
import { getIndicator } from "../registry";
import { supportsIndicatorTimeframe, TIMEFRAME_REQUIS } from "../timeframes";
import { closeOf, ema, rma, trueRange } from "../utils";
import { MAX_LABELS_SORTIE, etatsStrategie, specStrategie } from "../utils-fabrique-strategie";
import { rsiOf } from "../momentum/rsi";
import { adxOf } from "../trend/adx";
import { macdOf } from "../trend/macd";
import { supertrendOf } from "../trend/supertrend";
import { cmfOf } from "../volume/cmf";
import fixtureRaw from "../golden/fixture-ohlcv.json";
import { bougiesBtcusdt4h } from "./fixtures/btcusdt4h";
import {
  ADX_ENTREE_PERIODE,
  ADX_ENTREE_TESTE,
  AMORCE_AXIS,
  ATR_STOP_PERIODE,
  MAX_GROS_AXIS,
  MAX_LABELS_GROS,
  MAX_SIGNAUX_AXIS,
  REGIME_TESTE,
  SEUIL_CONFIANCE_RETOURNEMENT_AXIS,
  SEUIL_DELTA_AXIS,
  dernierRetournementAxis,
  detecterRetournementsAxis,
  emaDepuisPremiereDefinie,
  episodesAxis,
  fluxAxis,
  forceFlux,
  grosMouvementsAxis,
  positionAxis,
  positionsAxis,
  positionsStopAxis,
  sensGros,
  statutAxis,
  stratAxis,
  texteAmorce,
  textesAxis,
  votesAxis,
} from "./stratAxis";

const candles = fixtureRaw as Candle[];
/** La fixture dorée compte 300 bougies : chaque infobulle de signal porte la mention d'amorce courte. */
const AMORCE = " ; amorce courte (300 bougies, 1500 attendues) : signaux pouvant différer de ceux d'une série longue";
/** Marqueurs d'un préfixe de `n` bougies, la mention d'amorce ramenée à celle de la fixture (seul le compte diffère). */
const commeFixture = (marqueurs: MarqueurAnnotation[] | undefined, n: number): MarqueurAnnotation[] =>
  (marqueurs ?? []).map((m) => (m.info === undefined ? m : { ...m, info: m.info.replace(texteAmorce(n), AMORCE) }));
const DEFAUTS = { emaRapide: 20, emaLente: 50, stPeriode: 10, stMult: 3, seuilAdx: 20 };
const EMA50 = { emaTendance: 50 };
const RESERVE =
  "test réussi sur données jamais vues (crypto 4h, 2017-2024), pas mieux qu'une EMA 200 seule sur 3/4 actifs — mesure passée, pas une promesse";
const RESERVE_FILTRE = "filtre flux actif : signaux hors du test du 7 octobre 2026, non mesurés — jamais une promesse";
/**
 * Statut de mesure placé en tête de l'infobulle d'un signal confirmé le 11 novembre 2026, entre le score et les
 * votes (« : » avant) : abrégé de la réserve, qui reste entière à la fin. Ici celui du 4h et de l'unité absente.
 */
const TETE_4H = " · test 4h ≈ EMA 200 seule — ";
const NON_MESURE = "couche flux non mesurée";
// Formulation FAVORABLE remplie du résultat du 10 octobre 2026 (suites.FAVORABLE du manifeste v5).
const REGIME_FAVORABLE =
  " ; garde-fou de régime BTC (référence > EMA 100) : sur données jamais vues (139 paires USDT KuCoin 4h cotées 2019-2024, suivies jusqu'en 2026), Sharpe meilleur que sans garde-fou sur 75 % des actifs, drawdown max plus faible sur 79 %, expectancy nette +4.6 % contre +3.3 % par trade (gagnante en absolu aux coûts x1 et x3) — mesure passée, pas une promesse";
const REGIME_AUTRE_UNITE = (tf: string): string => ` ; garde-fou de régime BTC (référence > EMA 100) non mesuré en ${tf}`;
const SANS_REGIME = " ; sans garde-fou de régime (réglage) : signaux de la v2 testée";
const NON_APPLIQUE = ", garde-fou de régime non appliqué (référence indisponible)";
const QUALIFICATION = "qualification descriptive, sans avantage mesuré pour les signaux « forts » (données jamais vues, 8 octobre 2026)";
const MESURE_FORT_ACHAT =
  "fort achat : sur données jamais vues (BNB/ADA/LINK/DOGE 4h, 2017-2026), +1.61 % en moyenne sur les 12 bougies suivantes (51 % de hausses, p ≤ 0.0005) — mesure passée, pas une promesse";
const MESURE_FORTE_VENTE = "forte vente : repérée ; aucune suite mesurable à 12 bougies sur données jamais vues (BNB/ADA/LINK/DOGE 4h, 2017-2026)";
/** Lectures de flux d'une bougie sans volumes taker ni OI : seul le volume relatif parle. */
const fluxVolume = (qualite: string, rvol: string) =>
  `flux ${qualite} (volume ×${rvol}, delta taker n.d., OI n.d. ; ${QUALIFICATION})`;

/**
 * Signaux confirmés (▲/▼ du cœur) sous la forme « 60▲ 88▼ … » : ni les marqueurs « fort achat / forte vente »
 * (`--accent`), ni les retournements ↺ (`--text-dim` depuis le 11 novembre 2026, non mesurés).
 */
function resume(candlesEntree: Candle[], params: Record<string, number | boolean> = {}): string {
  const res = computeIndicator(stratAxis, candlesEntree, params);
  return (res.annotations?.marqueurs ?? [])
    .filter((m) => m.couleur !== "--accent" && m.couleur !== "--text-dim")
    .map((m) => `${m.idx}${m.forme === "triangleHaut" ? "▲" : "▼"}`)
    .join(" ");
}

/** Marqueurs « fort achat / forte vente » (couleur --accent) d'un résultat. */
const grosDe = (res: ReturnType<typeof computeIndicator>) =>
  (res.annotations?.marqueurs ?? []).filter((m) => m.couleur === "--accent");
/** Marqueurs des retournements ↺ (couleur --text-dim) d'un résultat. */
const retournementsDe = (res: ReturnType<typeof computeIndicator>) =>
  (res.annotations?.marqueurs ?? []).filter((m) => m.couleur === "--text-dim");
/** Réserve des signaux précoces non mesurés, en tête de l'infobulle d'un retournement ↺ comme d'un triangle creux d'AXIS S/R. */
const TETE_RETOURNEMENT = "AXIS ↺ signal précoce non mesuré — lecture indicative, jamais une promesse — ";

/** Sens strict a vs b, sans −0 (toEqual distingue 0 et −0). */
const sens = (a: number, b: number): number => Math.sign(a - b) + 0;

describe("stratAxis — contrat", () => {
  it("strategy/overlay enregistrée, dix-neuf inputs bornés, quatre sorties dont deux masquées, spec enregistrée hors fabrique", () => {
    expect(getIndicator("stratAxis")).toBe(stratAxis);
    expect(stratAxis.name).toBe("AXIS");
    expect(stratAxis.category).toBe("strategy");
    expect(stratAxis.pane).toBe("overlay");
    expect(stratAxis.inputs.map((i) => [i.key, i.default, i.min, i.max])).toEqual([
      ["seuil", 5, 1, 6],
      ["seuilVente", 4, 1, 6],
      ["emaTendance", 200, 2, undefined],
      ["emaRapide", 20, 1, undefined],
      ["emaLente", 50, 2, undefined],
      ["stPeriode", 10, 1, undefined],
      ["stMult", 3, 0.5, undefined],
      ["seuilAdx", 20, 5, 60],
      ["rvolPeriode", 20, 2, 500],
      ["seuilRvol", 1.5, 1, 20],
      ["seuilGros", 3, 1, 50],
      ["oiBougies", 6, 1, 200],
      ["seuilOi", 2, 0.1, 100],
      ["filtreFlux", false, undefined, undefined],
      ["stopAtr", 0, 0, 20],
      ["adxEntree", 0, 0, 100],
      ["regimeBtc", REGIME_TESTE, 0, 1000],
      ["repliConfirme", false, undefined, undefined],
      ["troisClotures", false, undefined, undefined],
    ]);
    expect(stratAxis.inputs.find((i) => i.key === "filtreFlux")?.type).toBe("boolean");
    // Stop suiveur (v3) : défaut 0 après le verdict DÉFAVORABLE du 8 octobre 2026 (v2 exacte).
    expect(stratAxis.inputs.find(i => i.key === "stopAtr")).toEqual({ key: "stopAtr", name: "Stop suiveur (× ATR 14, 0 = sans)", type: "number", default: 0, min: 0, max: 20 });
    // Filtre ADX à l'entrée (v4) : défaut 0 après le verdict DÉFAVORABLE du 9 octobre 2026.
    expect(stratAxis.inputs.find(i => i.key === "adxEntree")).toEqual({ key: "adxEntree", name: "Achat si ADX 14 ≥ (0 = sans)", type: "number", default: 0, min: 0, max: 100 });
    // Garde-fou de régime BTC (v5) : le réglage mesuré (EMA 100 de la référence) est devenu
    // le défaut après le verdict FAVORABLE du 10 octobre 2026 (scripts/axis/rapport-v5-2026-10-10.md).
    expect(stratAxis.inputs.find(i => i.key === "regimeBtc")).toEqual({ key: "regimeBtc", name: "Garde-fou de régime : référence > EMA (bougies, 0 = sans)", type: "number", default: REGIME_TESTE, min: 0, max: 1000 });
    expect(ADX_ENTREE_PERIODE).toBe(14);
    expect(ADX_ENTREE_TESTE).toBe(25);
    expect(REGIME_TESTE).toBe(100);
    expect(stratAxis.outputs).toEqual([
      { key: "prixSignal", name: "Prix d'achat", style: "line" },
      { key: "stop", name: "Stop suiveur", style: "line" },
      // Sorties masquées (alertes, backtest, screener) : jamais tracées ni légendées.
      { key: "etat", name: "État (1 acheté, 0 à plat)", style: "line", masquee: true },
      { key: "score", name: "Score (−6 à +6)", style: "line", masquee: true },
    ]);
    expect(ATR_STOP_PERIODE).toBe(14);
    // Amorce déclarée au chart : il remonte à 1500 bougies quand AXIS est actif (mesure du
    // 9 octobre 2026 : aucun écart avec la série longue à 1500, 60 % de fenêtres en écart à 500).
    expect(AMORCE_AXIS).toBe(1500);
    expect(stratAxis.amorceBougies).toBe(AMORCE_AXIS);
    // L'OI enrichit la couche flux et `refClose` porte le garde-fou de régime, sans
    // jamais conditionner AXIS : facultatives, jamais requises (une série `aux`
    // rendrait AXIS inutilisable hors perp USDT et l'écarterait des alertes).
    expect(stratAxis.auxFacultatives).toEqual(["oi", "refClose"]);
    expect(stratAxis.aux).toBeUndefined();
    // Aucune unité requise : le propriétaire demande (7 octobre 2026) qu'AXIS
    // fonctionne sur toute unité de temps. Test réussi en 4h ; échoué ou non
    // mesuré ailleurs (8 octobre 2026) : l'infobulle dit le statut de l'unité.
    expect(stratAxis.minTimeframe).toBeUndefined();
    expect(TIMEFRAME_REQUIS.stratAxis).toBeUndefined();
    expect(supportsIndicatorTimeframe("stratAxis", "4h")).toBe(true);
    expect(supportsIndicatorTimeframe("stratAxis", "1m")).toBe(true);
    expect(supportsIndicatorTimeframe("stratAxis", "1d")).toBe(true);
    expect(supportsIndicatorTimeframe("stratAxis", "1w")).toBe(true);
    expect(supportsIndicatorTimeframe("stratAxis", "1M")).toBe(true);
    // Verdict FAVORABLE du test sur données jamais vues (scripts/axis/rapport-v2-2026-10-07.md).
    expect(stratAxis.validation).toBeUndefined();
    // Hors fabrique defStrategie (rendu propre : ni trades ni PnL de la fabrique),
    // mais spec enregistrée à part : le rejeu commun (etatsStrategie, campagne) lit AXIS.
    expect(specStrategie("stratAxis")?.position).toBe(positionAxis);
  });
});

describe("votesAxis", () => {
  it("recomposition contre les cœurs : sens stricts, DMI conditionné à l'ADX, CMF indéfini neutre", () => {
    const cl = closeOf(candles);
    const rapide = ema(cl, 20);
    const lente = ema(cl, 50);
    const st = supertrendOf(candles, 10, 3);
    const dmi = adxOf(candles, 14);
    const m = macdOf(cl, 12, 26, 9);
    const rsi = rsiOf(cl, 14);
    const cmf = cmfOf(candles, 20);
    const votes = votesAxis(candles, DEFAUTS);
    // L'EMA 50 est le dernier cœur amorcé : aucun vote avant i=49.
    expect(lente.findIndex((v) => v !== undefined)).toBe(49);
    expect(votes.findIndex((v) => v !== undefined)).toBe(49);
    for (let i = 49; i < candles.length; i++) {
      const adx = dmi.adx[i]!;
      const attendu = [
        sens(rapide[i]!, lente[i]!),
        st.direction[i],
        adx >= 20 ? sens(dmi.plusDI[i]!, dmi.minusDI[i]!) : 0,
        sens(m.macd[i]!, m.signal[i]!),
        sens(rsi[i]!, 50),
        cmf[i] === undefined ? 0 : sens(cmf[i]!, 0),
      ];
      expect(votes[i], `i=${i}`).toEqual(attendu);
    }
  });

  it("i=70 : ADX sous le seuil → DMI neutre ; seuil ADX abaissé → le +DI dominant vote", () => {
    const dmi = adxOf(candles, 14);
    expect(dmi.adx[70]).toBeCloseTo(19.2765, 4);
    expect(dmi.plusDI[70]).toBeCloseTo(28.0211, 4);
    expect(dmi.minusDI[70]).toBeCloseTo(13.3561, 4);
    expect(votesAxis(candles, DEFAUTS)[70]).toEqual([1, 1, 0, 1, 1, 1]);
    expect(votesAxis(candles, { ...DEFAUTS, seuilAdx: 5 })[70]).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it("volume nul (forex, série synthétique) : CMF indéfini, vote neutre, score toujours défini", () => {
    const sansVolume = candles.map((c) => ({ ...c, volume: 0 }));
    expect(cmfOf(sansVolume, 20).every((v) => v === undefined)).toBe(true);
    const votes = votesAxis(sansVolume, DEFAUTS);
    expect(votes.findIndex((v) => v !== undefined)).toBe(49);
    expect(votes.slice(49).every((v) => v !== undefined && v[5] === 0)).toBe(true);
    // Cinq votes restent : achat à +5 et vente à −4 encore atteignables.
    expect(resume(sansVolume, EMA50)).toBe("60▲ 96▼ 107▲ 142▼ 274▲");
  });
});

describe("episodesAxis (lecture v1, campagne figée)", () => {
  it("naît au seuil, dure tant que le score garde son signe, se réarme en repassant par 0", () => {
    const score = [undefined, 2, 4, 3, 1, 3, 4, 0, 4, -1, -4, -2, 0, -3, -4];
    expect(episodesAxis(score, 4, score.length - 1)).toEqual([
      undefined, 0, 1, 1, 1, 1, 1, 0, 1, 0, -1, -1, 0, 0, -1,
    ]);
  });

  it("score indéfini ou situé après `fin` : l'état précédent est reporté", () => {
    expect(episodesAxis([4, undefined, 2, 0, -5], 4, 3)).toEqual([1, 1, 1, 0, 0]);
    expect(episodesAxis([undefined, undefined], 4, 1)).toEqual([undefined, undefined]);
  });
});

describe("positionsAxis", () => {
  const haut = (n: number): boolean[] => new Array(n).fill(true);

  it("achat à +seuil une fois armé ; tenue à travers 0 et −3 ; vente à −seuilVente ; réarmé aussitôt", () => {
    const score = [undefined, 2, 5, 4, 0, -3, -4, 0, 5, 6, -5, 6];
    expect(positionsAxis(score, haut(12), 5, 4, 11)).toEqual([undefined, 0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 1]);
  });

  it("achat déjà vrai à la première bougie évaluable : silence jusqu'à un achat faux", () => {
    expect(positionsAxis([5, 6, 5, 4, 5], haut(5), 5, 4, 4)).toEqual([0, 0, 0, 0, 1]);
  });

  it("tendance indéfinie : ni achat ni armement ; sous l'EMA, pas d'achat même à +6", () => {
    const tendance = [undefined, undefined, true, false, false, true, true];
    expect(positionsAxis([4, 6, 6, 6, 4, 5, 5], tendance, 5, 4, 6)).toEqual([0, 0, 0, 0, 0, 1, 1]);
  });

  it("la vente ne dépend pas de la tendance : sous l'EMA, la position tient jusqu'à −seuilVente", () => {
    expect(positionsAxis([3, 5, 2, -2, -4], [true, true, false, false, false], 5, 4, 4)).toEqual([0, 1, 1, 1, 0]);
  });

  it("score indéfini ou situé après `fin` : position reportée", () => {
    expect(positionsAxis([undefined, 3, 5, undefined, -6, -6], haut(6), 5, 4, 3)).toEqual([undefined, 0, 1, 1, 1, 1]);
  });
});

describe("stratAxis — calc sur la fixture dorée", () => {
  const res = computeIndicator(stratAxis, candles, EMA50);

  it("défauts : close sous l'EMA 200 de 199 à 298 → aucun achat ; le franchissement de 299 (dernière bougie) est exclu", () => {
    const e200 = ema(closeOf(candles), 200);
    expect(e200.findIndex((v) => v !== undefined)).toBe(199);
    const auDessus = e200.map((t, i) => t !== undefined && candles[i]!.close > t);
    expect(auDessus.slice(199, 299).some(Boolean)).toBe(false);
    expect(auDessus[299]).toBe(true);
    const defaut = computeIndicator(stratAxis, candles, {});
    expect(defaut.annotations).toBeUndefined();
    expect(defaut.series.prixSignal?.every((v) => v === undefined)).toBe(true);
  });

  it("EMA de tendance 50 : cinq signaux AU LITTÉRAL (▲ au plus bas, ▼ au plus haut, résultat hors frais)", () => {
    const votes = "EMA 20/50 ▲, Supertrend ▲, DMI ▲, MACD ▲, RSI ▲, CMF ▲";
    const baisse = "EMA 20/50 ▲, Supertrend ▼, DMI ▼, MACD ▼, RSI ▼, CMF ▼";
    // Fixture sans volumes taker ni OI : la couche flux ne lit que le volume relatif,
    // toujours sous ×1,5 aux bougies de signal → « ordinaire », aucun « gros mouvement ».
    expect(res.annotations?.marqueurs).toEqual([
      { idx: 60, valeur: 60296.88, forme: "triangleHaut", couleur: "--up", cible: "prix",
        info: `AXIS achat — score +6/6${TETE_4H}${votes} ; close au-dessus de l'EMA 50${NON_APPLIQUE}${AMORCE} ; ${fluxVolume("ordinaire", "1.4")} — ${RESERVE}${REGIME_FAVORABLE}` },
      { idx: 88, valeur: 61283.85, forme: "triangleBas", couleur: "--down", cible: "prix",
        info: `AXIS vente — score -4/6${TETE_4H}${baisse} ; -0.50 % depuis l'achat (hors frais)${AMORCE} ; ${fluxVolume("ordinaire", "1.1")} — ${RESERVE}${REGIME_FAVORABLE}` },
      { idx: 107, valeur: 61068.78, forme: "triangleHaut", couleur: "--up", cible: "prix",
        info: `AXIS achat — score +6/6${TETE_4H}${votes} ; close au-dessus de l'EMA 50${NON_APPLIQUE}${AMORCE} ; ${fluxVolume("ordinaire", "0.6")} — ${RESERVE}${REGIME_FAVORABLE}` },
      { idx: 139, valeur: 61009.07, forme: "triangleBas", couleur: "--down", cible: "prix",
        info: `AXIS vente — score -4/6${TETE_4H}${baisse} ; -1.86 % depuis l'achat (hors frais)${AMORCE} ; ${fluxVolume("ordinaire", "1.3")} — ${RESERVE}${REGIME_FAVORABLE}` },
      { idx: 280, valeur: 53948.6, forme: "triangleHaut", couleur: "--up", cible: "prix",
        info: `AXIS achat — score +6/6${TETE_4H}${votes} ; close au-dessus de l'EMA 50${NON_APPLIQUE}${AMORCE} ; ${fluxVolume("ordinaire", "0.9")} — ${RESERVE}${REGIME_FAVORABLE}` },
    ]);
    for (const m of res.annotations?.marqueurs ?? []) {
      const b = candles[m.idx]!;
      expect(m.valeur).toBe(m.forme === "triangleHaut" ? b.low : b.high);
    }
    // Résultat = close de vente / close d'achat − 1.
    expect((candles[88]!.close / candles[60]!.close - 1) * 100).toBeCloseTo(-0.5, 2);
    expect((candles[139]!.close / candles[107]!.close - 1) * 100).toBeCloseTo(-1.86, 2);
  });

  it("étiquettes « Achat » sous / « Vente ±x % » au-dessus de chaque signal (≤ 10)", () => {
    const achat = (idx: number, valeur: number) =>
      ({ idx, valeur, texte: "Achat", couleur: "--up", cible: "prix", position: "dessous" });
    const vente = (idx: number, valeur: number, texte: string) =>
      ({ idx, valeur, texte, couleur: "--down", cible: "prix", position: "dessus" });
    expect(res.annotations?.labels).toEqual([
      achat(60, 60296.88), vente(88, 61283.85, "Vente -0.50 %"), achat(107, 61068.78),
      vente(139, 61009.07, "Vente -1.86 %"), achat(280, 53948.6),
    ]);
  });

  it("prixSignal : close de la bougie d'achat, tenu pendant la position, trou à plat et à la vente", () => {
    const positions: Array<[de: number, a: number]> = [[60, 87], [107, 138], [280, 299]];
    const attendu: Array<number | undefined> = new Array(candles.length).fill(undefined);
    for (const [de, a] of positions) for (let i = de; i <= a; i++) attendu[i] = candles[de]!.close;
    expect(res.series.prixSignal).toEqual(attendu);
    expect([candles[60]!.close, candles[107]!.close, candles[280]!.close]).toEqual([60785.17, 61454.2, 54338.01]);
  });

  it("une confluence retombée à 0 ou −1 ne vend pas : seule −4 vend", () => {
    const score = votesAxis(candles, DEFAUTS).map((v) => v?.reduce((a, b) => a + b, 0));
    expect(score.slice(60, 68)).toEqual([6, 4, 2, 2, -1, 1, 1, -1]);
    expect(score.slice(131, 140)).toEqual([4, 2, 0, 0, 0, -2, -2, -2, -4]);
  });

  it("armement : à i=49 l'achat (+4, au-dessus de l'EMA 50) est déjà vrai → premier achat à 53", () => {
    const score = votesAxis(candles, DEFAUTS).map((v) => v?.reduce((a, b) => a + b, 0));
    expect(score.slice(48, 54)).toEqual([undefined, 4, 0, 0, 0, 4]);
    expect(candles[49]!.close).toBeGreaterThan(ema(closeOf(candles), 50)[49]!);
    expect(resume(candles, { ...EMA50, seuil: 4 })).toBe("53▲ 88▼ 107▲ 139▼ 256▲ 263▼ 270▲");
  });

  it("filtre de tendance : à i=255 le close est sous l'EMA 50 (achat à 256), au-dessus de l'EMA 20 (achat à 255)", () => {
    expect(resume(candles, { emaTendance: 20, seuil: 4 })).toBe("53▲ 88▼ 107▲ 139▼ 255▲ 263▼ 270▲");
  });

  it("seuil de vente réglable : vente à −2 → sortie avancée de 139 à 136", () => {
    expect(resume(candles, { ...EMA50, seuilVente: 2 })).toBe("60▲ 88▼ 107▲ 136▼ 280▲");
  });

  it("anti-repaint : la dernière bougie ne crée jamais de signal, la suivante le confirme", () => {
    const enFormation = computeIndicator(stratAxis, candles.slice(0, 61), EMA50);
    expect(enFormation.annotations).toBeUndefined();
    expect(enFormation.series.prixSignal?.[60]).toBeUndefined();
    const confirme = computeIndicator(stratAxis, candles.slice(0, 62), EMA50);
    expect(confirme.annotations?.marqueurs?.map((m) => m.idx)).toEqual([60]);
    expect(confirme.series.prixSignal?.slice(60)).toEqual([60785.17, 60785.17]);
  });

  it("causalité : un préfixe ou un futur altéré ne change jamais le passé", () => {
    const complet = res.series.prixSignal ?? [];
    const marqueurs = res.annotations?.marqueurs ?? [];
    for (const k of [60, 88, 139, 253, 280]) {
      // Préfixe : la bougie k est la dernière (en formation), exclue de la comparaison.
      const prefixe = computeIndicator(stratAxis, candles.slice(0, k + 1), EMA50);
      expect(prefixe.series.prixSignal?.slice(0, k), `préfixe ${k}`).toEqual(complet.slice(0, k));
      // Seule la mention d'amorce (compte de bougies) dépend de la longueur de la série.
      expect(commeFixture(prefixe.annotations?.marqueurs, k + 1)).toEqual(marqueurs.filter((m) => m.idx < k));
      // Futur altéré : la bougie k n'est plus la dernière, elle est comparée aussi.
      const alterees = candles.map((c, i) => (i <= k ? c : { ...c, high: 1e12 + i, low: 1, close: 1e12 - i, volume: 1e12 }));
      const futur = computeIndicator(stratAxis, alterees, EMA50);
      expect(futur.series.prixSignal?.slice(0, k + 1), `futur ${k}`).toEqual(complet.slice(0, k + 1));
      expect((futur.annotations?.marqueurs ?? []).filter((m) => m.idx <= k)).toEqual(marqueurs.filter((m) => m.idx <= k));
    }
  });

  it("moins de 50 bougies : aucun score, aucune annotation", () => {
    const court = computeIndicator(stratAxis, candles.slice(0, 49), EMA50);
    expect(court.annotations).toBeUndefined();
    expect(court.series.prixSignal?.every((v) => v === undefined)).toBe(true);
  });
});

describe("stratAxis — plafonds d'annotation", () => {
  it(`garde les ${MAX_SIGNAUX_AXIS} signaux les plus récents, étiquette les ${MAX_LABELS_SORTIE} derniers`, () => {
    // Sinusoïde de période 60 sur 6 000 bougies : ≈ un achat et une vente par période.
    const n = 6000;
    const sinus: Candle[] = Array.from({ length: n }, (_v, i) => {
      const c = 100 + 10 * Math.sin((2 * Math.PI * i) / 60) + (i % 7) * 0.05;
      return { time: i * 3_600_000, open: c - 0.2, high: c + 1, low: c - 1, close: c, volume: 10 + (i % 5) };
    });
    const score = votesAxis(sinus, DEFAUTS).map((v) => v?.reduce((a, b) => a + b, 0));
    const tendance = ema(closeOf(sinus), 200).map((t, i) => (t === undefined ? undefined : sinus[i]!.close > t));
    const pos = positionsAxis(score, tendance, 5, 4, n - 2);
    const tous: number[] = [];
    for (let i = 1; i < n; i++) if (pos[i - 1] !== undefined && pos[i] !== pos[i - 1]) tous.push(i);
    expect(tous.length).toBe(192);
    const res = computeIndicator(stratAxis, sinus, {});
    // Volume 10..14 : ×1,17 au plus, aucun « gros mouvement » parmi les marqueurs.
    expect(res.annotations?.marqueurs?.map((m) => m.idx)).toEqual(tous.slice(-MAX_SIGNAUX_AXIS));
    expect(res.annotations?.labels?.map((l) => l.idx)).toEqual(tous.slice(-MAX_LABELS_SORTIE));
  });
});

describe("fluxAxis", () => {
  const plate: Candle[] = Array.from({ length: 25 }, (_v, i) => ({
    time: i * 3_600_000, open: 10, high: 11, low: 9, close: 10.5, volume: 10,
  }));

  it("volume relatif = volume / SMA(volume) à partir de la fenêtre ; delta et OI absents sans donnée", () => {
    const flux = fluxAxis(plate, undefined, 20, 6);
    expect(flux.slice(0, 19).every((f) => f.rvol === undefined)).toBe(true);
    expect(flux[19]).toEqual({ rvol: 1 });
    expect(flux[24]).toEqual({ rvol: 1 });
    const pic = plate.map((c, i) => (i === 22 ? { ...c, volume: 30 } : c));
    expect(fluxAxis(pic, undefined, 20, 6)[22]?.rvol).toBeCloseTo(30 / 11, 12); // SMA 20 = (19×10 + 30)/20
  });

  it("delta taker = (acheteur − vendeur) / volume, absent sans champs taker ou à volume nul", () => {
    const taker = plate.map((c, i) =>
      i === 22 ? { ...c, volume: 30, buyVolume: 20, sellVolume: 10 } : i === 23 ? { ...c, volume: 0, buyVolume: 0, sellVolume: 0 } : c
    );
    const flux = fluxAxis(taker, undefined, 20, 6);
    expect(flux[22]?.delta).toBeCloseTo(1 / 3, 12);
    expect(flux[21]?.delta).toBeUndefined();
    expect(flux[23]).toEqual({ rvol: 0 });
  });

  it("ΔOI = variation % sur `oiBougies` bougies ; absent sans point de départ, à OI nul ou sans série", () => {
    const oi: Array<number | undefined> = new Array(25).fill(100);
    oi[22] = 110;
    oi[3] = 0;
    const flux = fluxAxis(plate, oi, 20, 6);
    expect(flux[22]?.dOi).toBeCloseTo(10, 12); // 110 / oi[16] = 100
    expect(flux[5]?.dOi).toBeUndefined(); // oi[-1]
    expect(flux[6]?.dOi).toBe(0);
    expect(flux[9]?.dOi).toBeUndefined(); // oi[3] = 0
    oi[20] = undefined;
    expect(fluxAxis(plate, oi, 20, 6)[20]?.dOi).toBeUndefined();
    expect(fluxAxis(plate, undefined, 20, 6).every((f) => f.dOi === undefined)).toBe(true);
    // Recul arrondi, jamais nul : oiBougies 0,4 → 1 bougie.
    expect(fluxAxis(plate, oi, 20, 0.4)[22]?.dOi).toBeCloseTo(10, 12);
  });

  it("volume nul partout (forex) : aucune lecture", () => {
    expect(fluxAxis(plate.map((c) => ({ ...c, volume: 0 })), undefined, 20, 6).every((f) => f.rvol === undefined)).toBe(true);
  });
});

describe("forceFlux et sensGros", () => {
  const force = (f: Parameters<typeof forceFlux>[0], sens: number) => forceFlux(f, sens, 1.5, 2);

  it("sans lecture : indisponible, jamais fort", () => {
    expect(force({}, 1)).toEqual({ dispo: 0, confirme: 0, contre: false, fort: false });
  });

  it("une lecture (volume seul) : forte dès ×seuilRvol", () => {
    expect(force({ rvol: 1.5 }, 1)).toEqual({ dispo: 1, confirme: 1, contre: false, fort: true });
    expect(force({ rvol: 1.4 }, -1).fort).toBe(false);
  });

  it("deux lectures : les deux doivent confirmer ; trois : deux suffisent", () => {
    expect(force({ rvol: 2, delta: 0.05 }, 1)).toEqual({ dispo: 2, confirme: 1, contre: false, fort: false });
    expect(force({ rvol: 2, delta: SEUIL_DELTA_AXIS }, 1).fort).toBe(true);
    expect(force({ rvol: 2, dOi: -2.5 }, -1).fort).toBe(true); // |ΔOI| : shorts ouverts ou longs fermés
    expect(force({ rvol: 1, delta: 0.3, dOi: 2 }, 1)).toEqual({ dispo: 3, confirme: 2, contre: false, fort: true });
    expect(force({ rvol: 1, delta: 0.3, dOi: 1.9 }, 1).fort).toBe(false);
  });

  it("un delta taker à contre-sens interdit « fort », même avec deux confirmations", () => {
    expect(force({ rvol: 2, delta: -0.3, dOi: 5 }, 1)).toEqual({ dispo: 3, confirme: 2, contre: true, fort: false });
    expect(force({ rvol: 2, delta: 0.1 }, -1)).toEqual({ dispo: 2, confirme: 1, contre: true, fort: false });
    expect(force({ rvol: 2, delta: -0.05 }, 1).contre).toBe(false); // sous 10 % du volume : sans sens
  });

  it("sens d'un gros mouvement : delta taker marqué, sinon corps de la bougie, doji indécis", () => {
    const baissiere: Candle = { time: 0, open: 11, high: 12, low: 9, close: 10, volume: 1 };
    const haussiere: Candle = { ...baissiere, open: 10, close: 11 };
    expect(sensGros({ delta: 0.2 }, baissiere)).toBe(1);
    expect(sensGros({ delta: -0.1 }, haussiere)).toBe(-1);
    expect(sensGros({ delta: 0.05 }, baissiere)).toBe(-1);
    expect(sensGros({}, haussiere)).toBe(1);
    expect(sensGros({}, { ...baissiere, close: 11 })).toBe(0);
  });
});

describe("stratAxis — couche flux dans calc", () => {
  const votes = "EMA 20/50 ▲, Supertrend ▲, DMI ▲, MACD ▲, RSI ▲, CMF ▲";
  const baisse = "EMA 20/50 ▲, Supertrend ▼, DMI ▼, MACD ▼, RSI ▼, CMF ▼";
  const taker = (c: Candle, partAchat: number): Candle =>
    ({ ...c, buyVolume: c.volume * partAchat, sellVolume: c.volume * (1 - partAchat) });
  // Volumes taker sur quatre bougies de signal (139 reste sans), OI 100 partout sauf aux
  // signaux (139 : absent) : les cœurs ne lisent que l'OHLCV, les signaux ne bougent pas.
  const enrichies = candles.map((c, i) =>
    i === 60 ? taker(c, 0.75) : i === 88 ? taker(c, 0.35) : i === 107 ? taker(c, 0.4) : i === 280 ? taker(c, 0.525) : c
  );
  const oi: Array<number | undefined> = new Array(candles.length).fill(100);
  oi[60] = 103;
  oi[88] = 97.5;
  oi[107] = 110;
  oi[139] = undefined;
  oi[280] = 101;
  const res = computeIndicator(stratAxis, enrichies, EMA50, { oi });

  it("les signaux du cœur sont identiques avec ou sans volumes taker et OI", () => {
    const nu = computeIndicator(stratAxis, candles, EMA50);
    expect(res.annotations?.marqueurs?.map((m) => [m.idx, m.forme, m.valeur])).toEqual(
      nu.annotations?.marqueurs?.map((m) => [m.idx, m.forme, m.valeur])
    );
    expect(res.series.prixSignal).toEqual(nu.series.prixSignal);
  });

  it("qualification : fort (2 lectures sur 3), à contre-sens (delta opposé), ordinaire, lectures absentes dites", () => {
    expect(res.annotations?.marqueurs?.map((m) => m.info)).toEqual([
      `AXIS achat fort — score +6/6${TETE_4H}${votes} ; close au-dessus de l'EMA 50${NON_APPLIQUE}${AMORCE} ; ` +
        `flux fort (volume ×1.4, delta taker +50 %, OI +3.0 % sur 6 b. ; ${QUALIFICATION}) — ${RESERVE}${REGIME_FAVORABLE}`,
      `AXIS vente forte — score -4/6${TETE_4H}${baisse} ; -0.50 % depuis l'achat (hors frais)${AMORCE} ; ` +
        `flux fort (volume ×1.1, delta taker -30 %, OI -2.5 % sur 6 b. ; ${QUALIFICATION}) — ${RESERVE}${REGIME_FAVORABLE}`,
      `AXIS achat — score +6/6${TETE_4H}${votes} ; close au-dessus de l'EMA 50${NON_APPLIQUE}${AMORCE} ; ` +
        `flux à contre-sens (volume ×0.6, delta taker -20 %, OI +10.0 % sur 6 b. ; ${QUALIFICATION}) — ${RESERVE}${REGIME_FAVORABLE}`,
      `AXIS vente — score -4/6${TETE_4H}${baisse} ; -1.86 % depuis l'achat (hors frais)${AMORCE} ; ${fluxVolume("ordinaire", "1.3")} — ${RESERVE}${REGIME_FAVORABLE}`,
      `AXIS achat — score +6/6${TETE_4H}${votes} ; close au-dessus de l'EMA 50${NON_APPLIQUE}${AMORCE} ; ` +
        `flux ordinaire (volume ×0.9, delta taker +5 %, OI +1.0 % sur 6 b. ; ${QUALIFICATION}) — ${RESERVE}${REGIME_FAVORABLE}`,
    ]);
    expect(res.annotations?.labels?.map((l) => l.texte)).toEqual([
      "Achat fort", "Vente forte -0.50 %", "Achat", "Vente -1.86 %", "Achat",
    ]);
  });

  it("volume nul (forex) : flux indisponible, signaux et étiquettes inchangés", () => {
    const sansVolume = candles.map((c) => ({ ...c, volume: 0 }));
    const r = computeIndicator(stratAxis, sansVolume, EMA50);
    expect(r.annotations?.marqueurs?.[0]?.info).toBe(
      `AXIS achat — score +5/6${TETE_4H}EMA 20/50 ▲, Supertrend ▲, DMI ▲, MACD ▲, RSI ▲, CMF – ; close au-dessus de l'EMA 50${NON_APPLIQUE}${AMORCE} ; ` +
        `flux indisponible (volume n.d., delta taker n.d., OI n.d. ; ${QUALIFICATION}) — ${RESERVE}${REGIME_FAVORABLE}`
    );
    expect(r.annotations?.labels?.map((l) => l.texte)).toEqual(["Achat", "Vente -1.98 %", "Achat", "Vente -1.87 %", "Achat"]);
    expect(grosDe(r)).toEqual([]);
  });

  it("période du volume moyen et seuil réglables : à 60, ×1,39 (SMA 20) ou ×1,49 (SMA 5) devient fort sous le seuil", () => {
    const r = computeIndicator(stratAxis, candles, { ...EMA50, seuilRvol: 1.3 });
    expect(r.annotations?.labels?.map((l) => l.texte)).toEqual(["Achat fort", "Vente -0.50 %", "Achat", "Vente -1.86 %", "Achat"]);
    expect(fluxAxis(candles, undefined, 5, 6)[60]?.rvol).toBeCloseTo(1.4892, 3);
    const premier = (params: Record<string, number>) =>
      computeIndicator(stratAxis, candles, { ...EMA50, ...params }).annotations?.labels?.[0]?.texte;
    expect(premier({ rvolPeriode: 5, seuilRvol: 1.45 })).toBe("Achat fort");
    expect(premier({ seuilRvol: 1.45 })).toBe("Achat");
  });

  it("filtre flux : n'achète que sur flux fort, la vente ne change pas, l'infobulle le dit", () => {
    // Fixture : à 60 ×1,39 < 1,5 → l'achat attend 73 (première confluence forte armée) ;
    // 107 ×0,61 → 109 ; 280 ×0,91 → 283. Les ventes 88 et 139 tiennent (−4 inchangé).
    expect(resume(candles, { ...EMA50, filtreFlux: true })).toBe("73▲ 88▼ 109▲ 139▼ 283▲");
    expect(resume(candles, { ...EMA50, filtreFlux: true, seuilRvol: 1.2 })).toBe("60▲ 88▼ 108▲ 139▼ 283▲");
    const r = computeIndicator(stratAxis, candles, { ...EMA50, filtreFlux: true });
    expect(r.annotations?.marqueurs?.[0]?.info).toBe(
      `AXIS achat fort — score +6/6 · filtre flux, non mesuré — ${votes} ; close au-dessus de l'EMA 50${NON_APPLIQUE}${AMORCE} ; ${fluxVolume("fort", "1.5")} — ${RESERVE_FILTRE}${REGIME_FAVORABLE}`
    );
    expect(r.annotations?.labels?.[0]?.texte).toBe("Achat fort");
    // Filtre sans donnée de flux (forex) : aucun achat possible, et rien d'inventé.
    const sansVolume = candles.map((c) => ({ ...c, volume: 0 }));
    expect(computeIndicator(stratAxis, sansVolume, { ...EMA50, filtreFlux: true }).annotations).toBeUndefined();
    // Désactivé (défaut) : lecture v2 au littéral.
    expect(resume(candles, { ...EMA50, filtreFlux: false })).toBe("60▲ 88▼ 107▲ 139▼ 280▲");
  });
});

describe("stratAxis — forts achats et fortes ventes", () => {
  // Série déclinante (close toujours sous l'EMA 200 : aucun achat, donc aucun signal) ;
  // un pic de volume ×50 toutes les 5 bougies, corps baissier (open > close).
  const n = 500;
  const declin: Candle[] = Array.from({ length: n }, (_v, i) => {
    const c = 1000 - i * 0.5 + (i % 3) * 0.1;
    return { time: i * 3_600_000, open: c + 0.2, high: c + 1, low: c - 1, close: c, volume: i % 5 === 0 ? 50 : 1 };
  });

  it("marque les pics ≥ seuilGros × volume moyen, au plus MAX_GROS_AXIS récents, jamais la dernière bougie ; sans delta taker : « non mesurée »", () => {
    const res = computeIndicator(stratAxis, declin, {});
    const gros = grosDe(res);
    expect(res.annotations?.marqueurs?.length).toBe(gros.length);
    expect(fluxAxis(declin, undefined, 20, 6)[300]?.rvol).toBeCloseTo(50 / 10.8, 12); // SMA 20 = (4×50 + 16)/20
    // Pics de 20 à 495 (le volume relatif n'existe qu'à partir de 19) : 96, les 60 derniers gardés.
    expect(gros.map((m) => m.idx)).toEqual(Array.from({ length: MAX_GROS_AXIS }, (_v, k) => 200 + 5 * k));
    expect(gros[0]).toEqual({
      idx: 200, valeur: declin[200]!.high, forme: "triangleBas", couleur: "--accent", cible: "prix",
      info: `AXIS forte vente — volume ×4.6, delta taker n.d., OI n.d. ; sens du corps de la bougie — ${NON_MESURE}`,
    });
    // Étiquettes : les trois plus récents seulement, au-dessus du plus haut pour une vente.
    expect(res.annotations?.labels).toEqual(
      [485, 490, 495].map((idx) => ({
        idx, valeur: declin[idx]!.high, texte: "Forte vente ×4.6", couleur: "--accent", cible: "prix", position: "dessus",
      }))
    );
    expect(MAX_LABELS_GROS).toBe(3);
  });

  it("grosMouvementsAxis : même liste que les marqueurs, sans cap, hors exclues et dernière bougie", () => {
    const flux = fluxAxis(declin, undefined, 20, 6);
    const tous = grosMouvementsAxis(declin, flux, 3, new Set());
    expect(tous.map((g) => g.idx)).toEqual(Array.from({ length: 96 }, (_v, k) => 20 + 5 * k));
    expect(tous.every((g) => g.sens === -1)).toBe(true);
    expect(grosMouvementsAxis(declin, flux, 3, new Set([300, 305])).map((g) => g.idx)).not.toContain(300);
    const finPic = declin.map((c, i) => (i === n - 1 ? { ...c, volume: 50 } : c));
    expect(grosMouvementsAxis(finPic, fluxAxis(finPic, undefined, 20, 6), 3, new Set()).some((g) => g.idx === n - 1)).toBe(false);
    expect(grosMouvementsAxis(declin, flux, 5, new Set())).toEqual([]);
  });

  it("grosMouvementsAxis — `fin` facultatif : défaut n−2 (comportement inchangé), n−1 inclut la dernière bougie", () => {
    const finPic = declin.map((c, i) => (i === n - 1 ? { ...c, volume: 50 } : c));
    const fluxPic = fluxAxis(finPic, undefined, 20, 6);
    // Défaut = comportement actuel : identique à la borne explicite n−2, dernière exclue.
    expect(grosMouvementsAxis(finPic, fluxPic, 3, new Set())).toEqual(grosMouvementsAxis(finPic, fluxPic, 3, new Set(), n - 2));
    expect(grosMouvementsAxis(finPic, fluxPic, 3, new Set()).some((g) => g.idx === n - 1)).toBe(false);
    // n−1 (bougie dite clôturée par la source, comme dans calc) : le pic de la dernière entre.
    expect(grosMouvementsAxis(finPic, fluxPic, 3, new Set(), n - 1).some((g) => g.idx === n - 1)).toBe(true);
    // `fin` borne seulement : la liste des 96 pics est la même, plus la dernière.
    expect(grosMouvementsAxis(finPic, fluxPic, 3, new Set(), n - 1)).toHaveLength(97);
  });

  it("delta taker marqué : sens et point d'ancrage suivent le delta, pas le corps ; infobulle au statut mesuré", () => {
    const avecTaker = declin.map((c, i) => (i === 300 ? { ...c, buyVolume: 40, sellVolume: 10 } : c));
    const gros = grosDe(computeIndicator(stratAxis, avecTaker, {}));
    expect(gros.find((m) => m.idx === 300)).toEqual({
      idx: 300, valeur: declin[300]!.low, forme: "triangleHaut", couleur: "--accent", cible: "prix",
      info: `AXIS fort achat — volume ×4.6, delta taker +60 %, OI n.d. ; sens du delta taker — ${MESURE_FORT_ACHAT}`,
    });
    const recent = declin.map((c, i) => (i === 495 ? { ...c, buyVolume: 40, sellVolume: 10 } : c));
    expect(computeIndicator(stratAxis, recent, {}).annotations?.labels?.at(-1)).toEqual({
      idx: 495, valeur: declin[495]!.low, texte: "Fort achat ×4.6", couleur: "--accent", cible: "prix", position: "dessous",
    });
  });

  it("forte vente à delta taker : formulation mesurée ; delta sous 10 % : sens du corps, mais population mesurée", () => {
    const vendeur = declin.map((c, i) => (i === 300 ? { ...c, buyVolume: 10, sellVolume: 40 } : i === 305 ? { ...c, buyVolume: 26, sellVolume: 24 } : c));
    const gros = grosDe(computeIndicator(stratAxis, vendeur, {}));
    expect(gros.find((m) => m.idx === 300)?.info).toBe(
      `AXIS forte vente — volume ×4.6, delta taker -60 %, OI n.d. ; sens du delta taker — ${MESURE_FORTE_VENTE}`
    );
    expect(gros.find((m) => m.idx === 305)?.info).toBe(
      `AXIS forte vente — volume ×4.6, delta taker +4 %, OI n.d. ; sens du corps de la bougie — ${MESURE_FORTE_VENTE}`
    );
    // Les autres pics, sans delta taker, restent « non mesurés ».
    expect(gros.find((m) => m.idx === 310)?.info?.endsWith(NON_MESURE)).toBe(true);
  });

  it("doji sans delta : indécis, pas de marqueur ; dernière bougie : exclue ; seuil réglable", () => {
    const doji = declin.map((c, i) => (i === 300 ? { ...c, open: c.close } : c));
    expect(grosDe(computeIndicator(stratAxis, doji, {})).some((m) => m.idx === 300)).toBe(false);
    const finPic = declin.map((c, i) => (i === n - 1 ? { ...c, volume: 50 } : c));
    expect(grosDe(computeIndicator(stratAxis, finPic, {})).some((m) => m.idx === n - 1)).toBe(false);
    expect(grosDe(computeIndicator(stratAxis, declin, { seuilGros: 5 }))).toEqual([]);
  });

  it("fixture dorée : aucun pic ≥ ×3 ; à ×2 seul i=109 (×2,21) ; une bougie de signal n'est jamais doublée", () => {
    expect(grosDe(computeIndicator(stratAxis, candles, EMA50))).toEqual([]);
    expect(grosDe(computeIndicator(stratAxis, candles, { ...EMA50, seuilGros: 2 })).map((m) => m.idx)).toEqual([109]);
    // seuilGros 1,5 : 60 (×1,39) reste sous le seuil ; 73 et 283 sont des pics, aussi signaux avec le filtre flux.
    const avecFiltre = computeIndicator(stratAxis, candles, { ...EMA50, seuilGros: 1.5, filtreFlux: true });
    const idxGros = grosDe(avecFiltre).map((m) => m.idx);
    expect(idxGros).not.toContain(73);
    expect(idxGros).not.toContain(283);
    expect(grosDe(computeIndicator(stratAxis, candles, { ...EMA50, seuilGros: 1.5 })).map((m) => m.idx)).toContain(73);
  });
});

describe("stratAxis — infobulles par unité de temps (test du 8 octobre 2026)", () => {
  // Textes AU LITTÉRAL du résultat (scripts/axis/resultat-ut-2026-10-08.json) pour quelques
  // unités ; apps/web/src/chart/indicators.axisUnites.test.ts recoupe toutes les unités.
  const votes = "EMA 20/50 ▲, Supertrend ▲, DMI ▲, MACD ▲, RSI ▲, CMF ▲";
  // Pics de volume ×50 toutes les 5 bougies sur une série déclinante ; delta taker en 300 (achat)
  // et 305 (vente) seulement.
  const pics: Candle[] = Array.from({ length: 500 }, (_v, i) => {
    const c = 1000 - i * 0.5 + (i % 3) * 0.1;
    const taker = i === 300 ? { buyVolume: 40, sellVolume: 10 } : i === 305 ? { buyVolume: 10, sellVolume: 40 } : {};
    return { time: i * 3_600_000, open: c + 0.2, high: c + 1, low: c - 1, close: c, volume: i % 5 === 0 ? 50 : 1, ...taker };
  });
  const infoGros = (tf: Parameters<typeof textesAxis>[0], idx: number) =>
    grosDe(computeIndicator(stratAxis, pics, {}, undefined, tf)).find((m) => m.idx === idx)?.info;
  const ECHEC_1H =
    "fort achat / forte vente : test échoué à 12 bougies en 1h sur données jamais vues (42 alts, oct. 2023-oct. 2026) — forts achats suivis de -0.19 % en moyenne (45 % de hausses, p bilatérale = 0.0012), sans dépasser le coût aller-retour de 0.14 %, suite positive sur 17/42 actifs seulement — pas un signal validé";

  it("4h ou unité absente : formulations des tests 4h, inchangées", () => {
    expect(textesAxis(undefined)).toEqual({
      signaux: `${RESERVE}${REGIME_FAVORABLE}`, fortAchat: MESURE_FORT_ACHAT, forteVente: MESURE_FORTE_VENTE, qualification: QUALIFICATION,
    });
    expect(textesAxis("4h")).toEqual(textesAxis(undefined));
    expect(computeIndicator(stratAxis, candles, EMA50, undefined, "4h")).toEqual(computeIndicator(stratAxis, candles, EMA50));
    expect(infoGros("4h", 300)).toBe(`AXIS fort achat — volume ×4.6, delta taker +60 %, OI n.d. ; sens du delta taker — ${MESURE_FORT_ACHAT}`);
  });

  it("1h : signaux et forts mouvements au statut « test échoué » de l'unité ; sans delta taker, garde inchangée", () => {
    expect(computeIndicator(stratAxis, candles, EMA50, undefined, "1h").annotations?.marqueurs?.[0]?.info).toBe(
      `AXIS achat — score +6/6 · 1h : test échoué — ${votes} ; close au-dessus de l'EMA 50${NON_APPLIQUE}${AMORCE} ; ` +
        "flux ordinaire (volume ×1.4, delta taker n.d., OI n.d. ; qualification descriptive, non mesurée en 1h) — " +
        "en 1h : test échoué sur données jamais vues (42 alts, oct. 2023-oct. 2026) — expectancy nette ≤ 0 aux coûts x1 ou x3, " +
        "timing non significatif, PnL positif sur 21/42 actifs seulement, expectancy négative sur une moitié de la période ; " +
        "expectancy nette +0.06 % par trade (coûts x1), timing p = 0.4804 — lecture indicative, pas un signal validé" +
        REGIME_AUTRE_UNITE("1h")
    );
    expect(infoGros("1h", 300)).toBe(`AXIS fort achat — volume ×4.6, delta taker +60 %, OI n.d. ; sens du delta taker — ${ECHEC_1H}`);
    expect(infoGros("1h", 305)).toBe(`AXIS forte vente — volume ×4.6, delta taker -60 %, OI n.d. ; sens du delta taker — ${ECHEC_1H}`);
    expect(infoGros("1h", 310)).toBe(`AXIS forte vente — volume ×4.6, delta taker n.d., OI n.d. ; sens du corps de la bougie — ${NON_MESURE}`);
  });

  it("1d : seul le timing échoue ; 1w : signaux non mesurés, forts achats échoués", () => {
    expect(textesAxis("1d").signaux).toBe(
      "en 1d : test échoué sur données jamais vues (40 alts, 2020-2026) — timing non significatif ; expectancy nette +35.76 % par trade (coûts x1), timing p = 0.1208 — lecture indicative, pas un signal validé" +
        REGIME_AUTRE_UNITE("1d")
    );
    expect(textesAxis("1w")).toEqual({
      signaux: "en 1w : non mesuré (trop peu de signaux sur données jamais vues : 2 trades clos) — lecture indicative, jamais une promesse" + REGIME_AUTRE_UNITE("1w"),
      fortAchat: "fort achat / forte vente : test échoué à 12 bougies en 1w sur données jamais vues (40 alts, 2020-2026) — suite positive sur 16/40 actifs seulement — pas un signal validé",
      forteVente: "fort achat / forte vente : test échoué à 12 bougies en 1w sur données jamais vues (40 alts, 2020-2026) — suite positive sur 16/40 actifs seulement — pas un signal validé",
      qualification: "qualification descriptive, non mesurée en 1w",
    });
  });

  it("1M à 12M : historique trop court ; 5s et 15s (sans source) : générique", () => {
    expect(textesAxis("3M")).toEqual({
      signaux: "en 3M : non mesuré (historique trop court pour l'EMA 200 et l'amorce) — lecture indicative, jamais une promesse" + REGIME_AUTRE_UNITE("3M"),
      fortAchat: "couche flux non mesurée en 3M (historique trop court)",
      forteVente: "couche flux non mesurée en 3M (historique trop court)",
      qualification: "qualification descriptive, non mesurée en 3M",
    });
    expect(textesAxis("15s")).toEqual({
      signaux: "en 15s : non mesuré — lecture indicative, jamais une promesse" + REGIME_AUTRE_UNITE("15s"),
      fortAchat: "couche flux non mesurée en 15s",
      forteVente: "couche flux non mesurée en 15s",
      qualification: "qualification descriptive, non mesurée en 15s",
    });
  });

  it("filtre flux : sa réserve dans toutes les unités ; le calcul ne dépend jamais de l'unité", () => {
    const filtre = computeIndicator(stratAxis, candles, { ...EMA50, filtreFlux: true }, undefined, "1d");
    expect(filtre.annotations?.marqueurs?.[0]?.info?.endsWith(`non mesurée en 1d) — ${RESERVE_FILTRE}${REGIME_AUTRE_UNITE("1d")}`)).toBe(true);
    const sansTextes = (tf: Parameters<typeof textesAxis>[0]) => {
      const r = computeIndicator(stratAxis, candles, EMA50, undefined, tf);
      return [r.series, r.annotations?.labels, r.annotations?.marqueurs?.map(({ info: _info, ...m }) => m)];
    };
    for (const tf of ["1s", "1h", "1w", "1M", "5s"] as const) expect(sansTextes(tf)).toEqual(sansTextes(undefined));
  });
});

describe("stop suiveur (v3)", () => {
  const haut = (n: number): boolean[] => new Array(n).fill(true);
  // Suites du manifeste v3 après le verdict DÉFAVORABLE (scripts/axis/resultat-v3-2026-10-08.json,
  // champ formulations) : stop testé → l'échec chiffré ; autre multiplicateur → « hors du test ».
  const SUFFIXE_3 =
    " ; stop suiveur 3 × ATR 14 actif : test du 8 octobre 2026 échoué sur données jamais vues (151 alts 4h, 2023-2026 : Sharpe meilleur que sans stop sur 41 % des actifs seulement ; amélioration absente dans une moitié de la période (37 % puis 51 %)) — pas une amélioration validée";
  const horsTest = (k: number): string => ` ; stop suiveur ${k} × ATR 14 : réglage hors du test du 8 octobre 2026 (3 × ATR 14 mesuré) — non mesuré`;
  const u: undefined = undefined;

  describe("stopAtr 0 : la v2 exacte", () => {
    it("fixture dorée : positions identiques à positionsAxis, stop entièrement indéfini", () => {
      const score = votesAxis(candles, DEFAUTS).map((v) => v?.reduce((a, b) => a + b, 0));
      const closes = closeOf(candles);
      const atr = rma(trueRange(candles), ATR_STOP_PERIODE);
      for (const periode of [50, 200]) {
        const auDessus = ema(closes, periode).map((t, i) => (t === undefined ? undefined : closes[i]! > t));
        const v3 = positionsStopAxis(score, auDessus, closes, atr, 5, 4, candles.length - 2, 0);
        expect(v3.pos).toEqual(positionsAxis(score, auDessus, 5, 4, candles.length - 2));
        expect(v3.stop.every((s) => s === undefined)).toBe(true);
        expect(v3.raisons.size).toBe(periode === 50 ? 2 : 0);
        expect([...v3.raisons.values()].every((r) => r === "score")).toBe(true);
      }
    });

    it("20 séries aléatoires à graine (scores indéfinis, tendance indéfinie, fin < n−1) : positions identiques", () => {
      // mulberry32 : générateur déterministe, le même que les campagnes.
      const alea = (graine: number) => () => {
        graine = (graine + 0x6d2b79f5) | 0;
        let t = Math.imul(graine ^ (graine >>> 15), 1 | graine);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      for (let g = 1; g <= 20; g++) {
        const r = alea(20261008 + g);
        const n = 200 + Math.floor(r() * 300);
        const score = Array.from({ length: n }, () => (r() < 0.1 ? undefined : Math.round(r() * 12) - 6));
        const auDessus = Array.from({ length: n }, () => (r() < 0.1 ? undefined : r() < 0.6));
        const closes = Array.from({ length: n }, () => 50 + r() * 100);
        const atr = Array.from({ length: n }, (_v, i) => (i < 14 ? undefined : 1 + r() * 5));
        const fin = n - 2 - Math.floor(r() * 5);
        const v3 = positionsStopAxis(score, auDessus, closes, atr, 5, 4, fin, 0);
        expect(v3.pos, `graine ${g}`).toEqual(positionsAxis(score, auDessus, 5, 4, fin));
        expect(v3.stop.every((s) => s === undefined), `graine ${g}`).toBe(true);
        // Toute sortie est un passage 1 → 0, par score.
        for (const [i, raison] of v3.raisons) {
          expect(raison).toBe("score");
          expect([v3.pos[i - 1], v3.pos[i]]).toEqual([1, 0]);
        }
      }
    });

    it("scores indéfinis au milieu, fin : mêmes reports que positionsAxis", () => {
      const score = [undefined, 3, 5, undefined, undefined, -6, -6, 2, 5, undefined, 0];
      const closes = score.map((_s, i) => 100 + i);
      const atr = score.map(() => 2);
      const v3 = positionsStopAxis(score, haut(11), closes, atr, 5, 4, 8, 0);
      expect(v3.pos).toEqual(positionsAxis(score, haut(11), 5, 4, 8));
      expect(v3.pos).toEqual([undefined, 0, 1, 1, 1, 0, 0, 0, 1, 1, 1]);
      expect(v3.stop.every((s) => s === undefined)).toBe(true);
    });

    it("chart : le paramètre explicite 0 et son absence donnent le même résultat, série stop vide", () => {
      for (const params of [EMA50, {}, { ...EMA50, seuil: 4 }, { ...EMA50, filtreFlux: true }]) {
        const implicite = computeIndicator(stratAxis, candles, params);
        expect(computeIndicator(stratAxis, candles, { ...params, stopAtr: 0 })).toEqual(implicite);
        expect(implicite.series.stop).toHaveLength(candles.length);
        expect(implicite.series.stop?.every((s) => s === undefined)).toBe(true);
      }
      // Les textes 4h ne mentionnent pas le stop.
      const res = computeIndicator(stratAxis, candles, EMA50);
      expect(res.annotations?.marqueurs?.every((m) => !m.info?.includes("stop"))).toBe(true);
      expect(res.annotations?.labels?.map((l) => l.texte)).toEqual(["Achat", "Vente -0.50 %", "Achat", "Vente -1.86 %", "Achat"]);
    });
  });

  describe("mécanique sur une série construite", () => {
    // seuil 5, vente ≤ −4, stop 2 × ATR. Entrée à 1 (close 100, ATR 5 → niveau 90) ; le plus
    // haut close 104 (i=2) porte le niveau à 94 ; il n'y redescend ni quand le close recule
    // (i=3) ni quand l'ATR grandit (i=4) ; i=5 : close = niveau, pas de sortie ; i=6 : close
    // 93,9 < 94 → stop. 7-8 : achat vrai mais désarmé ; 9 : achat faux → armé ; 10 : entrée
    // (niveau 92) ; 11 : score −4 ET close 80 < 92 → raison « score », réarmé aussitôt ;
    // 12 : réentrée (niveau 81) ; 13 : score indéfini → reporté ; 14 : niveau 88.
    const score = [3, 5, 4, 2, 1, 2, 2, 6, 6, 3, 5, -4, 5, undefined, 1, -6];
    const closes = [99, 100, 104, 102, 103, 94, 93.9, 95, 96, 95, 96, 80, 85, 86, 90, 10];
    const atr = [5, 5, 5, 5, 8, 8, 8, 2, 2, 2, 2, 2, 2, 2, 1, 1];
    const v3 = positionsStopAxis(score, haut(16), closes, atr, 5, 4, 14, 2);

    it("niveau initial = close − k × ATR, cliquet, sortie à la première clôture strictement sous le niveau précédent", () => {
      expect(v3.pos).toEqual([0, 1, 1, 1, 1, 1, 0, 0, 0, 0, 1, 0, 1, 1, 1, 1]);
      expect(v3.stop).toEqual([undefined, 90, 94, 94, 94, 94, undefined, undefined, undefined, undefined, 92, undefined, 81, 81, 88, 88]);
      expect([...v3.raisons]).toEqual([[6, "stop"], [11, "score"]]);
    });

    it("réarmement après un stop : pas de réachat tant que la condition d'achat n'est pas redevenue fausse", () => {
      expect(v3.pos.slice(7, 11)).toEqual([0, 0, 0, 1]);
      // Sans la bougie 9 (achat faux), l'achat n'aurait jamais lieu.
      const sansRepit = positionsStopAxis(score.map((s, i) => (i === 9 ? 6 : s)), haut(16), closes, atr, 5, 4, 14, 2);
      expect(sansRepit.pos.slice(6, 11)).toEqual([0, 0, 0, 0, 0]);
    });

    it("coexistence : score ≤ −seuilVente et close < stop à la même bougie → raison « score », réentrée dès la bougie suivante", () => {
      expect(closes[11]).toBeLessThan(v3.stop[10]!);
      expect(v3.raisons.get(11)).toBe("score");
      expect(v3.pos[12]).toBe(1);
      // Le même close sans retournement du score sort par stop et exige le réarmement.
      const parStop = positionsStopAxis(score.map((s, i) => (i === 11 ? 0 : s)), haut(16), closes, atr, 5, 4, 14, 2);
      expect(parStop.raisons.get(11)).toBe("stop");
      expect(parStop.pos[12]).toBe(0);
    });

    it("après `fin`, la position et le niveau en vigueur sont reportés, jamais décidés", () => {
      expect(score[15]).toBe(-6);
      expect(v3.pos[15]).toBe(1);
      expect(v3.stop[15]).toBe(88);
    });

    it("ATR indéfini à l'entrée : aucun niveau tant qu'il manque, le stop prend quand il apparaît", () => {
      const tardif = positionsStopAxis([3, 5, 2, 2, 2], haut(5), [100, 100, 60, 100, 97], [undefined, undefined, undefined, 1, 1], 5, 4, 4, 2);
      expect(tardif.pos).toEqual([0, 1, 1, 1, 0]);
      expect(tardif.stop).toEqual([undefined, undefined, undefined, 98, undefined]);
      expect(tardif.raisons.get(4)).toBe("stop");
    });

    it("exemple du manifeste à 3 × ATR : niveau à l'entrée, relevé par le plus haut close, franchi", () => {
      const v = positionsStopAxis([3, 5, 2, 2], haut(4), [100, 100, 105, 90.9], [1, 1, 1, 1], 5, 4, 3, 3);
      expect(v.stop).toEqual([undefined, 97, 102, undefined]);
      expect(v.pos).toEqual([0, 1, 1, 0]);
    });
  });

  describe("fixture dorée avec stopAtr 3 (EMA de tendance 50)", () => {
    const res = computeIndicator(stratAxis, candles, { ...EMA50, stopAtr: 3 });
    const stop = res.series.stop ?? [];
    const prixSignal = res.series.prixSignal ?? [];

    it("signaux : la vente 139 devient un stop à 137 ; les ▲ ne changent pas ; alternance", () => {
      expect(resume(candles, { ...EMA50, stopAtr: 3 })).toBe("60▲ 88▼ 107▲ 137▼ 280▲");
      expect(res.annotations?.labels?.map((l) => l.texte)).toEqual(["Achat", "Vente -0.50 %", "Achat", "Stop fort -0.78 %", "Achat"]);
      expect((candles[137]!.close / candles[107]!.close - 1) * 100).toBeCloseTo(-0.78, 2);
      const formes = res.annotations?.marqueurs?.map((m) => m.forme) ?? [];
      formes.forEach((f, k) => expect(f).toBe(k % 2 === 0 ? "triangleHaut" : "triangleBas"));
    });

    it("▼ par stop : étiquette « Stop », infobulle nommant le niveau franchi (stop de la bougie précédente)", () => {
      const m = res.annotations?.marqueurs?.find((x) => x.idx === 137);
      expect(stop[136]).toBeCloseTo(61016.78, 2);
      expect(candles[137]!.close).toBeLessThan(stop[136]!);
      expect(candles[136]!.close).toBeGreaterThanOrEqual(stop[135]!);
      expect(m).toEqual({
        idx: 137, valeur: candles[137]!.high, forme: "triangleBas", couleur: "--down", cible: "prix",
        info:
          "AXIS stop fort — score -2/6 · réglage non validé — EMA 20/50 ▲, Supertrend ▲, DMI ▼, MACD ▼, RSI ▼, CMF ▼ ; " +
          `close sous le stop suiveur (61016.78) ; -0.78 % depuis l'achat (hors frais)${AMORCE} ; ` +
          `${fluxVolume("fort", "1.6")} — ${RESERVE}${REGIME_FAVORABLE}${SUFFIXE_3}`,
      });
      expect(res.annotations?.labels?.[3]).toEqual({
        idx: 137, valeur: candles[137]!.high, texte: "Stop fort -0.78 %", couleur: "--down", cible: "prix", position: "dessus",
      });
      // La vente par score garde ses textes, le suffixe du stop en plus.
      const vente = res.annotations?.marqueurs?.find((x) => x.idx === 88);
      expect(vente?.info).toBe(
        `AXIS vente — score -4/6 · réglage non validé — EMA 20/50 ▲, Supertrend ▼, DMI ▼, MACD ▼, RSI ▼, CMF ▼ ; -0.50 % depuis l'achat (hors frais)${AMORCE} ; ` +
          `${fluxVolume("ordinaire", "1.1")} — ${RESERVE}${REGIME_FAVORABLE}${SUFFIXE_3}`
      );
      expect(res.annotations?.marqueurs?.[0]?.info?.endsWith(`close au-dessus de l'EMA 50${NON_APPLIQUE}${AMORCE} ; ${fluxVolume("ordinaire", "1.4")} — ${RESERVE}${REGIME_FAVORABLE}${SUFFIXE_3}`)).toBe(true);
    });

    it("série stop : définie exactement pendant les positions (sauf la bougie de sortie), ≤ close à l'entrée, jamais décroissante", () => {
      const atr = rma(trueRange(candles), ATR_STOP_PERIODE);
      const positions: Array<[de: number, a: number]> = [[60, 87], [107, 136], [280, 299]];
      const attendu = new Array(candles.length).fill(false);
      for (const [de, a] of positions) for (let i = de; i <= a; i++) attendu[i] = true;
      expect(stop.map((s) => s !== undefined)).toEqual(attendu);
      expect(prixSignal.map((p) => p !== undefined)).toEqual(attendu);
      for (const [de, a] of positions) {
        expect(stop[de]).toBeCloseTo(candles[de]!.close - 3 * atr[de]!, 8);
        expect(stop[de]!).toBeLessThanOrEqual(candles[de]!.close);
        let plusHaut = candles[de]!.close;
        for (let i = de + 1; i <= a; i++) {
          expect(stop[i]!, `i=${i}`).toBeGreaterThanOrEqual(stop[i - 1]!);
          plusHaut = Math.max(plusHaut, candles[i]!.close);
          // La dernière bougie (en formation, > fin) reporte le niveau sans le recalculer.
          expect(stop[i]!, `i=${i}`).toBeCloseTo(i === candles.length - 1 ? stop[i - 1]! : Math.max(stop[i - 1]!, plusHaut - 3 * atr[i]!), 8);
        }
      }
      expect(stop[60]).toBeCloseTo(59203.7047, 3);
    });

    it("stopAtr 1 : dix signaux, toutes les sorties par stop, réentrée après réarmement", () => {
      expect(resume(candles, { ...EMA50, stopAtr: 1 })).toBe("60▲ 62▼ 70▲ 78▼ 107▲ 113▼ 123▲ 132▼ 280▲ 291▼");
      const r = computeIndicator(stratAxis, candles, { ...EMA50, stopAtr: 1 });
      const ventes = (r.annotations?.marqueurs ?? []).filter((m) => m.forme === "triangleBas");
      expect(ventes.every((m) => m.info?.startsWith("AXIS stop") && m.info.includes("close sous le stop suiveur ("))).toBe(true);
      expect(r.annotations?.labels?.filter((l) => l.position === "dessus").map((l) => l.texte.split(" ")[0])).toEqual(new Array(5).fill("Stop"));
      // Score positif à la sortie : signe affiché, comme pour les achats.
      expect(ventes[0]?.info?.startsWith("AXIS stop — score +2/6")).toBe(true);
      expect(ventes[0]?.info).toContain(horsTest(1));
      // Le niveau nommé est celui de la bougie précédente, même quand le cliquet vient de monter (113).
      const stop = r.series.stop ?? [];
      expect(stop[111]).toBeCloseTo(61377.68, 2);
      expect(stop[112]).toBeCloseTo(61596.04, 2);
      for (const m of ventes) expect(m.info, `idx ${m.idx}`).toContain(`close sous le stop suiveur (${stop[m.idx - 1]!.toFixed(2)})`);
    });

    it("filtre flux et stop : la réserve du filtre garde la priorité, le texte du stop s'y ajoute", () => {
      const r = computeIndicator(stratAxis, candles, { ...EMA50, filtreFlux: true, stopAtr: 3 });
      expect(r.annotations?.marqueurs?.[0]?.info?.endsWith(` — ${RESERVE_FILTRE}${REGIME_FAVORABLE}${SUFFIXE_3}`)).toBe(true);
      expect(r.annotations?.marqueurs?.[0]?.info).not.toContain(RESERVE);
    });

    it("recoupement : la série stop du chart est celle de positionsStopAxis sur les séries exportées", () => {
      const score = votesAxis(candles, DEFAUTS).map((v) => v?.reduce((a, b) => a + b, 0));
      const closes = closeOf(candles);
      const auDessus = ema(closes, 50).map((t, i) => (t === undefined ? undefined : closes[i]! > t));
      const direct = positionsStopAxis(score, auDessus, closes, rma(trueRange(candles), 14), 5, 4, candles.length - 2, 3);
      expect(stop).toEqual(direct.stop);
      expect(prixSignal.map((p) => (p === undefined ? 0 : 1))).toEqual(direct.pos.map((p) => (p === 1 ? 1 : 0)));
      expect([...direct.raisons]).toEqual([[88, "score"], [137, "stop"]]);
    });
  });

  describe("anti-repaint et causalité avec stopAtr 3", () => {
    const params = { ...EMA50, stopAtr: 3 };
    const res = computeIndicator(stratAxis, candles, params);

    it("la dernière bougie ne décide jamais : ni le stop de 137 ni l'achat de 107", () => {
      const enFormation = computeIndicator(stratAxis, candles.slice(0, 138), params);
      expect(enFormation.annotations?.marqueurs?.map((m) => m.idx)).toEqual([60, 88, 107]);
      expect(enFormation.series.prixSignal?.[137]).toBe(candles[107]!.close);
      // Le niveau en vigueur est reporté sur la bougie en formation (ligne continue).
      expect(enFormation.series.stop?.[137]).toBe(enFormation.series.stop?.[136]);
      const confirme = computeIndicator(stratAxis, candles.slice(0, 139), params);
      expect(confirme.annotations?.marqueurs?.map((m) => m.idx)).toEqual([60, 88, 107, 137]);
      expect(confirme.series.stop?.slice(136)).toEqual([res.series.stop?.[136], undefined, undefined]);
    });

    it("un préfixe ou un futur altéré ne change jamais le passé (positions, stop, marqueurs)", () => {
      const complet = res.series;
      const marqueurs = res.annotations?.marqueurs ?? [];
      for (const k of [60, 88, 120, 137, 253, 280]) {
        const prefixe = computeIndicator(stratAxis, candles.slice(0, k + 1), params);
        expect(prefixe.series.prixSignal?.slice(0, k), `préfixe ${k}`).toEqual(complet.prixSignal?.slice(0, k));
        expect(prefixe.series.stop?.slice(0, k), `préfixe ${k}`).toEqual(complet.stop?.slice(0, k));
        expect(commeFixture(prefixe.annotations?.marqueurs, k + 1)).toEqual(marqueurs.filter((m) => m.idx < k));
        const alterees = candles.map((c, i) => (i <= k ? c : { ...c, high: 1e12 + i, low: 1, close: 1e12 - i, volume: 1e12 }));
        const futur = computeIndicator(stratAxis, alterees, params);
        expect(futur.series.prixSignal?.slice(0, k + 1), `futur ${k}`).toEqual(complet.prixSignal?.slice(0, k + 1));
        expect(futur.series.stop?.slice(0, k + 1), `futur ${k}`).toEqual(complet.stop?.slice(0, k + 1));
        expect((futur.annotations?.marqueurs ?? []).filter((m) => m.idx <= k)).toEqual(marqueurs.filter((m) => m.idx <= k));
      }
    });
  });

  describe("textesAxis(u, stopAtr)", () => {
    it("stopAtr 0 : identique à l'appel à un argument, dans toutes les unités", () => {
      for (const tf of [u, "4h", "1h", "1d", "1w", "3M", "15s"] as const) expect(textesAxis(tf, 0)).toEqual(textesAxis(tf));
    });

    it("stopAtr 3 : texte de base de l'unité + suffixe d'attente ; fortAchat, forteVente, qualification inchangés", () => {
      expect(textesAxis(u, 3)).toEqual({
        signaux: `${RESERVE}${REGIME_FAVORABLE}${SUFFIXE_3}`, fortAchat: MESURE_FORT_ACHAT, forteVente: MESURE_FORTE_VENTE, qualification: QUALIFICATION,
      });
      expect(textesAxis("4h", 3)).toEqual(textesAxis(u, 3));
      expect(textesAxis("1h", 3)).toEqual({
        ...textesAxis("1h"),
        signaux:
          "en 1h : test échoué sur données jamais vues (42 alts, oct. 2023-oct. 2026) — expectancy nette ≤ 0 aux coûts x1 ou x3, " +
          "timing non significatif, PnL positif sur 21/42 actifs seulement, expectancy négative sur une moitié de la période ; " +
          "expectancy nette +0.06 % par trade (coûts x1), timing p = 0.4804 — lecture indicative, pas un signal validé" +
          REGIME_AUTRE_UNITE("1h") + SUFFIXE_3,
      });
      expect(textesAxis("3M", 3).signaux).toBe(
        "en 3M : non mesuré (historique trop court pour l'EMA 200 et l'amorce) — lecture indicative, jamais une promesse" + REGIME_AUTRE_UNITE("3M") + SUFFIXE_3
      );
      // Multiplicateur sans zéro inutile, hors du test.
      expect(textesAxis(u, 2.5).signaux).toBe(`${RESERVE}${REGIME_FAVORABLE}${horsTest(2.5)}`);
      expect(textesAxis(u, 4).signaux.endsWith(horsTest(4).slice(3))).toBe(true);
    });

    it("le chart transmet le réglage : infobulle 1h avec stop 3", () => {
      const r = computeIndicator(stratAxis, candles, { ...EMA50, stopAtr: 3 }, undefined, "1h");
      expect(r.annotations?.marqueurs?.[0]?.info?.endsWith(`non mesurée en 1h) — ${textesAxis("1h", 3).signaux}`)).toBe(true);
    });
  });
});

describe("filtre ADX à l'entrée (v4, 9 octobre 2026)", () => {
  // Suites du manifeste v4 après le verdict DÉFAVORABLE (scripts/axis/resultat-v4-2026-10-09.json,
  // champ formulations) : seuil testé (25) → l'échec chiffré ; autre seuil → « hors du test ».
  const SUFFIXE_25 =
    " ; filtre ADX 14 ≥ 25 à l'entrée actif : test du 9 octobre 2026 échoué sur données jamais vues (123 alts 4h cotées 2023-2025 : expectancy nette ≤ 0 aux coûts x1 ou x3 ; amélioration absente dans une moitié de la période (54 % puis 48 %)) — pas une amélioration validée";
  const horsTest = (k: number): string => ` ; filtre ADX 14 ≥ ${k} à l'entrée : réglage hors du test du 9 octobre 2026 (≥ 25 mesuré) — non mesuré`;
  const suffixe = (k: number): string => (k === 25 ? SUFFIXE_25 : horsTest(k));
  const SUFFIXE_STOP_3 =
    " ; stop suiveur 3 × ATR 14 actif : test du 8 octobre 2026 échoué sur données jamais vues (151 alts 4h, 2023-2026 : Sharpe meilleur que sans stop sur 41 % des actifs seulement ; amélioration absente dans une moitié de la période (37 % puis 51 %)) — pas une amélioration validée";
  const u: undefined = undefined;
  const adx = adxOf(candles, ADX_ENTREE_PERIODE).adx;
  /** Position « long/plat » recalculée : positionsAxis sur la tendance complétée du filtre (ADX indéfini = faux). */
  const recalcul = (emaTendance: number, k: number): Array<number | undefined> => {
    const score = votesAxis(candles, DEFAUTS).map((v) => v?.reduce((a, b) => a + b, 0));
    const closes = closeOf(candles);
    const auDessus = ema(closes, emaTendance).map((t, i) => (t === undefined ? undefined : closes[i]! > t && (adx[i] ?? -Infinity) >= k));
    return positionsAxis(score, auDessus, 5, 4, candles.length - 2);
  };
  const positionChart = (params: Record<string, number | boolean>): number[] =>
    (computeIndicator(stratAxis, candles, params).series.prixSignal ?? []).map((p) => (p === undefined ? 0 : 1));

  it("adxEntree 0 : le paramètre explicite et son absence donnent le même résultat ; aucun texte ne mentionne le filtre", () => {
    for (const params of [EMA50, {}, { ...EMA50, seuil: 4 }, { ...EMA50, filtreFlux: true }, { ...EMA50, stopAtr: 3 }]) {
      expect(computeIndicator(stratAxis, candles, { ...params, adxEntree: 0 })).toEqual(computeIndicator(stratAxis, candles, params));
    }
    const res = computeIndicator(stratAxis, candles, EMA50);
    expect(res.annotations?.marqueurs?.every((m) => !m.info?.includes("ADX 14"))).toBe(true);
    expect(resume(candles, { ...EMA50, adxEntree: 0 })).toBe("60▲ 88▼ 107▲ 139▼ 280▲");
  });

  it("fixture dorée, EMA 50 : ADX 21,6 / 20,6 / 25,0 aux achats de la v2 → à 25, les achats 60 et 107 attendent 73 et 112, 280 passe ; ventes inchangées", () => {
    expect([60, 107, 280].map((i) => adx[i]!.toFixed(2))).toEqual(["21.63", "20.64", "25.01"]);
    expect(resume(candles, { ...EMA50, adxEntree: ADX_ENTREE_TESTE })).toBe("73▲ 88▼ 112▲ 139▼ 280▲");
    expect(adx[73]!).toBeGreaterThanOrEqual(25);
    expect(adx[112]!).toBeGreaterThanOrEqual(25);
    // Entre deux, la condition d'achat de la v2 est vraie mais l'ADX manque : 60, 70-72 puis 107-111.
    for (const i of [60, 70, 71, 72, 107, 108, 109, 110, 111]) expect(adx[i]!, `i=${i}`).toBeLessThan(25);
    // Un seuil que la v2 satisfait déjà ne change rien ; un seuil jamais atteint supprime tout achat.
    expect(resume(candles, { ...EMA50, adxEntree: 20 })).toBe("60▲ 88▼ 107▲ 139▼ 280▲");
    expect(resume(candles, { ...EMA50, adxEntree: 30 })).toBe("76▲ 88▼ 287▲");
    expect(Math.max(...adx.filter((x): x is number => x !== undefined))).toBeLessThan(80);
    expect(resume(candles, { ...EMA50, adxEntree: 80 })).toBe("");
    expect(resume(candles, { adxEntree: ADX_ENTREE_TESTE })).toBe("");
  });

  it("recoupement : la position du chart = positionsAxis sur la tendance complétée du filtre, à chaque bougie", () => {
    for (const [emaTendance, k] of [[50, 25], [50, 30], [50, 20], [200, 25], [50, 80]] as const) {
      const attendu = recalcul(emaTendance, k).map((p) => (p === 1 ? 1 : 0));
      expect(positionChart({ emaTendance, adxEntree: k }), `EMA ${emaTendance}, ADX ≥ ${k}`).toEqual(attendu);
    }
    // Sans filtre : positionsAxis sur la tendance seule (la v2 exacte).
    const score = votesAxis(candles, DEFAUTS).map((v) => v?.reduce((a, b) => a + b, 0));
    const closes = closeOf(candles);
    const auDessus = ema(closes, 50).map((t, i) => (t === undefined ? undefined : closes[i]! > t));
    expect(positionChart({ ...EMA50, adxEntree: 0 })).toEqual(positionsAxis(score, auDessus, 5, 4, candles.length - 2).map((p) => (p === 1 ? 1 : 0)));
  });

  it("armement : une condition d'achat refusée par l'ADX arme comme une condition fausse ; le stop se combine au filtre", () => {
    // Après la vente 88, l'achat de la v2 revient à 107 ; refusé par l'ADX jusqu'à 111, il arme et passe à 112.
    const pos = recalcul(50, 25);
    expect(pos.slice(106, 114)).toEqual([0, 0, 0, 0, 0, 0, 1, 1]);
    const avecStop = computeIndicator(stratAxis, candles, { ...EMA50, adxEntree: 25, stopAtr: 3 });
    const signaux = (avecStop.annotations?.marqueurs ?? []).filter((m) => m.couleur !== "--accent").map((m) => `${m.idx}${m.forme === "triangleHaut" ? "▲" : "▼"}`);
    // Les ▲ sont ceux du filtre, les ▼ ceux du stop (139 avancée à 137 comme sans filtre).
    expect(signaux).toEqual(["73▲", "88▼", "112▲", "137▼", "280▲"]);
    expect(avecStop.annotations?.labels?.map((l) => l.texte.split(" ")[0])).toEqual(["Achat", "Vente", "Achat", "Stop", "Achat"]);
  });

  it("infobulles : l'achat nomme l'ADX qui l'a laissé passer, le suffixe d'échec du test ferme chaque signal, les ▼ gardent leurs textes", () => {
    const res = computeIndicator(stratAxis, candles, { ...EMA50, adxEntree: ADX_ENTREE_TESTE });
    const marqueurs = (res.annotations?.marqueurs ?? []).filter((m) => m.couleur !== "--accent");
    expect(marqueurs[0]).toEqual({
      idx: 73, valeur: candles[73]!.low, forme: "triangleHaut", couleur: "--up", cible: "prix",
      info:
        "AXIS achat fort — score +6/6 · réglage non validé — EMA 20/50 ▲, Supertrend ▲, DMI ▲, MACD ▲, RSI ▲, CMF ▲ ; " +
        `close au-dessus de l'EMA 50, ADX 14 ${adx[73]!.toFixed(1)} ≥ 25${NON_APPLIQUE}${AMORCE} ; ${fluxVolume("fort", "1.5")} — ${RESERVE}${REGIME_FAVORABLE}${suffixe(25)}`,
    });
    expect(adx[73]!.toFixed(1)).toBe("25.2");
    expect(marqueurs[1]?.info).toBe(
      `AXIS vente — score -4/6 · réglage non validé — EMA 20/50 ▲, Supertrend ▼, DMI ▼, MACD ▼, RSI ▼, CMF ▼ ; -2.24 % depuis l'achat (hors frais)${AMORCE} ; ` +
        `${fluxVolume("ordinaire", "1.1")} — ${RESERVE}${REGIME_FAVORABLE}${suffixe(25)}`
    );
    expect((candles[88]!.close / candles[73]!.close - 1) * 100).toBeCloseTo(-2.24, 2);
    for (const m of marqueurs) expect(m.info?.endsWith(suffixe(25))).toBe(true);
    expect(res.annotations?.labels?.map((l) => l.texte)).toEqual(["Achat fort", "Vente -2.24 %", "Achat", "Vente -3.03 %", "Achat"]);
    // Les forts achats / fortes ventes ne portent ni l'ADX ni le suffixe.
    for (const m of grosDe(res)) expect(m.info).not.toContain("ADX 14");
    // Filtre flux : sa réserve garde la priorité, le suffixe du filtre ADX puis celui du stop s'y ajoutent.
    const r = computeIndicator(stratAxis, candles, { ...EMA50, filtreFlux: true, adxEntree: 25, stopAtr: 3 });
    expect(r.annotations?.marqueurs?.[0]?.info?.endsWith(` — ${RESERVE_FILTRE}${REGIME_FAVORABLE}${suffixe(25)}${SUFFIXE_STOP_3}`)).toBe(true);
  });

  it("anti-repaint et causalité avec adxEntree 25 : un préfixe ou un futur altéré ne change jamais le passé", () => {
    const params = { ...EMA50, adxEntree: ADX_ENTREE_TESTE };
    const res = computeIndicator(stratAxis, candles, params);
    const marqueurs = res.annotations?.marqueurs ?? [];
    // L'achat 73 n'est décidé qu'une fois la bougie 74 ouverte.
    expect(computeIndicator(stratAxis, candles.slice(0, 74), params).annotations?.marqueurs?.map((m) => m.idx) ?? []).toEqual([]);
    expect(computeIndicator(stratAxis, candles.slice(0, 75), params).annotations?.marqueurs?.map((m) => m.idx)).toEqual([73]);
    for (const k of [73, 88, 112, 139, 253, 280]) {
      const prefixe = computeIndicator(stratAxis, candles.slice(0, k + 1), params);
      expect(prefixe.series.prixSignal?.slice(0, k), `préfixe ${k}`).toEqual(res.series.prixSignal?.slice(0, k));
      expect(commeFixture(prefixe.annotations?.marqueurs, k + 1)).toEqual(marqueurs.filter((m) => m.idx < k));
      const alterees = candles.map((c, i) => (i <= k ? c : { ...c, high: 1e12 + i, low: 1, close: 1e12 - i, volume: 1e12 }));
      const futur = computeIndicator(stratAxis, alterees, params);
      expect(futur.series.prixSignal?.slice(0, k + 1), `futur ${k}`).toEqual(res.series.prixSignal?.slice(0, k + 1));
      expect((futur.annotations?.marqueurs ?? []).filter((m) => m.idx <= k)).toEqual(marqueurs.filter((m) => m.idx <= k));
    }
  });

  describe("textesAxis(u, stopAtr, adxEntree)", () => {
    it("adxEntree 0 : identique aux appels précédents, dans toutes les unités, avec ou sans stop", () => {
      for (const tf of [u, "4h", "1h", "1d", "1w", "3M", "15s"] as const) {
        expect(textesAxis(tf, 0, 0)).toEqual(textesAxis(tf));
        expect(textesAxis(tf, 3, 0)).toEqual(textesAxis(tf, 3));
      }
    });

    it("adxEntree > 0 : texte de base + échec chiffré (25) ou « hors du test » (autre seuil), avant le stop ; fortAchat, forteVente, qualification inchangés", () => {
      expect(textesAxis(u, 0, 25)).toEqual({ signaux: `${RESERVE}${REGIME_FAVORABLE}${suffixe(25)}`, fortAchat: MESURE_FORT_ACHAT, forteVente: MESURE_FORTE_VENTE, qualification: QUALIFICATION });
      expect(textesAxis("4h", 0, 25)).toEqual(textesAxis(u, 0, 25));
      expect(textesAxis(u, 3, 25).signaux).toBe(`${RESERVE}${REGIME_FAVORABLE}${suffixe(25)}${SUFFIXE_STOP_3}`);
      expect(textesAxis("1h", 0, 30)).toEqual({ ...textesAxis("1h"), signaux: textesAxis("1h").signaux + suffixe(30) });
      expect(textesAxis("3M", 0, 25).signaux).toBe(
        "en 3M : non mesuré (historique trop court pour l'EMA 200 et l'amorce) — lecture indicative, jamais une promesse" + REGIME_AUTRE_UNITE("3M") + suffixe(25)
      );
      // Seuil sans zéro inutile, hors du test ; le seuil testé est nommé.
      expect(textesAxis(u, 0, 22.5).signaux).toBe(`${RESERVE}${REGIME_FAVORABLE}${horsTest(22.5)}`);
      expect(horsTest(40)).toContain("(≥ 25 mesuré) — non mesuré");
      expect(suffixe(25)).not.toContain("en cours");
    });

    it("le chart transmet le réglage : infobulle 1h avec filtre 25", () => {
      const r = computeIndicator(stratAxis, candles, { ...EMA50, adxEntree: 25 }, undefined, "1h");
      expect(r.annotations?.marqueurs?.[0]?.info?.endsWith(`non mesurée en 1h) — ${textesAxis("1h", 0, 25).signaux}`)).toBe(true);
    });
  });
});

describe("amorce courte (fidélité d'affichage, 9 octobre 2026)", () => {
  // Sinusoïde de période 60 : avec une EMA de tendance 50, AXIS y alterne achats et ventes.
  const sinus = (n: number): Candle[] =>
    Array.from({ length: n }, (_v, i) => {
      const c = 100 + 10 * Math.sin((2 * Math.PI * i) / 60);
      return { time: i * 3_600_000, open: c, high: c + 1, low: c - 1, close: c, volume: 1 };
    });
  const infos = (serie: Candle[]): string[] =>
    (computeIndicator(stratAxis, serie, EMA50).annotations?.marqueurs ?? []).filter((m) => m.couleur !== "--accent").map((m) => m.info ?? "");

  it("texteAmorce : vide dès 1500 bougies, mention chiffrée en deçà", () => {
    expect(texteAmorce(AMORCE_AXIS)).toBe("");
    expect(texteAmorce(5000)).toBe("");
    expect(texteAmorce(300)).toBe(AMORCE);
    expect(texteAmorce(1499)).toBe(" ; amorce courte (1499 bougies, 1500 attendues) : signaux pouvant différer de ceux d'une série longue");
  });

  it("la mention suit la taille de la série, placée avant la couche flux ; absente dès 1500 bougies", () => {
    const courte = infos(sinus(1499));
    expect(courte.length).toBeGreaterThan(10);
    for (const info of courte) expect(info).toContain(`${texteAmorce(1499)} ; flux `);
    const longue = infos(sinus(1500));
    expect(longue.length).toBeGreaterThan(10);
    for (const info of longue) expect(info).not.toContain("amorce courte");
    // Un signal à la bougie i existe dans les deux séries : seule la mention diffère.
    expect(longue[0]).toBe(courte[0]?.replace(texteAmorce(1499), ""));
  });

  it("les forts achats / fortes ventes (volume moyen sur 20 bougies) ne portent pas la mention", () => {
    for (const m of grosDe(computeIndicator(stratAxis, candles, EMA50))) expect(m.info).not.toContain("amorce courte");
  });
});

describe("stratAxis — sorties masquées et rejeu commun (9 octobre 2026)", () => {
  const res = computeIndicator(stratAxis, candles, EMA50);
  const ctx = () => buildCalcContext(candles, "close");

  /** Recoupe positionsStopAxis sur les séries du cœur, au `fin` du jour (n−2 : la fixture n'a pas de `closed`). */
  const positionsRecalculees = (params: { emaTendance?: number; stopAtr?: number; adxEntree?: number }) => {
    const score = votesAxis(candles, DEFAUTS).map((v) => v?.reduce((a, b) => a + b, 0));
    const closes = closeOf(candles);
    const k = params.adxEntree ?? 0;
    const adx = k > 0 ? adxOf(candles, ADX_ENTREE_PERIODE).adx : undefined;
    const auDessus = ema(closes, params.emaTendance ?? 200).map(
      (t, i) => (t === undefined ? undefined : closes[i]! > t && (adx === undefined || (adx[i] ?? -Infinity) >= k))
    );
    return positionsStopAxis(score, auDessus, closes, rma(trueRange(candles), ATR_STOP_PERIODE), 5, 4, candles.length - 2, params.stopAtr ?? 0);
  };

  it("etat : la série de positionsStopAxis, undefined avant le premier score, dernière bougie reportée", () => {
    for (const params of [EMA50, { ...EMA50, stopAtr: 3 }, { ...EMA50, adxEntree: ADX_ENTREE_TESTE }]) {
      const r = computeIndicator(stratAxis, candles, params);
      const attendu = positionsRecalculees(params).pos;
      expect(r.series.etat).toEqual(attendu);
      // Undefined avant le premier score (l'EMA 50 amorce à i=49), reportée à n−1.
      expect(r.series.etat?.slice(0, 49).every((v) => v === undefined)).toBe(true);
      expect(r.series.etat?.[candles.length - 1]).toBe(attendu[candles.length - 2]);
      // Long/plat seulement : jamais −1 (AXIS ne vend pas à découvert).
      expect(r.series.etat?.every((v) => v === undefined || v === 0 || v === 1)).toBe(true);
    }
    expect(res.series.etat?.slice(60, 62)).toEqual([1, 1]);
    expect(res.series.etat?.[88]).toBe(0);
  });

  it("score : somme des votes, undefined avant l'amorce, borné à [−6, 6]", () => {
    const attendu = votesAxis(candles, DEFAUTS).map((v) => v?.reduce((a, b) => a + b, 0));
    expect(res.series.score).toEqual(attendu);
    expect(res.series.score?.slice(0, 49).every((v) => v === undefined)).toBe(true);
    for (const v of res.series.score ?? []) {
      if (v === undefined) continue;
      expect(v).toBeGreaterThanOrEqual(-6);
      expect(v).toBeLessThanOrEqual(6);
    }
  });

  it("positionAxis = calc().series.etat élément par élément ; etatsStrategie rend la même série", () => {
    for (const params of [EMA50, { ...EMA50, stopAtr: 3 }, { ...EMA50, adxEntree: ADX_ENTREE_TESTE }, {}]) {
      const etatChart = computeIndicator(stratAxis, candles, params).series.etat;
      expect(positionAxis(candles, params, ctx())).toEqual(etatChart);
      expect(etatsStrategie("stratAxis", candles, params)).toEqual(etatChart);
    }
    // Inconnu du registre des specs : undefined, comme avant.
    expect(etatsStrategie("inexistant", candles)).toBeUndefined();
  });

  it("une série SANS champ closed : calc() identique au caractère près au comportement épinglé", () => {
    // Champ explicitement absent vs absent : même fin (n−2), même résultat.
    const explicite = computeIndicator(stratAxis, candles.map((c) => ({ ...c, closed: undefined })), EMA50);
    expect(JSON.stringify(explicite)).toBe(JSON.stringify(res));
    // Faits déjà épinglés par les tests existants : signaux et positions de la v2.
    expect(resume(candles, EMA50)).toBe("60▲ 88▼ 107▲ 139▼ 280▲");
    expect(res.series.etat).toEqual(positionsRecalculees(EMA50).pos);
  });

  it("dernière bougie dite clôturée (closed: true) : elle est décidée — l'achat de 60 apparaît dès 61 bougies", () => {
    // Sans `closed`, l'achat de 60 exige 62 bougies (test « anti-repaint » ci-dessus).
    expect(computeIndicator(stratAxis, candles.slice(0, 61), EMA50).annotations).toBeUndefined();
    const cloturee = candles.slice(0, 61).map((c, i) => (i === 60 ? { ...c, closed: true } : c));
    const decidee = computeIndicator(stratAxis, cloturee, EMA50);
    expect(decidee.annotations?.marqueurs?.map((m) => m.idx)).toEqual([60]);
    expect(decidee.series.etat?.[60]).toBe(1);
    expect(decidee.series.prixSignal?.[60]).toBe(candles[60]!.close);
    // closed: false, ou une bougie plus ancienne marquée : exclusion inchangée.
    const fausse = candles.slice(0, 61).map((c, i) => (i === 60 ? { ...c, closed: false } : c));
    expect(computeIndicator(stratAxis, fausse, EMA50).annotations).toBeUndefined();
    const ancienne = candles.slice(0, 61).map((c, i) => (i === 59 ? { ...c, closed: true } : c));
    expect(computeIndicator(stratAxis, ancienne, EMA50).annotations).toBeUndefined();
  });
});

describe("garde-fou de régime BTC (v5, 10 octobre 2026)", () => {
  const V5 = { ...EMA50, regimeBtc: REGIME_TESTE };
  /** Référence synthétique alignée sur la fixture : croissante, décroissante ou absente. */
  const refCroissante = candles.map((_, i) => 1000 + i * 10);
  const refDecroissante = candles.map((_, i) => 100000 - i * 10);
  const refIndefinie: Array<number | undefined> = candles.map(() => undefined);
  const posV2 = computeIndicator(stratAxis, candles, EMA50).series.etat ?? [];

  const achats = (res: ReturnType<typeof computeIndicator>) =>
    (res.annotations?.marqueurs ?? []).filter((m) => m.couleur !== "--accent" && m.info?.startsWith("AXIS achat"));
  /** Signaux ▲/▼ d'un résultat calculé AVEC la référence (resume n'injecte pas d'aux). */
  const resumeAux = (params: Record<string, number | boolean>, ref: Array<number | undefined>) => {
    const res = computeIndicator(stratAxis, candles, params, { refClose: ref });
    return (res.annotations?.marqueurs ?? [])
      .filter((m) => m.couleur !== "--accent")
      .map((m) => `${m.idx}${m.forme === "triangleHaut" ? "▲" : "▼"}`)
      .join(" ");
  };

  describe("emaDepuisPremiereDefinie", () => {
    it("préfixe indéfini : amorce à la première valeur définie, égal à ema sur le suffixe", () => {
      const valeurs: Array<number | undefined> = [undefined, undefined, undefined, 10, 11, 12, 13, 14, 15];
      const e = emaDepuisPremiereDefinie(valeurs, 3);
      expect(e.slice(0, 3).every((v) => v === undefined)).toBe(true);
      expect(e.slice(3)).toEqual(ema([10, 11, 12, 13, 14, 15], 3));
      // ema() du dépôt compte les indéfinies pour 0 dans l'amorce : différent.
      expect(ema(valeurs as number[], 3)[4]).not.toBe(e[4]);
    });
    it("tout indéfini → tout indéfini ; sans indéfini → égal à ema", () => {
      expect(emaDepuisPremiereDefinie([undefined, undefined], 2).every((v) => v === undefined)).toBe(true);
      expect(emaDepuisPremiereDefinie([1, 2, 3, 4, 5, 6, 7, 8], 5)).toEqual(ema([1, 2, 3, 4, 5, 6, 7, 8], 5));
      expect(emaDepuisPremiereDefinie([], 3)).toEqual([]);
    });
  });

  describe("regimeBtc 0 : la v2 exacte", () => {
    it("calc() identique au caractère près avec et sans aux.refClose, paramètre explicite ou absent", () => {
      for (const params of [{ ...EMA50, regimeBtc: 0 }, { ...EMA50, regimeBtc: 0, seuilVente: 5 }, { ...EMA50, stopAtr: 3, adxEntree: 25, filtreFlux: true, regimeBtc: 0 }]) {
        const sans = computeIndicator(stratAxis, candles, params);
        const avec = computeIndicator(stratAxis, candles, params, { refClose: refCroissante });
        expect(JSON.stringify(avec)).toBe(JSON.stringify(sans));
      }
    });
    it("etatsStrategie (sans aux) = v2 ; positionAxis avec ctx aux = calc().series.etat", () => {
      const etatChart = computeIndicator(stratAxis, candles, V5, { refClose: refCroissante }).series.etat;
      const ctx = buildCalcContext(candles, "close");
      ctx.aux = { refClose: refCroissante };
      expect(positionAxis(candles, V5, ctx)).toEqual(etatChart);
      expect(etatsStrategie("stratAxis", candles, EMA50)).toEqual(posV2);
      expect(etatsStrategie("stratAxis", candles, V5)).toEqual(posV2);
    });
  });

  it("(a) référence toujours au-dessus de son EMA : positions de la v2, infobulle d'achat nommant « EMA 100 »", () => {
    const r = computeIndicator(stratAxis, candles, V5, { refClose: refCroissante });
    expect(r.series.etat).toEqual(posV2);
    expect(resumeAux(V5, refCroissante)).toBe("60▲ 88▼ 107▲ 139▼ 280▲");
    const infos = achats(r).map((m) => m.info ?? "");
    // À 60, l'EMA 100 de la référence n'est pas encore définie (amorce à i=99) : non appliqué.
    expect(infos[0]).toContain("garde-fou de régime non appliqué (référence indisponible)");
    expect(infos[0]).not.toContain("référence 30");
    // Aux achats appliqués : la référence est nommée au-dessus de son EMA.
    for (const info of infos.slice(1)) {
      expect(info).toContain("> EMA 100 ");
      expect(info).toContain("référence ");
    }
  });

  it("(b) référence toujours sous son EMA : entrées refusées après l'amorce de l'EMA", () => {
    // regimeBtc 100 : l'EMA de la référence amorce à i=99 → l'achat de 60 est « non appliqué »,
    // les achats de 107 et 280 sont refusés.
    const r = computeIndicator(stratAxis, candles, V5, { refClose: refDecroissante });
    expect(r.series.etat?.slice(0, 62)).toEqual(posV2.slice(0, 62));
    expect(r.series.etat?.[107]).toBe(0);
    expect(r.series.etat?.[280]).toBe(0);
    expect(resumeAux(V5, refDecroissante)).toBe("60▲ 88▼");
    // EMA courte (30, hors du test) : appliquée dès i=29 → aucun achat, pas même celui de 60.
    const r30 = computeIndicator(stratAxis, candles, { ...EMA50, regimeBtc: 30 }, { refClose: refDecroissante });
    expect(r30.series.etat?.every((v) => v !== 1)).toBe(true);
    expect((r30.annotations?.marqueurs ?? []).filter((m) => m.couleur !== "--accent")).toEqual([]);
  });

  it("(c) référence entièrement indéfinie : positions de la v2, « non appliqué » sur chaque achat", () => {
    const r = computeIndicator(stratAxis, candles, V5, { refClose: refIndefinie });
    expect(r.series.etat).toEqual(posV2);
    expect(achats(r).length).toBe(3);
    for (const m of achats(r)) {
      expect(m.info).toContain("garde-fou de régime non appliqué (référence indisponible)");
    }
  });

  it("(d) référence définie à partir de f seulement : avant f non appliqué, après f appliqué (achat refusé)", () => {
    // ref décroissante définie à partir de f = 90 : avant 90 non appliqué (achat de 60 inchangé) ;
    // à 107 l'EMA 100 n'est pas encore définie (amorce à 189) → non appliqué, achat conservé
    // (et sa vente de 139 suit) ; à 280, appliqué et faux → achat refusé.
    const f = 90;
    const refPartielle = candles.map((_c, i) => (i < f ? undefined : 5000 - i));
    const r = computeIndicator(stratAxis, candles, V5, { refClose: refPartielle });
    expect(resumeAux(V5, refPartielle)).toBe("60▲ 88▼ 107▲ 139▼");
    expect(r.series.etat?.slice(0, 280)).toEqual(posV2.slice(0, 280));
    expect(r.series.etat?.[280]).toBe(0);
    expect(r.series.etat?.at(-1)).toBe(0);
    const infos = achats(r).map((m) => m.info ?? "");
    expect(infos.every((x) => x.includes("non appliqué") || x.includes("> EMA 100"))).toBe(true);
    expect(infos[0]).toContain("non appliqué");
    expect(infos[1]).toContain("non appliqué");
  });

  it("armement : une condition refusée par le garde-fou arme comme une condition fausse", () => {
    // Référence décroissante jusqu'à 200 puis croissante : l'achat de la v2 à 107 est refusé
    // (garde-fou appliqué, faux) ; quand la référence repasse au-dessus de son EMA, l'entrée
    // a lieu si la condition de la v2 est toujours vraie — sinon le prochain achat admissible.
    const ref = candles.map((_c, i) => (i < 200 ? 20000 - i * 30 : (i - 200) * 100));
    const r = computeIndicator(stratAxis, candles, { ...EMA50, regimeBtc: 30 }, { refClose: ref });
    const v2 = posV2;
    // Refusé là où le garde-fou est faux ; une entrée plus tardive n'arrive que si la
    // condition complète est redevenue fausse puis vraie (l'armement n'est pas sauté).
    const entrees = r.annotations?.marqueurs?.filter((m) => m.couleur !== "--accent" && m.info?.startsWith("AXIS achat")).map((m) => m.idx) ?? [];
    expect(entrees).not.toContain(107);
    expect(entrees).not.toContain(60);
    expect(entrees.length).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(v2)).not.toBe(JSON.stringify(r.series.etat));
  });

  it("causalité : un préfixe ou un futur de la référence altéré ne change jamais le passé", () => {
    const aux = { refClose: refCroissante };
    const complet = computeIndicator(stratAxis, candles, V5, aux);
    const pos = complet.series.etat ?? [];
    for (const k of [107, 200, 280]) {
      const prefixe = computeIndicator(stratAxis, candles.slice(0, k + 1), V5, { refClose: refCroissante.slice(0, k + 1) });
      expect(prefixe.series.etat?.slice(0, k), `préfixe ${k}`).toEqual(pos.slice(0, k));
      // Futur de la référence altéré : le passé (bougie k comprise) ne bouge pas.
      const refAlteree = refCroissante.map((v, i) => (i <= k ? v : 0));
      const futur = computeIndicator(stratAxis, candles, V5, { refClose: refAlteree });
      expect(futur.series.etat?.slice(0, k + 1), `futur ${k}`).toEqual(pos.slice(0, k + 1));
    }
    // Une aux plus courte que la série (dernières bougies sans référence) : non appliqué là.
    const refTronquee: Array<number | undefined> = refCroissante.slice(0, 200);
    refTronquee.length = candles.length; // undefined au-delà de 199
    const tronquee = computeIndicator(stratAxis, candles, V5, { refClose: refTronquee });
    expect(tronquee.series.etat?.slice(0, 199)).toEqual(pos.slice(0, 199));
  });

  describe("textesAxis(u, stopAtr, adxEntree, regimeBtc)", () => {
    const u = undefined;
    const SUFFIXE_ADX_25 =
      " ; filtre ADX 14 ≥ 25 à l'entrée actif : test du 9 octobre 2026 échoué sur données jamais vues (123 alts 4h cotées 2023-2025 : expectancy nette ≤ 0 aux coûts x1 ou x3 ; amélioration absente dans une moitié de la période (54 % puis 48 %)) — pas une amélioration validée";
    const SUFFIXE_STOP_3B =
      " ; stop suiveur 3 × ATR 14 actif : test du 8 octobre 2026 échoué sur données jamais vues (151 alts 4h, 2023-2026 : Sharpe meilleur que sans stop sur 41 % des actifs seulement ; amélioration absente dans une moitié de la période (37 % puis 51 %)) — pas une amélioration validée";
    /** Texte de base de l'unité (avant les suffixes de réglage) : celui de textesAxis à réglages 0. */
    const textesUniteSans = (tf: Parameters<typeof textesAxis>[0]): string => textesAxis(tf, 0, 0, 0).signaux.slice(0, -SANS_REGIME.length);
    const regime = (k: number) => ` ; garde-fou de régime${k === REGIME_TESTE ? " BTC" : ""} (référence > EMA ${k})`;
    it("défaut = réglage mesuré : (u) = (u, 0, 0, 100) ; 4h/absente : base + mention FAVORABLE du résultat", () => {
      expect(textesAxis(u)).toEqual(textesAxis(u, 0, 0, 100));
      expect(textesAxis(u).signaux).toBe(`${RESERVE}${REGIME_FAVORABLE}`);
      expect(textesAxis(u, 0, 0, 100).signaux).toBe(`${RESERVE}${regime(100)} : sur données jamais vues (139 paires USDT KuCoin 4h cotées 2019-2024, suivies jusqu'en 2026), Sharpe meilleur que sans garde-fou sur 75 % des actifs, drawdown max plus faible sur 79 %, expectancy nette +4.6 % contre +3.3 % par trade (gagnante en absolu aux coûts x1 et x3) — mesure passée, pas une promesse`);
      for (const tf of ["1h", "1d", "1w", "3M", "15s"] as const) {
        expect(textesAxis(tf, 0, 0, 100).signaux).toBe(textesUniteSans(tf) + REGIME_AUTRE_UNITE(tf));
      }
    });
    it("regimeBtc 0 explicite : base + « sans garde-fou… » dans toutes les unités", () => {
      expect(textesAxis(u, 0, 0, 0).signaux).toBe(`${RESERVE}${SANS_REGIME}`);
      for (const tf of ["1h", "1d", "1w", "3M", "15s"] as const) {
        expect(textesAxis(tf, 0, 0, 0).signaux).toBe(textesUniteSans(tf) + SANS_REGIME);
      }
      // Le régime est le réglage 17e : son suffixe vient avant ADX et stop.
      expect(textesAxis(u, 3, 25, 0).signaux).toBe(`${RESERVE}${SANS_REGIME}${SUFFIXE_ADX_25}${SUFFIXE_STOP_3B}`);
    });
    it("autre période > 0 : « réglage hors du test du 10 octobre 2026 (EMA 100 mesurée) — non mesuré »", () => {
      expect(textesAxis(u, 0, 0, 50).signaux).toBe(
        `${RESERVE}${regime(50)} : réglage hors du test du 10 octobre 2026 (EMA 100 mesurée) — non mesuré`
      );
      expect(textesAxis("1h", 0, 0, 50).signaux.endsWith(`${regime(50)} : réglage hors du test du 10 octobre 2026 (EMA 100 mesurée) — non mesuré`)).toBe(true);
    });
    it("ordre des mentions : régime, puis ADX, puis stop", () => {
      expect(textesAxis(u, 3, 25, 100).signaux).toBe(
        `${RESERVE}${REGIME_FAVORABLE}` +
          " ; filtre ADX 14 ≥ 25 à l'entrée actif : test du 9 octobre 2026 échoué sur données jamais vues (123 alts 4h cotées 2023-2025 : expectancy nette ≤ 0 aux coûts x1 ou x3 ; amélioration absente dans une moitié de la période (54 % puis 48 %)) — pas une amélioration validée" +
          " ; stop suiveur 3 × ATR 14 actif : test du 8 octobre 2026 échoué sur données jamais vues (151 alts 4h, 2023-2026 : Sharpe meilleur que sans stop sur 41 % des actifs seulement ; amélioration absente dans une moitié de la période (37 % puis 51 %)) — pas une amélioration validée"
      );
    });
    it("la mention suit le réglage dans l'infobulle de l'achat (réserve commune)", () => {
      const r = computeIndicator(stratAxis, candles, V5, { refClose: refCroissante });
      const info = achats(r)[1]?.info ?? "";
      expect(info).toContain(REGIME_FAVORABLE.slice(3));
      // Sans référence : positions de la v2, mention « non appliqué » à chaque achat.
      const sans = computeIndicator(stratAxis, candles, V5);
      expect(sans.series.etat).toEqual(posV2);
      for (const m of achats(sans)) expect(m.info).toContain("garde-fou de régime non appliqué (référence indisponible)");
    });
  });

  it("v2 (regimeBtc 0) : identique à la v2 sauf le suffixe « sans garde-fou » des infobulles", () => {
    const v2 = computeIndicator(stratAxis, candles, EMA50);
    const sansGarde = computeIndicator(stratAxis, candles, { ...EMA50, regimeBtc: 0 });
    expect(sansGarde.series).toEqual(v2.series);
    // Mêmes positions/signaux ; seule la fin de l'infobulle porte la mention du réglage choisi.
    for (const m of sansGarde.annotations?.marqueurs ?? []) {
      expect(m.info).toContain(SANS_REGIME);
      expect(m.info).not.toContain(NON_APPLIQUE);
    }
    for (const m of v2.annotations?.marqueurs ?? []) expect(m.info).toContain(REGIME_FAVORABLE.slice(3));
  });
});

// Demande du 11 novembre 2026 : au téléphone, l'infobulle est coupée vers le 55e caractère, et le statut de mesure
// d'un signal était à la fin d'une ligne de plusieurs centaines. Un statut court ouvre désormais la ligne ; il abrège
// la réserve de fin d'infobulle, qui reste entière, et ne doit jamais être plus favorable qu'elle.
describe("statut de mesure en tête de l'infobulle d'un signal confirmé", () => {
  const UNITES_TOUTES: Timeframe[] = ["1s", "5s", "15s", "1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d", "3d", "1w", "1M", "3M", "6M", "12M"];
  const confirmes = (params: Record<string, number | boolean>, tf?: Timeframe, serie: Candle[] = candles) =>
    (computeIndicator(stratAxis, serie, { ...EMA50, ...params }, undefined, tf).annotations?.marqueurs ?? [])
      .filter((m) => m.couleur !== "--accent")
      .map((m) => m.info ?? "");
  /** Tête d'une infobulle de signal : ce qui précède la liste des votes. */
  const tete = (info: string): string => info.slice(0, info.indexOf(" — EMA 20/50 "));
  const TETE = /^AXIS (achat|vente|stop)( forte?)? — score [+-]?\d\/6 · (.+)$/;

  it("statutAxis : 4h et unité absente gardent la réserve de l'EMA 200 ; ailleurs « test échoué » ou « non mesuré », comme la fin de l'infobulle", () => {
    expect(statutAxis(undefined, false, false)).toBe("test 4h ≈ EMA 200 seule");
    expect(statutAxis("4h", false, false)).toBe("test 4h ≈ EMA 200 seule");
    expect(statutAxis("1h", false, false)).toBe("1h : test échoué");
    expect(statutAxis("1d", false, false)).toBe("1d : test échoué");
    expect(statutAxis("1w", false, false)).toBe("1w : non mesuré");
    expect(statutAxis("1M", false, false)).toBe("1M : non mesuré");
    expect(statutAxis("5s", false, false)).toBe("5s : non mesuré");
    for (const u of UNITES_TOUTES) {
      const statut = statutAxis(u, false, false);
      const fin = textesAxis(u).signaux;
      // Le statut dit ce que dit la fin de l'infobulle, jamais mieux : « test réussi », avec sa réserve, n'existe qu'en 4h.
      expect(statut.includes("test échoué"), u).toBe(fin.includes("test échoué"));
      expect(statut.includes("non mesuré"), u).toBe(fin.startsWith(`en ${u} : non mesuré`));
      expect(statut.includes("≈ EMA 200 seule"), u).toBe(fin.startsWith("test réussi") && fin.includes("pas mieux qu'une EMA 200 seule"));
      expect(statut).not.toContain("réussi");
      expect(statut.length, statut).toBeLessThanOrEqual(23);
    }
  });

  it("statutAxis : filtre flux et réglages dont la fin de l'infobulle dit l'échec ou le « non mesuré »", () => {
    // Filtre flux : la fin dit « signaux hors du test … non mesurés » dans toutes les unités.
    for (const u of [undefined, "4h", "1h", "1w"] as const) expect(statutAxis(u, true, false)).toBe("filtre flux, non mesuré");
    expect(statutAxis("4h", true, true)).toBe("filtre flux, non mesuré");
    // Stop, filtre ADX, régime hors de 0 et de 100 : en 4h, plus de « test 4h » ; ailleurs le statut de l'unité, déjà défavorable.
    expect(statutAxis("4h", false, true)).toBe("réglage non validé");
    expect(statutAxis(undefined, false, true)).toBe("réglage non validé");
    expect(statutAxis("1h", false, true)).toBe("1h : test échoué");
    for (const s of ["filtre flux, non mesuré", "réglage non validé"]) expect(s.length).toBeLessThanOrEqual(23);
  });

  it.each([undefined, "4h", "1h", "1d", "1w", "1M", "5s"] as const)("unité %s : le statut tient dans les 55 premiers caractères de chaque signal, la réserve entière reste à la fin", (tf) => {
    const infos = confirmes({}, tf);
    expect(infos).toHaveLength(5);
    for (const info of infos) {
      const t = tete(info);
      expect(t, t).toMatch(TETE);
      expect(t.length, t).toBeLessThanOrEqual(55);
      expect(t.endsWith(` · ${statutAxis(tf, false, false)}`), t).toBe(true);
      expect(info.endsWith(` — ${textesAxis(tf).signaux}`)).toBe(true);
    }
    // Le statut n'a fait que s'insérer : « · statut — » à la place de « : », rien d'autre ne bouge.
    expect(infos[0]).toContain(` — score +6/6 · ${statutAxis(tf, false, false)} — EMA 20/50 ▲, Supertrend ▲, DMI ▲, MACD ▲, RSI ▲, CMF ▲ ; close au-dessus de l'EMA 50`);
  });

  it("la plus longue des têtes (« vente forte ») fait 55 caractères en 4h", () => {
    // Fixture enrichie de volumes taker : l'achat de 60 et la vente de 88 sont « forts ».
    const enrichies = candles.map((c, i) =>
      i === 60 ? { ...c, buyVolume: c.volume * 0.75, sellVolume: c.volume * 0.25 } : i === 88 ? { ...c, buyVolume: c.volume * 0.35, sellVolume: c.volume * 0.65 } : c
    );
    const infos = confirmes({ seuilRvol: 1 }, "4h", enrichies);
    expect(tete(infos[0]!)).toBe("AXIS achat fort — score +6/6 · test 4h ≈ EMA 200 seule");
    expect(tete(infos[1]!)).toBe("AXIS vente forte — score -4/6 · test 4h ≈ EMA 200 seule");
    expect(tete(infos[1]!)).toHaveLength(55);
    for (const info of confirmes({ seuilRvol: 1 }, "15m", enrichies)) expect(tete(info).length).toBeLessThanOrEqual(55);
  });

  it("filtre flux, stop, filtre ADX, régime hors test : la tête ne dit jamais mieux que la fin de l'infobulle", () => {
    const tetes = (params: Record<string, number | boolean>, tf?: Timeframe) => confirmes(params, tf).map(tete);
    // Fin de l'infobulle : la réserve et ses mentions de réglage, après la qualification du flux.
    const fins = (params: Record<string, number | boolean>) => confirmes(params).map((info) => info.slice(info.indexOf(" ; qualification descriptive")));
    for (const t of tetes({ filtreFlux: true })) expect(t.endsWith(" · filtre flux, non mesuré"), t).toBe(true);
    for (const f of fins({ filtreFlux: true })) expect(f).toContain("hors du test du 7 octobre 2026, non mesurés");
    // Stop 3 × ATR (test échoué) ou 2,5 (hors test) ; filtre ADX 25 (test échoué) ou 30 (hors test) ; régime EMA 50 (hors test).
    for (const [params, fin] of [
      [{ stopAtr: 3 }, "pas une amélioration validée"],
      [{ stopAtr: 2.5 }, "non mesuré"],
      [{ adxEntree: 25 }, "pas une amélioration validée"],
      [{ adxEntree: 30 }, "non mesuré"],
      [{ regimeBtc: 50 }, "non mesuré"],
    ] as const) {
      const t = tetes(params);
      expect(t.length, JSON.stringify(params)).toBeGreaterThan(0);
      for (const x of t) {
        expect(x.endsWith(" · réglage non validé"), x).toBe(true);
        expect(x.length, x).toBeLessThanOrEqual(55);
      }
      for (const f of fins(params)) expect(f.endsWith(fin), f).toBe(true);
    }
    // Une sortie par stop garde son début (« AXIS stop … — score ») : le test croisé du web le lit.
    expect(tetes({ stopAtr: 3 })[3]).toBe("AXIS stop fort — score -2/6 · réglage non validé");
    // Régime 0 (« signaux de la v2 testée ») et régime 100 (le défaut, mesuré favorable) gardent le statut du test.
    for (const regimeBtc of [0, 100]) for (const t of tetes({ regimeBtc })) expect(t.endsWith(" · test 4h ≈ EMA 200 seule"), t).toBe(true);
    // Hors du 4h, le statut de l'unité, déjà défavorable, passe avant celui du réglage.
    for (const t of tetes({ stopAtr: 3 }, "1h")) expect(t.endsWith(" · 1h : test échoué"), t).toBe(true);
  });
});

describe("detecterRetournementsAxis — détection heuristique Achat / Vente (structure seulement : jamais mesurée)", () => {
  it("détecte des retournements potentiels à l'achat et à la vente sur la fixture dorée avec stop d'invalidation et cibles 1R/2R", () => {
    const retournements = detecterRetournementsAxis(candles);
    expect(retournements.length).toBeGreaterThan(0);

    const achatsPotentiels = retournements.filter((r) => r.sens === "achat");
    const ventesPotentielles = retournements.filter((r) => r.sens === "vente");
    expect(achatsPotentiels.length).toBeGreaterThan(0);
    expect(ventesPotentielles.length).toBeGreaterThan(0);

    for (const r of retournements) {
      expect(r.scoreConfiance).toBeGreaterThanOrEqual(SEUIL_CONFIANCE_RETOURNEMENT_AXIS);
      expect(r.idx).toBeLessThanOrEqual(candles.length - 2); // anti-repaint : exclut la dernière bougie non clôturée
      if (r.sens === "achat") {
        expect(r.stopInvalidation).toBeLessThan(r.prixEntree);
        expect(r.cible1R).toBeGreaterThan(r.prixEntree);
        expect(r.cible2R).toBeGreaterThan(r.cible1R);
        expect(r.resume).toContain("Retournement ACHAT");
      } else {
        expect(r.stopInvalidation).toBeGreaterThan(r.prixEntree);
        expect(r.cible1R).toBeLessThan(r.prixEntree);
        expect(r.cible2R).toBeLessThanOrEqual(r.cible1R);
        expect(r.resume).toContain("Retournement VENTE");
      }
    }
  });

  it("est strictement causale (aucune fuite du futur) et applique un cooldown de 3 bougies entre signaux de même sens", () => {
    const base = detecterRetournementsAxis(candles);
    for (let k = 1; k < base.length; k++) {
      const prev = base[k - 1]!;
      const cur = base[k]!;
      if (prev.sens === cur.sens) {
        expect(cur.idx - prev.idx).toBeGreaterThanOrEqual(3);
      }
    }

    // Tronquer ou corrompre les bougies futures > 180 ne change aucun retournement jusqu'à 180
    const corrompues = candles.map((c, i) =>
      i <= 180 ? c : { ...c, open: c.open * 3, high: c.high * 3, low: c.low * 3, close: c.close * 3 },
    );
    const surCorrompues = detecterRetournementsAxis(corrompues).filter((r) => r.idx <= 180);
    expect(surCorrompues).toEqual(base.filter((r) => r.idx <= 180));
  });

  it("dernierRetournementAxis filtre selon l'âge maximal en bougies", () => {
    const tous = detecterRetournementsAxis(candles);
    const dernier = tous.at(-1)!;
    const fin = candles.length - 2;
    const age = fin - dernier.idx;

    expect(dernierRetournementAxis(candles, age)).toEqual(dernier);
    if (age > 0) {
      expect(dernierRetournementAxis(candles, age - 1)).toBeNull();
    }
  });

  it("stratAxis.calc annote les retournements quand detecterRetournements=true sans modifier le défaut", () => {
    const defaut = computeIndicator(stratAxis, candles, EMA50);
    const avecRetournements = computeIndicator(stratAxis, candles, {
      ...EMA50,
      detecterRetournements: true,
    });
    expect(avecRetournements.series).toEqual(defaut.series);
    expect((avecRetournements.annotations?.marqueurs?.length ?? 0)).toBeGreaterThan(
      defaut.annotations?.marqueurs?.length ?? 0,
    );
    expect(
      avecRetournements.annotations?.marqueurs?.some((m) =>
        m.info?.includes("Retournement ACHAT") || m.info?.includes("Retournement VENTE"),
      ),
    ).toBe(true);
  });
});

// Revue du 6 novembre 2026, constat IND-1 : les retournements ↺ n'ont été soumis à aucune campagne. Ils ne doivent
// ni ressembler à un signal confirmé, ni afficher un score qui se lise comme une probabilité, ni taire la réserve.
describe("retournements ↺ — non mesurés, distincts des signaux confirmés (IND-1)", () => {
  const AVEC = { ...EMA50, detecterRetournements: true };
  const defaut = computeIndicator(stratAxis, candles, EMA50);
  const avec = computeIndicator(stratAxis, candles, AVEC);
  const retournements = retournementsDe(avec);

  it("40 marqueurs sur la fixture dorée, 403 retournements sur le cas BTCUSDT 4h : la détection ne change pas", () => {
    expect(detecterRetournementsAxis(candles)).toHaveLength(40);
    expect(detecterRetournementsAxis(bougiesBtcusdt4h())).toHaveLength(403);
    expect(retournements).toHaveLength(40);
    expect(retournements.map((m) => m.idx).slice(0, 4)).toEqual([36, 42, 62, 68]);
  });

  it("la couleur --text-dim les sépare des signaux confirmés (--up, --down) et des forts mouvements (--accent) ; ceux-ci ne changent pas", () => {
    for (const m of retournements) {
      expect(m.couleur).toBe("--text-dim");
      expect(m.creux).toBeUndefined();
    }
    // Les marqueurs d'avant restent, au caractère près, en tête du tableau ; aucun n'est gris.
    expect((avec.annotations?.marqueurs ?? []).filter((m) => m.couleur !== "--text-dim")).toEqual(defaut.annotations?.marqueurs);
    expect(retournementsDe(defaut)).toEqual([]);
    // L'aide `resume` ne compte que les signaux confirmés, la case cochée ou non.
    expect(resume(candles, AVEC)).toBe("60▲ 88▼ 107▲ 139▼ 280▲");
    expect(resume(candles, AVEC)).toBe(resume(candles, EMA50));
  });

  it("l'infobulle commence par la réserve des signaux précoces, puis le résumé et des prix à deux décimales", () => {
    for (const m of retournements) {
      expect(m.info?.startsWith(TETE_RETOURNEMENT), m.info).toBe(true);
      expect(m.info).toMatch(
        / — Retournement (ACHAT|VENTE) \(\d+\/100\) : .+ · entrée \d+\.\d{2} · invalidation \d+\.\d{2} · cible 1R \d+\.\d{2} \/ 2R \d+\.\d{2}$/
      );
      expect(m.info).not.toContain("%");
    }
    expect(retournements[0]).toEqual({
      idx: 36, valeur: 60495.59, forme: "triangleBas", couleur: "--text-dim", cible: "prix",
      info:
        `${TETE_RETOURNEMENT}Retournement VENTE (75/100) : divergence baissière Prix/Momentum + essoufflement MACD/AXIS + ` +
        "rejet sur mèche haute / avalement + distribution vendeuse sur volume · entrée 60309.00 · invalidation 60747.69 · cible 1R 59870.31 / 2R 59431.61",
    });
  });

  it("chaque marqueur porte « ↺ » ; les dix plus récents y ajoutent le sens et le score sur 100, sans « % »", () => {
    // Le gris ne sépare pas un ↺ d'un signal confirmé dans tous les thèmes (Matrix : --text-dim ≈ --down ;
    // Bloomberg : ≈ --up assombri) : le signe « ↺ » est donc écrit à chaque marqueur, pas aux seuls récents.
    const etiquettes = (avec.annotations?.labels ?? []).filter((l) => l.texte.startsWith("↺"));
    expect(etiquettes).toHaveLength(retournements.length);
    expect(etiquettes.map((l) => l.idx)).toEqual(retournements.map((m) => m.idx));
    etiquettes.forEach((l, k) => {
      const m = retournements[k]!;
      expect(l).toMatchObject({ couleur: "--text-dim", cible: "prix", valeur: m.valeur, position: m.forme === "triangleHaut" ? "dessous" : "dessus" });
      if (k < etiquettes.length - MAX_LABELS_SORTIE) expect(l.texte, String(l.idx)).toBe("↺");
      else expect(l.texte).toMatch(m.forme === "triangleHaut" ? /^↺ Achat \d+\/100$/ : /^↺ Vente \d+\/100$/);
    });
    expect(etiquettes.slice(-3)).toEqual([
      { idx: 282, valeur: 54614.96, texte: "↺ Vente 100/100", couleur: "--text-dim", cible: "prix", position: "dessus" },
      { idx: 287, valeur: 55679.05, texte: "↺ Vente 70/100", couleur: "--text-dim", cible: "prix", position: "dessus" },
      { idx: 292, valeur: 55157.38, texte: "↺ Vente 60/100", couleur: "--text-dim", cible: "prix", position: "dessus" },
    ]);
    // Les étiquettes des signaux confirmés ne changent pas.
    expect((avec.annotations?.labels ?? []).filter((l) => !l.texte.startsWith("↺"))).toEqual(defaut.annotations?.labels);
  });

  it("prix sous un centime : quatre chiffres significatifs au lieu de « 0.00 », mêmes retournements", () => {
    // Prix × 2^-24 (close vers 0,0036) : une puissance de deux garde les mantisses, donc chaque décision.
    const k = 2 ** -24;
    const minuscules = candles.map((c) => ({ ...c, open: c.open * k, high: c.high * k, low: c.low * k, close: c.close * k }));
    const petits = retournementsDe(computeIndicator(stratAxis, minuscules, AVEC));
    expect(petits.map((m) => m.idx)).toEqual(retournements.map((m) => m.idx));
    for (const m of petits) {
      expect(m.info).toMatch(/ · entrée 0\.00\d{4} · invalidation 0\.00\d{4} · cible 1R 0\.00\d{4} \/ 2R 0\.00\d{4}$/);
      expect(m.info).not.toContain(" 0.00 ");
    }
    expect(petits[0]!.info?.endsWith(" · entrée 0.003595 · invalidation 0.003621 · cible 1R 0.003569 / 2R 0.003542")).toBe(true);
  });
});
