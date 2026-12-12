import { describe, expect, it } from "vitest";
import type { TradeJournal } from "../data/expy";
import { bilan, filtrer, filtresVides, nombre } from "./expyJournal";

const jour = 86400000;
const maintenant = 100 * jour;
const trade = (patch: Partial<TradeJournal>): TradeJournal => ({
  id: "a", symbol: "BTCUSDT", direction: "long", entree: 100, stopInitial: 90,
  taille: 1, sortie: 120, ouvertTs: jour, fermeTs: maintenant, tags: [], ...patch,
});

describe("EXPY · journal et performance brute", () => {
  it("calcule le cumul dans l’ordre des clôtures, en séparant ouvert, sans risque et résultat nul", () => {
    const lignes = [
      trade({ id: "c", sortie: 100 }),
      trade({ id: "a", fermeTs: 2 * jour, sortie: 80, direction: "short", stopInitial: 110, taille: 2 }),
      trade({ id: "b", fermeTs: 8 * jour, sortie: 90 }),
      trade({ id: "d", fermeTs: null, sortie: null }),
      trade({ id: "e", tags: ["paper"], stopInitial: 100 }),
    ];
    const r = bilan(lignes);
    expect(r).toMatchObject({ ouverts: 1, sansR: 1, gains: 1, pertes: 1, neutres: 1, cumul: 1 });
    expect(r.stats).toMatchObject({ n: 3, expectancy: 1 / 3, profitFactor: 2, winRate: 1 / 3 });
    expect(r.points.map(p => [p.trade.id, p.cumR])).toEqual([["a", 2], ["b", 1], ["c", 1]]);
    expect(lignes[0]?.id).toBe("c");
  });

  it("n'invente pas de cumul sans observation, ni de ratio sans perte", () => {
    expect(bilan([trade({ stopInitial: 100, tags: ["paper"] })])).toMatchObject({ cumul: null, points: [], sansR: 1 });
    expect(bilan([trade({})]).stats.profitFactor).toBeNull();
  });

  it("les horizons glissants prennent la clôture ou, si ouverte, l'ouverture et excluent le futur", () => {
    const ancien = trade({ fermeTs: maintenant - 7 * jour - 1 });
    const borne = trade({ fermeTs: maintenant - 7 * jour });
    const futur = trade({ fermeTs: maintenant + 1 });
    const ouvert = trade({ fermeTs: null, sortie: null, ouvertTs: maintenant });
    const lignes = [ancien, borne, futur, ouvert, trade({ fermeTs: null, sortie: null })];
    expect(filtrer(lignes, { ...filtresVides, jours: "7" }, maintenant)).toEqual([borne, ouvert]);
  });

  it("croise instrument, tag, note, sens et statut sans confondre un résultat nul et un R absent", () => {
    const cible = trade({ sortie: 100, tags: ["paper"], note: "Plan validé" });
    const lignes = [cible, trade({ sortie: 100 }), { ...cible, symbol: "ETH" }, { ...cible, stopInitial: 100 },
      { ...cible, note: "autre" }, trade({ ...cible, direction: "short" })];
    expect(filtrer(lignes, { ...filtresVides, symbole: "BTCUSDT", sens: "long", etat: "neutre",
      tag: "paper", recherche: "validé" }, maintenant)).toEqual([cible]);
  });

  it("garde les dates invalides dans la liste et les distingue du risque inconnu", () => {
    const lignes = [trade({ fermeTs: 0 }), trade({ fermeTs: 1e20 }), trade({ stopInitial: 100 })];
    expect(bilan(lignes)).toMatchObject({ cumul: null, datesInvalides: 2, sansR: 1, points: [] });
    expect(filtrer(lignes, filtresVides, maintenant)).toHaveLength(3);
    expect(filtrer(lignes, { ...filtresVides, etat: "date" }, maintenant)).toHaveLength(2);
  });

  it("accepte la virgule décimale et refuse les prix ambigus", () => {
    expect(nombre(" 102,35 ")).toBe(102.35);
    expect(nombre("0,2.1")).toBeNaN();
    expect(nombre("")).toBeNaN();
  });
});
