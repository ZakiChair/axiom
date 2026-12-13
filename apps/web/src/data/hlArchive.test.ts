import { describe, expect, it } from "vitest";
import { lireJoursHl, regrouperJoursHl } from "./hlArchivePublique";
import { barresDirect, colonnesPrix, colonnesTemps, fenetreArchive, lireArchive } from "./hlArchive";

const jour = 86_400_000;
const fin = Date.UTC(2026, 8, 21, 15, 6, 42);
const premiere = Date.UTC(2024, 8, 20);
const plage = fenetreArchive("24h", fin, premiere);
const execution = { coin: "BTC", adresse: "0x" + "1".repeat(40), temps: fin, sens: "short" as const,
  quantite: 0.5, prix: 50001, notionnel: 25000.5, id: "abc", contrepartie: false };

describe("historique des perpétuels Hyperliquid", () => {
  it("conserve toute l’archive, borne les fenêtres en UTC et limite le nombre de barres", () => {
    const tout = fenetreArchive("tout", fin, premiere);
    expect(tout.depuis).toBe(premiere);
    expect((fin - premiere) / tout.pas).toBeLessThanOrEqual(96);
    expect(plage.depuis).toBe(fin - jour + 1);
    expect(fenetreArchive("7j", fin, premiere).depuis).toBe(fin - 7 * jour + 1);
    expect(fenetreArchive("30j", fin, premiere).depuis).toBe(fin - 30 * jour + 1);
    expect(fenetreArchive("1h", fin, premiere).pas).toBe(60_000);
    expect(fenetreArchive("tout", fin, null).jusqua).toBe(fin);
  });

  it("regroupe par sens et laisse vide chaque intervalle sans exécution connue", () => {
    const barres = barresDirect([
      execution, { ...execution, id: "b", sens: "long" }, { ...execution, id: "c", temps: plage.depuis },
    ], plage.pas);
    const colonnes = colonnesTemps(plage, barres);
    expect(colonnes[0]?.debut).toBe(plage.depuis);
    expect(colonnes.at(-1)?.fin).toBe(fin);
    expect(colonnes.at(-1)?.barre).toMatchObject({ nbShort: 1, nbLong: 1, shortUsd: 25000.5, longUsd: 25000.5 });
    expect(colonnes[1]?.barre).toBeUndefined();
    expect(colonnes.filter(c => c.barre)).toHaveLength(2);
  });

  it("préserve le nombre et le montant des seuils agrégés, prix unique ou très éloignés", () => {
    const niveau = { prix: 8.7, sens: "long" as const, nombre: 3, usd: 7 };
    expect(colonnesPrix([])).toEqual([]);
    expect(colonnesPrix([niveau])).toHaveLength(1);
    const prix = colonnesPrix([niveau, { ...niveau, prix: 0.000001 }, { ...niveau, sens: "short", prix: 100_000_000 }]);
    expect(prix.flatMap(c => c.niveaux)).toHaveLength(3);
    expect(prix.reduce((s, c) => s + (c.barre?.nbLong ?? 0), 0)).toBe(6);
    expect(prix.at(-1)?.barre?.shortUsd).toBe(7);
  });

  it("refuse de mélanger des marchés, des dates et des agrégats incohérents", () => {
    const b = { ts: Math.floor(fin / plage.pas) * plage.pas, longUsd: 0, shortUsd: 25000.5, nbLong: 0, nbShort: 1 };
    const liq = { ...execution, usd: execution.notionnel, tid: 5, mark: null, methode: null, source: "reservoir" };
    const brut = { ...plage, coin: "BTC", actifs: ["BTC"], sources: ["reservoir"], total: 1, offset: 0, limite: 25,
      premiere: fin, derniere: fin, barres: [b], liquidations: [liq], positions: { actif: true, source: "api", jour: null, jours: [], connues: 2,
      lues: 1, erreurs: 0, premiere: null, derniere: null, nbLong: 0, nbShort: 0, longUsd: 0, shortUsd: 0,
      niveaux: [], sansSeuil: 0, nbNiveaux: 0, positions: [] } };
    const demande = { ...plage, coin: "BTC", sens: "tous" as const };
    expect(lireArchive(brut, demande)).not.toBeNull();
    expect(lireArchive({ ...brut, coin: "ETH" }, demande)).toBeNull();
    expect(lireArchive({ ...brut, liquidations: [{ ...liq, temps: fin + 1 }] }, demande)).toBeNull();
    expect(lireArchive({ ...brut, barres: [{ ...b, nbLong: 2 }] }, demande)).toBeNull();
    expect(lireArchive({ ...brut, barres: [{ ...b, shortUsd: NaN }] }, demande)).toBeNull();
    expect(lireArchive(brut, { ...demande, sens: "long" })).toBeNull();
  });
});

describe("archives quotidiennes publiques", () => {
  const debut = Date.UTC(2025, 10, 1);
  const brut = { "xyz:NVDA": [[debut, 100, 200, 1, 2], [debut + jour, 70, 0, 2, 0], [debut + 5 * jour, 0, 42, 0, 1]] };
  it("accepte les contrats HIP-3, rejette doublons, dates non UTC et séries mal formées", () => {
    expect(lireJoursHl(brut, "xyz:NVDA")).toHaveLength(3);
    expect(lireJoursHl(brut, "BTC")).toBeNull();
    expect(lireJoursHl({ BTC: [[debut, 0, -2, 0, 5]] }, "BTC")).toBeNull();
    expect(lireJoursHl({ BTC: [[debut + 1, 1, 2, 1, 1]] }, "BTC")).toBeNull();
    expect(lireJoursHl({ BTC: [[debut, 1, 2, 1, 1], [debut, 1, 3, 1, 1]] }, "BTC")).toBeNull();
  });

  it("n'invente rien dans les lacunes et applique le sens avant regroupement", () => {
    const jours = lireJoursHl(brut, "xyz:NVDA")!;
    const plageJour = { depuis: debut, jusqua: debut + 6 * jour - 1, pas: jour };
    expect(regrouperJoursHl(jours, plageJour, "short")).toEqual([
      { ts: debut, longUsd: 0, shortUsd: 200, nbLong: 0, nbShort: 2 },
      { ts: debut + 5 * jour, longUsd: 0, shortUsd: 42, nbLong: 0, nbShort: 1 },
    ]);
    expect(regrouperJoursHl(jours, { ...plageJour, jusqua: debut + jour - 1 }, "long")).toHaveLength(1);
  });
});
