import { afterEach, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { assurerTableKv, INTERVALLE_LOT_MS, obtenirInstantane, reinitialiserHl } from "./hyperliquid";
import {
  ajouterAdressesHl, archiverEtatHl, assurerArchivePositions, cataloguePositionsHl,
  lireArchivePositions, lireDrapeauHistorique, prochainesLecturesHl, inscrireComptesReservoir, tourPositionsHl,
} from "./hlPositionsArchive";
import { importerPositionsReservoir } from "./hlPositionsArchiveReservoir";

const t = Date.UTC(2026, 10, 17);
const adresse = (i: number) => "0x" + i.toString(16).padStart(40, "0");
const a = adresse(1), b = adresse(2);
const position = (szi = "2", liquidationPx: string | null = "25", coin = "BTC") => ({
  position: { coin, szi, liquidationPx, positionValue: "701", entryPx: "10", unrealizedPnl: "-2", leverage: { value: 5 } },
});
const plein = { assetPositions: [position(), position("-1", null, "ETH")] };
const vide = { assetPositions: [] };

let d: Database;
beforeEach(() => {
  d = new Database(":memory:");
  assurerTableKv(d);
  assurerArchivePositions(d);
});
afterEach(() => { d.close(); reinitialiserHl(); });

test("l’état brut du compte complète les positions, reste local et peut compléter un ancien relevé", () => {
  const marges = { time: t - 15, marginSummary: { accountValue: "12.345" }, withdrawable: "8.001" };
  const etat = { ...plein, ...marges };
  archiverEtatHl(d, a, etat, t);
  d.run("DROP TABLE hl_etats_comptes");
  assurerArchivePositions(d);
  expect(archiverEtatHl(d, a, etat, t)).toBe(0);
  archiverEtatHl(d, a, { ...vide, ...marges }, t + 1);
  const etats = d.query("SELECT ts,brut FROM hl_etats_comptes ORDER BY ts").all();
  expect(etats).toEqual([t, t + 1].map(ts => ({ ts, brut: JSON.stringify(marges) })));
  expect(d.query("SELECT brut FROM hl_positions WHERE coin='BTC'").get()).toEqual({ brut: JSON.stringify(position()) });
  expect(JSON.stringify(lireArchivePositions(d, "BTC", t, t))).not.toContain("withdrawable");
});

test("une lecture invalide ne solde pas un compte et une lecture vide le solde sans fabriquer de liquidation", () => {
  expect(archiverEtatHl(d, a, plein, t)).toBe(2);
  expect(archiverEtatHl(d, a, plein, t)).toBe(0);
  expect(() => archiverEtatHl(d, a, { assetPositions: [position(), {}] }, t + 10)).toThrow();
  expect(() => archiverEtatHl(d, a, { assetPositions: [position(undefined, null, "")] }, t + 10)).toThrow();
  expect(() => archiverEtatHl(d, "0xBAD", vide, t)).toThrow();
  expect(lireArchivePositions(d, "BTC", t, t + 10)).toMatchObject({
    source: "api", nbLong: 1, longUsd: 701, niveaux: [{ prix: 25, nombre: 1, sens: "long", usd: 701 }],
    positions: [{ adresse: a, ts: t, quantite: 2, sens: "long", entree: 10, levier: 5, usd: 701, seuil: 25, pnl: -2 }],
  });
  expect(lireArchivePositions(d, "ETH", t, t + 10)).toMatchObject({ nbShort: 1, sansSeuil: 1, niveaux: [] });
  archiverEtatHl(d, a, vide, t + 20);
  expect(lireArchivePositions(d, "BTC", t, t + 20)).toMatchObject({ lues: 1, nbLong: 0, positions: [] });
  expect(lireArchivePositions(d, "ETH", t + 1, t + 19)).toMatchObject({ lues: 0, positions: [] });
  expect(lireArchivePositions(d, "ETH", t, t + 19)).toMatchObject({ lues: 1, nbShort: 1 });
  expect(d.query("SELECT COUNT(*) AS n FROM hl_releves").get()).toEqual({ n: 2 });
});

test("un import hors ordre maintient les intervalles, les agrégats utilisent tout le jeu avant pagination", () => {
  archiverEtatHl(d, a, vide, t + 30);
  archiverEtatHl(d, a, plein, t);
  archiverEtatHl(d, a, { assetPositions: [position("-3")] }, t + 10);
  archiverEtatHl(d, b, plein, t);
  expect(lireArchivePositions(d, "BTC", t, t, 1, 1)).toMatchObject({ nbLong: 2, longUsd: 1402, positions: [{ adresse: b }], niveaux: [{ nombre: 2, usd: 1402 }] });
  expect(lireArchivePositions(d, "BTC", t, t + 10)).toMatchObject({ nbLong: 1, nbShort: 1, nbNiveaux: 2 });
  expect(lireArchivePositions(d, "BTC", t, t + 15, 0, 1, a, "short")).toMatchObject({ lues: 1, nbShort: 1, nbLong: 0, positions: [{ adresse: a }] });
  expect(lireArchivePositions(d, "BTC", t, t + 30)).toMatchObject({ nbLong: 1, nbShort: 0, lues: 2 });
  expect(cataloguePositionsHl(d)).toContainEqual({ coin: "BTC", premiere: t, derniere: t + 10 });
});

test("la rotation retrouve les 1 501e et suivantes, donne un créneau aux adresses du flux, et reprend après redémarrage", () => {
  const adresses = Array.from({ length: 1503 }, (_, i) => adresse(i + 1));
  expect(ajouterAdressesHl(d, [...adresses, a, "invalide"], t)).toBe(1503);
  ajouterAdressesHl(d, [adresse(5001), a], t, "flux");
  expect(prochainesLecturesHl(d, t)).toEqual([a, b, adresse(3), adresse(5001)]);
  for (let i = 1; i <= 1500; i++) archiverEtatHl(d, adresse(i), vide, t + 1);
  assurerArchivePositions(d);
  expect(prochainesLecturesHl(d, t + 2)).toEqual([adresse(1501), adresse(1502), adresse(1503), adresse(5001)]);
  expect(lireArchivePositions(d, "BTC", t, t + 2)).toMatchObject({ connues: 1504, lues: 1500 });
});

test("les photos de Reservoir ne s'additionnent pas entre elles ou à la rotation", async () => {
  const r = { user: a, market: "BTC", size: 1, notional: 99, entry_price: 98, liquidation_price: null, leverage: 2 };
  const hier = t - 86_400_000;
  const fin = t + 86_400_000 - 1;
  await importerPositionsReservoir(d, hier, [JSON.stringify(r)]);
  await importerPositionsReservoir(d, t, [JSON.stringify({ ...r, user: b }), JSON.stringify({ ...r, market: "xyz:TEST" })]);
  expect(lireArchivePositions(d, "BTC", t, t + 60_000)).toMatchObject({ source: "api", jour: null, jours: [hier, t] });
  expect(lireArchivePositions(d, "BTC", t + 1, fin)).toMatchObject({ source: "api", jour: null });
  expect(lireArchivePositions(d, "BTC", hier, fin - 1)).toMatchObject({ source: "reservoir", jour: hier });
  expect(lireArchivePositions(d, "BTC", hier, fin)).toMatchObject({
    source: "reservoir", jour: t, jours: [hier, t], connues: 1, lues: 1, nbLong: 1, positions: [{ adresse: b, source: "reservoir" }],
  });
  archiverEtatHl(d, a, plein, t + 1);
  expect(lireArchivePositions(d, "BTC", hier, fin)).toMatchObject({ source: "api", connues: 1, lues: 1, longUsd: 701, jours: [hier, t] });
  expect(lireArchivePositions(d, "BTC", t, t + 1, 0, 1, undefined, undefined, hier)).toMatchObject({ source: "reservoir", jour: hier, positions: [{ adresse: a }] });
  expect(lireArchivePositions(d, "xyz:TEST", hier, fin)).toMatchObject({ source: "reservoir", jour: t });
  expect(cataloguePositionsHl(d)).toContainEqual({ coin: "BTC", premiere: hier, derniere: t + 1 });
});

test("l’opt-in est strict et le scan classique réutilise sa réponse sans double appel", async () => {
  expect(lireDrapeauHistorique(d)).toBe(false);
  d.run("INSERT INTO kv VALUES ('hl','historique','{\"actif\":true}',1)");
  expect(lireDrapeauHistorique(d)).toBe(true);
  let appels = 0;
  const scan = obtenirInstantane(d, (async url => {
    appels++;
    return Response.json(String(url).includes("leaderboard") ? { leaderboardRows: [{ ethAddress: a, accountValue: 500 }] } : plein);
  }) as typeof fetch, Date.now());
  const interdit = (async (_url) => { appels++; return Response.error(); }) as typeof fetch;
  expect(await tourPositionsHl(d, interdit)).toBe(INTERVALLE_LOT_MS);
  await scan;
  expect(appels).toBe(2);
  expect(lireArchivePositions(d, "ETH", 0, Date.now() + 10)).toMatchObject({ lues: 1, nbShort: 1, sansSeuil: 1 });
});

test("la rotation à froid partage le budget, marque les échecs et respecte Retry-After après redémarrage", async () => {
  const comptes = [a, b, adresse(3), adresse(4), adresse(5)];
  const leaderboardRows = comptes.map(ethAddress => ({ ethAddress }));
  const tentatives: string[] = [];
  let classements = 0;
  const simuler = (async (url, init) => {
    if (String(url).includes("leaderboard")) {
      classements++;
      return Response.json({ leaderboardRows });
    }
    const { user } = JSON.parse(String(init?.body));
    tentatives.push(user);
    if (tentatives.length === 1) return new Response(null, { status: 429, headers: { "Retry-After": "90" } });
    if (tentatives.length === 2) return Response.json({ assetPositions: [{}] });
    return Response.json(vide);
  }) as typeof fetch;
  d.query("INSERT INTO kv VALUES('hl','heat',?,?)").run(JSON.stringify({ actif: true }), t);
  expect(await tourPositionsHl(d, simuler, () => t)).toBe(10_000);
  expect(classements).toBe(0);
  d.query("INSERT INTO kv VALUES('hl','historique',?,?)").run(JSON.stringify({ actif: true }), t);
  expect(await tourPositionsHl(d, simuler, () => t)).toBe(60_000);
  expect(tentatives).toEqual(comptes.slice(0, 4));
  expect(lireArchivePositions(d, "BTC", t, t)).toMatchObject({ connues: 5, lues: 2, erreurs: 2 });
  assurerArchivePositions(d);
  expect(await tourPositionsHl(d, simuler, () => t + 60_000)).toBe(30_000);
  expect(await tourPositionsHl(d, simuler, () => t + 90_000)).toBe(INTERVALLE_LOT_MS);
  expect(classements).toBe(1);
  expect(tentatives.slice(4)).toEqual([adresse(5), a, b]);
  expect(lireArchivePositions(d, "BTC", t, t + 90_000)).toMatchObject({ connues: 5, lues: 5, erreurs: 0 });
});

test("la file Reservoir priorise les dates récentes, ne recommence pas après un import et respecte le flux", async () => {
  for (const [i, jour] of [[1, t - 86_400_000], [2, t]] as const) {
    await importerPositionsReservoir(d, jour, [JSON.stringify({ user: adresse(i), market: "BTC", size: 1, notional: 12 })]);
  }
  expect(inscrireComptesReservoir(d)).toBe(2);
  expect(inscrireComptesReservoir(d)).toBe(0);
  ajouterAdressesHl(d, [adresse(3), adresse(4), adresse(5)], t);
  ajouterAdressesHl(d, [adresse(6)], t, "flux");
  expect(prochainesLecturesHl(d, t)).toEqual([adresse(3), adresse(4), adresse(6), b]);
  archiverEtatHl(d, b, vide, t);
  inscrireComptesReservoir(d);
  expect(prochainesLecturesHl(d, t + 1)).toEqual([adresse(3), adresse(4), adresse(6), a]);
  ajouterAdressesHl(d, [a], t, "flux");
  expect(d.query("SELECT flux FROM hl_comptes WHERE adresse=?").get(a)).toEqual({ flux: 1 });
});

test("une victime absente des positions passe après les autres files, sans doublon ni rétrogradation", async () => {
  d.run("CREATE TABLE hl_archive_liquidations(adresse TEXT, temps INTEGER)");
  const inserer = d.query("INSERT INTO hl_archive_liquidations VALUES (?,?)");
  for (let i = 1; i <= 6; i++) inserer.run(adresse(i), t + i);
  inserer.run(adresse(1), t + 10);
  inserer.run(null, t + 20);
  ajouterAdressesHl(d, [adresse(3), adresse(4)], t);
  ajouterAdressesHl(d, [adresse(5)], t, "flux");
  expect(inscrireComptesReservoir(d)).toBe(3);
  await importerPositionsReservoir(d, t, [JSON.stringify({ user: adresse(6), market: "BTC", size: 1, notional: 12 })]);
  expect(inscrireComptesReservoir(d)).toBe(1);
  expect(inscrireComptesReservoir(d)).toBe(0);
  expect(prochainesLecturesHl(d, t, 6)).toEqual([adresse(3), adresse(4), adresse(5), adresse(6)]);
  expect(prochainesLecturesHl(d, t, 7)).toEqual([adresse(3), adresse(5), adresse(6), a]);
  archiverEtatHl(d, a, vide, t);
  inscrireComptesReservoir(d);
  expect(prochainesLecturesHl(d, t, 7)).toEqual([adresse(3), adresse(5), adresse(6), b]);
  expect(lireArchivePositions(d, "ETH", t, t)).toMatchObject({ connues: 6 });
});

test("tous les niveaux sont représentés au-delà de 500 prix, sans fusion des sens, les positions gardent leur prix", async () => {
  const lignes = Array.from({ length: 2000 }, (_, i) => JSON.stringify({
    user: adresse(i + 1), market: "BTC", size: i % 2 ? -1 : 1, notional: i + 1, liquidation_price: 100 + i / 5,
  }));
  await importerPositionsReservoir(d, t, lignes);
  const r = lireArchivePositions(d, "BTC", t, t + 86_400_000 - 1);
  expect(r.nbNiveaux).toBe(2000);
  expect(r.niveaux.length).toBeLessThanOrEqual(500);
  for (const sens of ["long", "short"]) {
    const vals = r.niveaux.filter(v => v.sens === sens);
    expect(vals.reduce((n, v) => n + v.nombre, 0)).toBe(1000);
    expect(vals.reduce((n, v) => n + v.usd, 0)).toBe(sens === "long" ? r.longUsd : r.shortUsd);
    expect(vals.every(v => v.prix >= v.prixMin! && v.prix <= v.prixMax!)).toBe(true);
  }
  expect(r.positions[0]!.seuil).toBe(100 + 1999 / 5);
});

test("un seuil extrême ne réduit pas la résolution des prix proches ni celle du sens minoritaire", async () => {
  const lignes = Array.from({ length: 1204 }, (_, i) => JSON.stringify({
    user: adresse(i + 1), market: "BTC", size: 1, notional: 1, liquidation_price: 45_708 + i,
  }));
  for (const [i, prix, size] of [[1205, 218e9, 1], [1206, 48_020, -1], [1207, 48_021, -1]] as const) {
    lignes.push(JSON.stringify({ user: adresse(i), market: "BTC", size, notional: 1, liquidation_price: prix }));
  }
  await importerPositionsReservoir(d, t, lignes);
  const r = lireArchivePositions(d, "BTC", t, t + 86_400_000 - 1);
  const longs = r.niveaux.filter(n => n.sens === "long");
  expect(longs).toHaveLength(250);
  expect(longs.at(-1)).toMatchObject({ prixMin: 218e9, prixMax: 218e9, prix: 218e9, nombre: 1 });
  expect(longs.every(n => n.prixMax! - n.prixMin! <= 4)).toBe(true);
  expect(longs.reduce((total, n) => total + n.nombre, 0)).toBe(1205);
  expect(r.niveaux.filter(n => n.sens === "short").map(n => n.prix)).toEqual([48_020, 48_021]);
});
