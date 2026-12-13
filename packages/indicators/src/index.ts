/**
 * @axiom/indicators — point d'entrée public du package.
 * Source de vérité unique des indicateurs (TS pur, voir BUILD-CONTRACT.md).
 */

export * from "./utils";
export * from "./utils-session";
export * from "./utils-aux";
export * from "./utils-divergence";
export * from "./utils-annotations";
export * from "./utils-fabrique-divergence";
export * from "./utils-fabrique-strategie";
export * from "./orderflow/divergenceSpotPerp";
export * from "./engine";
export * from "./registry";
export * from "./timeframes";
export { rvolSeasonal } from "./volume/rvolSeasonal";
export { downsideVariance } from "./volatility/downsideVariance";
export { calculerDispersionFunding } from "./derivatives/fundingDispersion";
export {
  detecterRetournementsAxis,
  dernierRetournementAxis,
  SEUIL_CONFIANCE_RETOURNEMENT_AXIS,
  MAX_RETOURNEMENTS_AXIS,
  statutAxis,
  modeSignalAxis,
  REGIME_TESTE,
  type RetournementPotentielAxis,
  type ComposantesRetournementAxis,
} from "./strategy/stratAxis";
