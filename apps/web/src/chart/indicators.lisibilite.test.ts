import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerIndicator, type Chart, type IndicatorCreateTooltipDataSourceParams, type IndicatorTemplate } from "klinecharts";
import { ChartIndicators } from "./indicators";
import type { IndicatorResult } from "@axiom/types";

vi.mock("./auxProvider", () => ({
  auxProvider: { getAligned: () => ({ status: "pending" }) },
}));

vi.mock("klinecharts", () => ({
  registerIndicator: vi.fn(),
  LineType: { Dashed: "dashed" },
  registerOverlay: () => {},
  IndicatorSeries: { Normal: "normal", Price: "price", Volume: "volume" },
}));

beforeEach(() => {
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
});
afterEach(() => vi.unstubAllGlobals());

// L'échelle KLineChart et la légende lisent le même résultat, préparé par le vrai pont.
let numeroInstance = 0;
function monter(defId: string) {
  const chart = {
    createIndicator: vi.fn((_config: { extendData: IndicatorResult }, _stack: boolean, options?: { id: string }) => options?.id ?? "candle_pane"),
    getSize: () => ({ height: 100 }),
    setPaneOptions: vi.fn(),
  };
  const indicateurs = new ChartIndicators(chart as unknown as Chart);
  const bougies = Array.from({ length: 140 }, (_, i) => ({
    time: i * 3_600_000, open: 45_000, high: 46_000, low: 44_000,
    close: 45_000 + i, volume: 0.0123, closed: true,
  }));
  indicateurs.setMarket("BTCUSDT", "1h");
  indicateurs.sync([{ instanceId: "lecture-" + defId + "-" + ++numeroInstance, defId, couleurIdx: 0, params: {} }], bougies, "binance");
  const template = vi.mocked(registerIndicator).mock.calls.at(-1)![0];
  const { extendData } = chart.createIndicator.mock.calls[0]![0];
  return { template, extendData };
}

function legende(template: IndicatorTemplate, extendData: IndicatorResult, dataIndex: number, largeur = 800) {
  return template.createTooltipDataSource!({
    indicator: { extendData, precision: 2, shortName: "Test" },
    crosshair: { dataIndex, kLineData: { close: 45_000 } },
    bounding: { width: largeur },
    yAxis: { convertToPixel: (v: number) => v },
    defaultStyles: { tooltip: { text: { color: "texte" } } },
  } as unknown as IndicatorCreateTooltipDataSourceParams).values;
}

describe("échelles et lisibilité du tracé", () => {
  it.each(["supertrend", "halfTrend"])("%s conserve la direction sans faire entrer ±1 sur l'axe des prix", (id) => {
    const { template, extendData } = monter(id);
    expect(extendData.series.direction?.at(-1)).toBe(1);
    expect(template.figures?.map((f) => f.key)).toEqual(["line"]);
    expect(JSON.stringify(legende(template, extendData, 139))).toContain("haussier");
    expect(JSON.stringify(legende(template, { series: { line: [45_000], direction: [-1] } }, 0))).toContain("baissier");
  });

  it.each(["relativeVolume", "volumeZScore", "cmf"])("%s ne dépend pas de la précision du volume brut (zéro décimale)", (id) => {
    expect(monter(id).template.series).toBe("normal");
  });
});

describe("légende au réticule", () => {
  it("TTM Squeeze garde l’état en légende, hors de l’échelle du momentum", () => {
    const { template, extendData } = monter("ttmSqueeze");
    expect(template.figures?.map((f) => f.key)).toEqual(["mom"]);
    expect(extendData.series.on?.at(-1)).toBe(1);
    const result = { series: { mom: [0.00000021, -2.703], on: [1, 0] } };
    expect(JSON.stringify(legende(template, result, 0))).toContain("0.00000021");
    expect(JSON.stringify(legende(template, result, 0))).toContain("compression active");
    expect(JSON.stringify(legende(template, result, 1))).toContain("hors compression");
    expect(legende(template, result, 1, 240)[0]?.value).toBe("Mom. -2.7 · squeeze non");
  });

  it("Hash Ribbons trace le seul ratio et distingue capitulation, reprise, neutralité et lacune", () => {
    const { template } = monter("hashRibbons");
    expect(template.figures?.map(f => f.key)).toEqual(["ratio"]);
    const result = { series: { ratio: [0.976, 1.03, 1, 1], regime: [-1, 1, 0, undefined] } };
    expect([0, 1, 2, 3].map(i => legende(template, result, i)[0]?.value)).toEqual([
      "Ratio 0.976 · capitulation", "Ratio 1.03 · reprise", "Ratio 1 · neutre", "Ratio 1",
    ]);
    const couleurs: string[] = [];
    const ctx = { save() {}, restore() {}, fillStyle: "", fillRect() { couleurs.push(this.fillStyle); } };
    template.draw!({
      ctx, indicator: { extendData: result }, visibleRange: { from: 0, to: 4 }, xAxis: { convertToPixel: Number },
      barSpace: { halfBar: 2, bar: 4 }, bounding: { height: 60 },
    } as unknown as Parameters<NonNullable<IndicatorTemplate["draw"]>>[0]);
    expect(couleurs).toHaveLength(2);
    expect(couleurs[0]).not.toBe(couleurs[1]);
  });

  it("le funding indique le taux en pourcentage sans toucher à la série fractionnaire", () => {
    const { template } = monter("fundingRate");
    const result = { series: { fundingRate: [0.000125, 0, undefined] } };
    expect(JSON.stringify(legende(template, result, 0))).toContain("0.000125 (0.0125 %)");
    expect(JSON.stringify(legende(template, result, 1))).toContain("0 %");
    expect(JSON.stringify(legende(template, result, 2))).not.toContain("0 %");
    expect(result.series.fundingRate[0]).toBe(0.000125);
  });

  it.each([
    ["fundingDispersion", { sigma: [12.25], min: [-1.5], max: [30] }, ["Écart-type APR 12.25 pts", "APR min -1.5 %", "APR max 30 %"]],
    ["primeVol", { dvol: [55], vrp: [-3.5], percentile: [85] }, ["DVOL 55 %", "VRP ex ante -3.5 pts", "Percentile DVOL 85"]],
    ["smartRetailSpread", { spread: [-25] }, ["Spread Smart - Retail -25 pts"]],
    ["openInterest", { openInterest: [5_500_000] }, ["Open Interest 5.5M USD"]],
    ["fundingNotional", { fundingNotional: [-62] }, ["Funding × OI -62 USD"]],
  ] as const)("%s distingue les points, les taux, les montants et les rangs", (id, donnees, attendu) => {
    const { template } = monter(id);
    const series = Object.fromEntries(Object.entries(donnees).map(([k, v]) => [k, [...v]]));
    expect(legende(template, { series }, 0).map(v => v.value)).toEqual(attendu);
  });

  it.each([
    ["fundingRate", "fundingRate", -0.000125, "Taux -0.000125 (-0.0125 %)"],
    ["stablecoinSupply", "stablecoinSupply", 2.5e9, "Offre 2.5B USD"],
    ["stablecoinPrint", "partiel", -2800000, "Partiel -2.8M USD"],
    ["liqParBougie", "longs", -1000000, "Longs 1M USD"],
    ["liquidationsOi", "shorts", 0.03, "Shorts 0.03 % OI"],
  ] as const)("%s garde le sens et l’unité sur téléphone", (id, key, valeur, texte) => {
    const { template } = monter(id);
    expect(legende(template, { series: { [key]: [valeur] } }, 0, 240)[0]?.value).toBe(texte);
  });

  it("sépare le sens du tracé du montant liquidé et garde les petites valeurs", () => {
    const { template } = monter("liqParBougie");
    const series = { shorts: [36100], longs: [-267500], net: [-231400] };
    const valeurs = legende(template, { series }, 0);
    expect(valeurs.map(v => v.value)).toEqual(["Shorts 36.1K USD", "Longs 267.5K USD"]);
    expect(valeurs.map(v => typeof v.title === "string" ? v.title : v.title.text)).toEqual(["▲ ", "▼ "]);
    expect(template.regenerateFigures?.([true]).map(f => f.key)).toEqual(["shorts", "longs", "net"]);
    expect(series.longs[0]).toBe(-267500);
    const oi = monter("liquidationsOi").template;
    const flux = { series: { longs: [-0.000125, -0.2], shorts: [0, undefined] } };
    expect(legende(oi, flux, 0).map(v => v.value)).toEqual(["Shorts 0 % de l’OI", "Longs 0.000125 % de l’OI"]);
    expect(legende(oi, flux, 1).map(v => v.value)).toEqual(["Longs 0.2 % de l’OI"]);
  });

  it("chaque période GMMA reste identifiable sur un écran étroit", () => {
    const { template, extendData } = monter("gmma");
    const valeurs = legende(template, extendData, 139, 250);
    expect(valeurs).toHaveLength(12);
    expect(valeurs.map(x => String(x.value).split(" ")[0])).toEqual(["E3", "E5", "E8", "E10", "E12", "E15", "E30", "E35", "E40", "E45", "E50", "E60"]);
    expect(valeurs.slice(6).every(x => typeof x.title !== "string" && x.title.text === "┄ ")).toBe(true);
  });

  it("les entiers du RSI restent intacts et une lacune ne devient pas un zéro", () => {
    const { template } = monter("rsi");
    const r = { series: { rsi: [10, 100, 0, undefined, Number.NaN] } };
    expect([0, 1, 2, 3, 4].map(i => legende(template, r, i)[0]?.value)).toEqual(["RSI 10", "RSI 100", "RSI 0", undefined, undefined]);
  });
});
