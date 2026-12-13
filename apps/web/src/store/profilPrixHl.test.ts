import { afterEach, expect, test } from "vitest";
import { marketStore } from "./market";
import { replayStore } from "./replay";
import { compatiblePrixHl, profilPrixHlStore, type ProjectionPrixHl } from "./profilPrixHl";

const initial = marketStore.getState();
const replay = replayStore.getState();
afterEach(() => {
  marketStore.setState(initial);
  replayStore.setState(replay);
  profilPrixHlStore.getState().projeter(null);
});
const profil: ProjectionPrixHl = {
  coin: "BTC", mode: "executions", depuis: 1, jusqua: 2,
  niveaux: [{ prix: 90, prixMin: 90, prixMax: 90, sens: "long", nombre: 1, usd: 123 }],
};

test("Le profil ne peut jamais être appliqué à une autre unité de cotation ou à une série synthétique", () => {
  for (const symbol of ["BTCJPY", "BTCETH", "ETHUSDT", "BTC", "1000BTCUSDT", "BTC-PERP", "TOTAL", "a|b"]) {
    marketStore.setState({symbol, exchange: "binance"});
    expect(compatiblePrixHl("BTC"), symbol).toBe(false);
    profilPrixHlStore.getState().projeter(profil);
    expect(profilPrixHlStore.getState().projection).toBeNull();
  }
  marketStore.setState({symbol: "BTCUSDT", exchange: "synthetic"});
  expect(compatiblePrixHl("BTC")).toBe(false);
  marketStore.setState({symbol: "BTCUSDT", exchange: "twelvedata"});
  expect(compatiblePrixHl("BTC")).toBe(false);
});

test("Le symbole doit être comparable au contrat HL, multiplicateur compris", () => {
  marketStore.setState({symbol: "BTC-USD", exchange: "coinbase"});
  expect(compatiblePrixHl("BTC")).toBe(true);
  marketStore.setState({symbol: "XBT/USD", exchange: "kraken"});
  expect(compatiblePrixHl("BTC")).toBe(true);
  marketStore.setState({symbol: "KPEPE-PERP", exchange: "hyperliquid"});
  expect(compatiblePrixHl("kPEPE")).toBe(true);
  expect(compatiblePrixHl("PEPE")).toBe(false);
  marketStore.setState({symbol: "PEPEUSDT", exchange: "binance"});
  expect(compatiblePrixHl("kPEPE")).toBe(false);
  expect(compatiblePrixHl("xyz:PEPE")).toBe(false);
});

test("Effacement à la bascule de paire, de place ou en rejeu du maître, conservation sur changement d’unité de temps", () => {
  marketStore.setState({symbol: "BTCUSDT", exchange: "binance"});
  const {projeter} = profilPrixHlStore.getState();
  projeter(profil);
  marketStore.getState().setTimeframe("1d");
  expect(profilPrixHlStore.getState().projection).toBe(profil);
  marketStore.getState().setExchange("bybit");
  expect(profilPrixHlStore.getState().projection).toBeNull();
  projeter(profil);
  marketStore.getState().setSymbol("ETHUSDT");
  expect(profilPrixHlStore.getState().projection).toBeNull();
  marketStore.getState().setSymbol("BTCUSDT");
  projeter(profil);
  replayStore.setState({active: true, slot: 1});
  expect(profilPrixHlStore.getState().projection).toBe(profil);
  replayStore.setState({slot: 0});
  expect(profilPrixHlStore.getState().projection).toBeNull();
  expect(compatiblePrixHl("BTC")).toBe(false);
});
