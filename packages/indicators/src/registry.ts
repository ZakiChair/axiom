/**
 * @axiom/indicators — registry.ts
 *
 * Registre central des indicateurs disponibles.
 * Câblage final : importe chaque `IndicatorDef` depuis son fichier dédié et
 * peuple la liste `INDICATORS`. `getIndicator` permet la résolution par id.
 *
 * Indicateurs câblés (TS pur, source de vérité unique — cf. BUILD-CONTRACT).
 * Le compte exact n'est pas figé ici : voir registry.test.ts.
 */

import type { IndicatorDef } from "@axiom/types";

// — trend —
import { adx } from "./trend/adx";
import { alma } from "./trend/alma";
import { aroon } from "./trend/aroon";
import { coppock } from "./trend/coppock";
import { dema } from "./trend/dema";
import { dpo } from "./trend/dpo";
import { ema } from "./trend/ema";
import { frama } from "./trend/frama";
import { hma } from "./trend/hma";
import { ichimoku } from "./trend/ichimoku";
import { kama } from "./trend/kama";
import { kst } from "./trend/kst";
import { macd } from "./trend/macd";
import { mcginley } from "./trend/mcginley";
import { psar } from "./trend/psar";
import { schaff } from "./trend/schaff";
import { sma } from "./trend/sma";
import { smma } from "./trend/smma";
import { supertrend } from "./trend/supertrend";
import { t3 } from "./trend/t3";
import { tema } from "./trend/tema";
import { trix } from "./trend/trix";
import { vortex } from "./trend/vortex";
import { vwma } from "./trend/vwma";
import { waveTrend } from "./trend/waveTrend";
import { wma } from "./trend/wma";
import { zlema } from "./trend/zlema";
import { linreg } from "./trend/linreg";
import { efficiencyRatio } from "./trend/efficiencyRatio";
import { sslChannel } from "./trend/sslChannel";
import { halfTrend } from "./trend/halfTrend";
import { waddahAttar } from "./trend/waddahAttar";
import { heikinAshi } from "./trend/heikinAshi";
import { elderImpulse } from "./trend/elderImpulse";
import { gmma } from "./trend/gmma";
import { gannHilo } from "./trend/gannHilo";

// — momentum —
import { accelerator } from "./momentum/accelerator";
import { awesome } from "./momentum/awesome";
import { bop } from "./momentum/bop";
import { cci } from "./momentum/cci";
import { cmo } from "./momentum/cmo";
import { connorsRsi } from "./momentum/connorsRsi";
import { easeOfMovement } from "./momentum/easeOfMovement";
import { elderRay } from "./momentum/elderRay";
import { fisher } from "./momentum/fisher";
import { forceIndex } from "./momentum/forceIndex";
import { mfi } from "./momentum/mfi";
import { momentum } from "./momentum/momentum";
import { ppo } from "./momentum/ppo";
import { roc } from "./momentum/roc";
import { rsi } from "./momentum/rsi";
import { rvi } from "./momentum/rvi";
import { stochRsi } from "./momentum/stochRsi";
import { stochastic } from "./momentum/stochastic";
import { tsi } from "./momentum/tsi";
import { ultimateOsc } from "./momentum/ultimateOsc";
import { williamsR } from "./momentum/williamsR";
import { qqe } from "./momentum/qqe";
import { smi } from "./momentum/smi";
import { randomWalk } from "./momentum/randomWalk";
import { fearGreed } from "./momentum/fearGreed";
import { disparity } from "./momentum/disparity";
import { btcDominance } from "./momentum/btcDominance";
import { kdj } from "./momentum/kdj";

// — volatility —
import { atr } from "./volatility/atr";
import { atrRegime } from "./volatility/atrRegime";
import { narrowRange } from "./volatility/narrowRange";
import { rollingDrawdown } from "./volatility/rollingDrawdown";
import { timeUnderWater } from "./volatility/timeUnderWater";
import { martinRatio } from "./volatility/martinRatio";
import { returnAutocorrelation } from "./statistical/returnAutocorrelation";
import { bbBandwidth } from "./volatility/bbBandwidth";
import { bbPercentB } from "./volatility/bbPercentB";
import { bollinger } from "./volatility/bollinger";
import { chaikinVol } from "./volatility/chaikinVol";
import { donchian } from "./volatility/donchian";
import { envelopes } from "./volatility/envelopes";
import { historicalVol } from "./volatility/historicalVol";
import { keltner } from "./volatility/keltner";
import { massIndex } from "./volatility/massIndex";
import { relativeVolatilityIndex } from "./volatility/relativeVolatilityIndex";
import { rv } from "./volatility/rv";
import { stdErrorBands } from "./volatility/stdErrorBands";
import { stddev } from "./volatility/stddev";
import { ttmSqueeze } from "./volatility/ttmSqueeze";
import { atrPct } from "./volatility/atrPct";
import { parkinsonVol } from "./volatility/parkinsonVol";
import { choppiness } from "./volatility/choppiness";
import { ulcerIndex } from "./volatility/ulcerIndex";
import { hurst } from "./volatility/hurst";
import { vhf } from "./volatility/vhf";
import { priceZScore } from "./volatility/priceZScore";
import { downsideVariance } from "./volatility/downsideVariance";
import { garmanKlassVol } from "./volatility/garmanKlassVol";
import { rogersSatchellVol } from "./volatility/rogersSatchellVol";
import { yangZhangVol } from "./volatility/yangZhangVol";
import { skewKurt } from "./volatility/skewKurt";
import { corwinSchultz } from "./volatility/corwinSchultz";
import { primeVol } from "./volatility/primeVol";

// — statistical —
import { rollingCorrelation } from "./statistical/rollingCorrelation";
import { betaRef } from "./statistical/betaRef";
import { downsideCorrelation } from "./statistical/downsideCorrelation";
import { downsideBeta } from "./statistical/downsideBeta";
import { spreadZScore } from "./statistical/spreadZScore";
import { cointegrationAdf } from "./statistical/cointegrationAdf";
import { spreadHalfLife } from "./statistical/spreadHalfLife";

// — volume —
import { adLine } from "./volume/adLine";
import { anchoredVwap } from "./volume/anchoredVwap";
import { chaikinOsc } from "./volume/chaikinOsc";
import { cmf } from "./volume/cmf";
import { klinger } from "./volume/klinger";
import { nvi } from "./volume/nvi";
import { obv } from "./volume/obv";
import { pvi } from "./volume/pvi";
import { pvt } from "./volume/pvt";
import { volume } from "./volume/volume";
import { volumeMa } from "./volume/volumeMa";
import { volumeOsc } from "./volume/volumeOsc";
import { vwap } from "./volume/vwap";
import { vwapBands } from "./volume/vwapBands";
import { relativeVolume } from "./volume/relativeVolume";
import { rvolSeasonal } from "./volume/rvolSeasonal";
import { volumeZScore } from "./volume/volumeZScore";
import { twiggsMf } from "./volume/twiggsMf";
import { vfi } from "./volume/vfi";
import { amihudIlliq } from "./volume/amihudIlliq";
import { kyleLambda } from "./volume/kyleLambda";

// — orderflow —
import { cvd } from "./orderflow/cvd";
import { volumeDelta } from "./orderflow/volumeDelta";
import { takerBuyRatio } from "./orderflow/takerBuyRatio";
import { netVolume } from "./orderflow/netVolume";
import { takerNetPct } from "./orderflow/takerNetPct";
import { trappedVolume } from "./orderflow/trappedVolume";
import { vpin } from "./orderflow/vpin";

// — billwilliams —
import { alligator } from "./billwilliams/alligator";
import { fractals } from "./billwilliams/fractals";
import { gator } from "./billwilliams/gator";
import { marketFacilitationIndex } from "./billwilliams/marketFacilitationIndex";

// — support_resistance —
import { pivotCamarilla } from "./support_resistance/pivotCamarilla";
import { pivotDemark } from "./support_resistance/pivotDemark";
import { pivotFibonacci } from "./support_resistance/pivotFibonacci";
import { pivotHighLow } from "./support_resistance/pivotHighLow";
import { pivotStandard } from "./support_resistance/pivotStandard";
import { pivotWoodie } from "./support_resistance/pivotWoodie";
import { zigzag } from "./support_resistance/zigzag";
import { chandelierExit } from "./support_resistance/chandelierExit";
import { chandeKrollStop } from "./support_resistance/chandeKrollStop";

// — derivatives —
import { fundingRate } from "./derivatives/fundingRate";
import { fundingZScore } from "./derivatives/fundingZScore";
import { mvrv } from "./derivatives/mvrv";
import { nvt } from "./derivatives/nvt";
import { openInterest } from "./derivatives/openInterest";
import { stablecoinSupply } from "./derivatives/stablecoinSupply";
import { stablecoinPrint } from "./derivatives/stablecoinPrint";
import { fundingApr } from "./derivatives/fundingApr";
import { oiChange } from "./derivatives/oiChange";
import { basisPct } from "./derivatives/basisPct";
import { mvrvZScore } from "./derivatives/mvrvZScore";
import { fundingNotional } from "./derivatives/fundingNotional";
import { ssr } from "./derivatives/ssr";
import { nupl } from "./derivatives/nupl";
import { puell } from "./derivatives/puell";
import { sopr } from "./derivatives/sopr";
import { reserveRisk } from "./derivatives/reserveRisk";
import { quarterlyBasis } from "./derivatives/quarterlyBasis";
import { realizedPrice } from "./derivatives/realizedPrice";
import { lsAccountRatio } from "./derivatives/lsAccountRatio";
import { lsTopTraderRatio } from "./derivatives/lsTopTraderRatio";
import { takerBuySellRatio } from "./derivatives/takerBuySellRatio";
import { asopr } from "./derivatives/asopr";
import { sthSopr } from "./derivatives/sthSopr";
import { lthSopr } from "./derivatives/lthSopr";
import { rhodlRatio } from "./derivatives/rhodlRatio";
import { cvdd } from "./derivatives/cvdd";
import { balancedPrice } from "./derivatives/balancedPrice";
import { netPositioningIndex } from "./derivatives/netPositioningIndex";
import { netPositioningTopTrader } from "./derivatives/netPositioningTopTrader";
import { smartRetailSpread } from "./derivatives/smartRetailSpread";
import { squeezePressureIndex } from "./derivatives/squeezePressureIndex";
// — Lot 2 : on-chain/HL — flux liquidations Coinalyze, hashrate mempool.space,
//   métriques de cycle BGeometrics, funding + positionnement Hyperliquid
import { liqParBougie } from "./derivatives/liqParBougie";
import { liquidationsOi } from "./derivatives/liquidationsOi";
import { fundingDispersion } from "./derivatives/fundingDispersion";
import { hashRibbons } from "./derivatives/hashRibbons";
import { mvrvCohortes } from "./derivatives/mvrvCohortes";
import { nrpl } from "./derivatives/nrpl";
import { vddMultiple } from "./derivatives/vddMultiple";
import { aviv } from "./derivatives/aviv";
import { offreEnProfit } from "./derivatives/offreEnProfit";
import { hlFunding } from "./derivatives/hlFunding";
import { fundingSpreadHl } from "./derivatives/fundingSpreadHl";
import { hlWhalesNet } from "./derivatives/hlWhalesNet";

// — stratégies (v2.1 — divergences & spot/perp reclassés) —
import { rsiDivergence } from "./strategy/rsiDivergence";
import { macdDivergence } from "./strategy/macdDivergence";
import { stochDivergence } from "./strategy/stochDivergence";
import { mfiDivergence } from "./strategy/mfiDivergence";
import { obvDivergence } from "./strategy/obvDivergence";
import { cvdDivergence } from "./strategy/cvdDivergence";
import { cvdSpotPerp } from "./strategy/cvdSpotPerp";
import { premiumSpotPerp } from "./strategy/premiumSpotPerp";

// — stratégies (v2.2) —
import { stratCroisementMM } from "./strategy/stratCroisementMM";
import { stratRsiReversion } from "./strategy/stratRsiReversion";
import { stratMacdCross } from "./strategy/stratMacdCross";
import { stratSupertrend } from "./strategy/stratSupertrend";
import { stratDonchian } from "./strategy/stratDonchian";
import { stratBollingerReversion } from "./strategy/stratBollingerReversion";
import { stratDivergenceRsi } from "./strategy/stratDivergenceRsi";

// — stratégies (v2.3) —
import { stratSqueezeBreakout } from "./strategy/stratSqueezeBreakout";
import { stratIchimokuKumo } from "./strategy/stratIchimokuKumo";
import { stratMmAdx } from "./strategy/stratMmAdx";
import { stratPsar } from "./strategy/stratPsar";
import { stratChampion } from "./strategy/stratChampion";

// — stratégies (v2.6 — multi-indicateurs : 5 candidats promus + 2 nouvelles) —
import { stratSupertrendAdx } from "./strategy/stratSupertrendAdx";
import { stratMmRsi } from "./strategy/stratMmRsi";
import { stratSqueezeKumo } from "./strategy/stratSqueezeKumo";
import { stratMacdSupertrend } from "./strategy/stratMacdSupertrend";
import { stratPsarAdx } from "./strategy/stratPsarAdx";
import { stratTripleConfirmation } from "./strategy/stratTripleConfirmation";
import { stratRsiRange } from "./strategy/stratRsiRange";

// — stratégies (v2.8 — positionnement & orderflow) —
import { stratNetPositionFade } from "./strategy/stratNetPositionFade";
import { stratSmartMoneyDivergence } from "./strategy/stratSmartMoneyDivergence";
import { stratSpotBreakout } from "./strategy/stratSpotBreakout";

// — stratégies (AXIS — confluence, demande du 7 octobre 2026 ; AXIS S/R du 19 octobre 2026) —
import { stratAxis } from "./strategy/stratAxis";
import { stratAxisSr } from "./strategy/stratAxisSr";

export const INDICATORS: IndicatorDef[] = [
  // trend
  adx,
  alma,
  aroon,
  coppock,
  dema,
  dpo,
  ema,
  frama,
  hma,
  ichimoku,
  kama,
  kst,
  macd,
  mcginley,
  psar,
  schaff,
  sma,
  smma,
  supertrend,
  t3,
  tema,
  trix,
  vortex,
  vwma,
  waveTrend,
  wma,
  zlema,
  linreg,
  efficiencyRatio,
  sslChannel,
  halfTrend,
  waddahAttar,
  heikinAshi,
  elderImpulse,
  gmma,
  gannHilo,
  // momentum
  accelerator,
  awesome,
  bop,
  cci,
  cmo,
  connorsRsi,
  easeOfMovement,
  elderRay,
  fisher,
  forceIndex,
  mfi,
  momentum,
  ppo,
  roc,
  rsi,
  rvi,
  stochRsi,
  stochastic,
  tsi,
  ultimateOsc,
  williamsR,
  qqe,
  smi,
  randomWalk,
  fearGreed,
  disparity,
  btcDominance,
  kdj,
  // volatility
  atr,
  atrRegime,
  narrowRange,
  rollingDrawdown,
  timeUnderWater,
  martinRatio,
  bbBandwidth,
  bbPercentB,
  bollinger,
  chaikinVol,
  donchian,
  envelopes,
  historicalVol,
  keltner,
  massIndex,
  relativeVolatilityIndex,
  rv,
  stdErrorBands,
  stddev,
  ttmSqueeze,
  atrPct,
  parkinsonVol,
  choppiness,
  ulcerIndex,
  hurst,
  vhf,
  priceZScore,
  downsideVariance,
  garmanKlassVol,
  rogersSatchellVol,
  yangZhangVol,
  skewKurt,
  corwinSchultz,
  primeVol,
  // statistical (cross-asset vs symbole de référence)
  returnAutocorrelation,
  rollingCorrelation,
  betaRef,
  downsideCorrelation,
  downsideBeta,
  spreadZScore,
  cointegrationAdf,
  spreadHalfLife,
  // volume (classique)
  adLine,
  anchoredVwap,
  chaikinOsc,
  cmf,
  klinger,
  nvi,
  obv,
  pvi,
  pvt,
  volume,
  volumeMa,
  volumeOsc,
  vwap,
  vwapBands,
  relativeVolume,
  rvolSeasonal,
  volumeZScore,
  twiggsMf,
  vfi,
  amihudIlliq,
  kyleLambda,
  // orderflow (menu dédié — edge crypto)
  cvd,
  volumeDelta,
  takerBuyRatio,
  netVolume,
  takerNetPct,
  trappedVolume,
  vpin,
  // billwilliams
  alligator,
  fractals,
  gator,
  marketFacilitationIndex,
  // support_resistance
  pivotCamarilla,
  pivotDemark,
  pivotFibonacci,
  pivotHighLow,
  pivotStandard,
  pivotWoodie,
  zigzag,
  chandelierExit,
  chandeKrollStop,
  // derivatives
  openInterest,
  fundingRate,
  stablecoinSupply,
  stablecoinPrint,
  nvt,
  mvrv,
  fundingZScore,
  fundingApr,
  oiChange,
  basisPct,
  mvrvZScore,
  fundingNotional,
  ssr,
  nupl,
  puell,
  sopr,
  reserveRisk,
  quarterlyBasis,
  realizedPrice,
  lsAccountRatio,
  lsTopTraderRatio,
  takerBuySellRatio,
  asopr,
  sthSopr,
  lthSopr,
  rhodlRatio,
  cvdd,
  balancedPrice,
  netPositioningIndex,
  netPositioningTopTrader,
  smartRetailSpread,
  squeezePressureIndex,
  liqParBougie,
  liquidationsOi,
  fundingDispersion,
  hashRibbons,
  mvrvCohortes,
  nrpl,
  vddMultiple,
  aviv,
  offreEnProfit,
  hlFunding,
  fundingSpreadHl,
  hlWhalesNet,
  // — stratégies (v2.1 — divergences & spot/perp reclassés)
  rsiDivergence,
  macdDivergence,
  stochDivergence,
  mfiDivergence,
  obvDivergence,
  cvdDivergence,
  cvdSpotPerp,
  premiumSpotPerp,
  // — stratégies (v2.2)
  stratCroisementMM,
  stratRsiReversion,
  stratMacdCross,
  stratSupertrend,
  stratDonchian,
  stratBollingerReversion,
  stratDivergenceRsi,
  // — stratégies (v2.3)
  stratSqueezeBreakout,
  stratIchimokuKumo,
  stratMmAdx,
  stratPsar,
  stratChampion,
  // — stratégies (v2.6 — multi-indicateurs)
  stratSupertrendAdx,
  stratMmRsi,
  stratSqueezeKumo,
  stratMacdSupertrend,
  stratPsarAdx,
  stratTripleConfirmation,
  stratRsiRange,
  // — stratégies (v2.8 — positionnement & orderflow)
  stratNetPositionFade,
  stratSmartMoneyDivergence,
  stratSpotBreakout,
  // — stratégies (AXIS — confluence & AXIS S/R)
  stratAxis,
  stratAxisSr,
];

export function getIndicator(id: string): IndicatorDef | undefined {
  return INDICATORS.find((i) => i.id === id);
}
