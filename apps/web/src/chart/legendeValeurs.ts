import type { IndicatorDef, IndicatorOutput, IndicatorResult } from "@axiom/types";

/** Sous ce seuil, les commandes se replient pour laisser la place aux chiffres. */
export const LARGEUR_LEGENDE = 720;

// Valeurs déjà exprimées en pourcentage par le calcul, même si le nom de
// l'oscillateur ne porte pas son unité. %B et %K, entre autres, ont leur propre convention.
const POURCENT = new Set([
  "roc", "ppo", "volumeOsc", "trix", "takerNetPct", "parkinsonVol", "garmanKlassVol", "rogersSatchellVol", "yangZhangVol",
]);
export const MONTANTS_USD = new Set([
  "openInterest", "fundingNotional", "liqParBougie", "stablecoinSupply", "stablecoinPrint", "nrpl",
]);

// Le moteur peut déplacer une paire nom/valeur sur une nouvelle ligne,
// mais pas la couper. À 320 px, environ 170 px restent avant les commandes.
const NOMS_COURTS: Record<string, Record<string, string>> = {
  stablecoinSupply: { stablecoinSupply: "Offre" },
  stablecoinPrint: { hausse: "Hausse", baisse: "Baisse", partiel: "Partiel", moyenne: "Moyenne" },
  macd: { hist: "Hist.", signal: "Sig." },
  bollinger: { upper: "Haute", lower: "Basse", basis: "Milieu" },
};

export function estFluxLiquidations(id: string): boolean {
  return id === "liqParBougie" || id === "liquidationsOi";
}

/** Le zéro est une mesure. Ni une absence, ni l'arrondi d'un flux minuscule. */
function nombre(v: number, precision: number): string {
  if (v === 0) return "0";
  const ordre = Math.floor(Math.log10(Math.abs(v)));
  if (ordre < -8) return v.toExponential(2);
  // Au moins trois chiffres significatifs sur les fractions, jusqu'à 10 décimales.
  return v.toFixed(Math.max(precision, 2 - ordre)).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/** Traduction des états discrets, uniquement si la donnée existe à la bougie lue. */
function etat(id: string, series: IndicatorResult["series"], idx: number, compact: boolean): string {
  if (id === "supertrend" || id === "halfTrend") {
    const sens = series.direction?.[idx];
    return sens === 1 ? " · haussier" : sens === -1 ? " · baissier" : "";
  }
  if (id === "hashRibbons") {
    const regime = series.regime?.[idx];
    return regime === -1 ? " · capitulation" : regime === 1 ? " · reprise" : regime === 0 ? " · neutre" : "";
  }
  if (id === "ttmSqueeze") {
    const actif = series.on?.[idx];
    if (compact && (actif === 1 || actif === 0)) return actif ? " · squeeze oui" : " · squeeze non";
    return actif === 1 ? " · compression active" : actif === 0 ? " · hors compression" : "";
  }
  return "";
}

/** L'unité reste liée au chiffre en cas de retour à la ligne dans KLineChart. */
export function valeurLegende(
  def: IndicatorDef, sortie: IndicatorOutput, series: IndicatorResult["series"], idx: number,
  precision: number, abreger: (v: number) => string, compact: boolean,
): string | null {
  const v = series[sortie.key]?.[idx];
  if (v === undefined || !Number.isFinite(v)) return null;

  const id = def.id;
  let nom = sortie.name;
  let unite = "";
  // Même fraction que l'axe et les seuils d'alerte, avec son équivalent en %.
  if (id === "fundingRate") return `${compact ? "Taux" : "Funding"} ${nombre(v, 6)} (${nombre(v * 100, 4)} %)`;
  if (id === "narrowRange") return `${sortie.key === "inside" ? "Inside" : "NR"} ${v === 1 ? "oui" : "non"}`;
  if (id === "hashRibbons") nom = "Ratio";
  if (estFluxLiquidations(id)) {
    // Le signe des barres indique le côté. Les montants sont positifs, seul
    // le solde garde un signe. Même sens dans LIQ et dans la fenêtre Dérivés.
    const montant = sortie.key === "net" ? v : Math.abs(v);
    const cote = sortie.key === "longs" ? "Longs" : sortie.key === "shorts" ? "Shorts"
      : sortie.key === "total" ? "Total" : "Solde";
    if (id === "liquidationsOi") return `${cote} ${nombre(montant, 2)} %${compact ? " OI" : " de l’OI"}`;
    const chiffre = Math.abs(montant) >= 1e3 ? abreger(montant) : nombre(montant, 2);
    return `${cote} ${chiffre} USD`;
  }
  if (id === "elderImpulse") return `Impulsion ${v > 0 ? "haussière" : v < 0 ? "baissière" : "mixte"}`;

  if (MONTANTS_USD.has(id)) unite = " USD";
  if (POURCENT.has(id) || / (?:%|\(%\))$/.test(nom)) {
    nom = nom.replace(/ (?:%|\(%\))$/, "");
    unite = " %";
  }
  // Différence entre deux pourcentages ou dispersion des taux, en points.
  if (id === "smartRetailSpread") {
    nom = compact ? "Écart" : nom;
    unite = " pts";
  }
  if (id === "fundingDispersion") unite = sortie.key === "sigma" ? " pts" : " %";
  if (id === "primeVol") {
    if (sortie.key === "dvol") unite = " %";
    if (sortie.key === "vrp") unite = " pts";
  }
  if (id === "relativeVolume" || id === "rvolSeasonal") {
    nom = "RVOL";
    unite = "×";
  }
  if (id === "macd" && sortie.key === "hist") nom = "Histogramme";
  if (compact) nom = NOMS_COURTS[id]?.[sortie.key] ?? nom;
  if (compact && id === "gmma") nom = nom.replace("EMA ", "E");
  if (compact && id === "ttmSqueeze") {
    nom = "Mom.";
    precision = 2;
  }
  if (compact && def.pane === "separate" && def.precision === undefined) precision = 2;
  const valeur = Math.abs(v) >= 1e6 && def.pane === "separate" ? abreger(v) : nombre(v, precision);
  return `${nom} ${valeur}${unite}${etat(id, series, idx, compact)}`;
}
