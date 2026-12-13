import { describe, expect, it } from "vitest";
import { colonnesExecutions, lireProfilPrix, profilConforme } from "./hlPrix";

const demande = { coin: "BTC", depuis: 1, jusqua: 500, sens: "tous" as const };
const long = { prix: 94, prixMin: 91, prixMax: 97, sens: "long" as const, usd: 5000, nombre: 104, tranche: 7 };
const short = { ...long, sens: "short" as const, prixMin: 93, prixMax: 99, prix: 96, nombre: 30, usd: 3000 };
const haut = { ...long, prixMin: 104, prixMax: 104, prix: 104, nombre: 1, usd: 200, tranche: 12 };
const profil = { ...demande, niveaux: [haut, short, long], total: 135 };

describe("liquidations Hyperliquid par prix d’exécution", () => {
  it("garde les deux sens dans la même tranche malgré des prix moyens distincts et des classes vides", () => {
    const colonnes = colonnesExecutions(profil.niveaux);
    expect(colonnes).toHaveLength(2);
    expect(colonnes[0]).toMatchObject({ debut: 91, fin: 99, barre: { longUsd: 5000, shortUsd: 3000, nbLong: 104, nbShort: 30 } });
    expect(colonnes[1]).toMatchObject({ debut: 104, fin: 104, barre: { longUsd: 200, shortUsd: 0, nbLong: 1, nbShort: 0 } });
    expect(colonnesExecutions([])).toEqual([]);
  });

  it("conserve un prix exact commun même sans indice de tranche", () => {
    const unique = { ...haut, tranche: undefined };
    const colonnes = colonnesExecutions([unique, { ...unique, sens: "short" }]);
    expect(colonnes[0]?.niveaux).toHaveLength(2);
  });

  it("vérifie source, bornes, sens, unicité et compte de toutes les pages", () => {
    expect(lireProfilPrix(profil, demande)).toEqual(profil);
    for (const variation of [{ coin: "ETH" }, { depuis: 0 }, { jusqua: 499 }, { total: 25 },
      { niveaux: [long, long], total: 208 }, { niveaux: null }]) {
      expect(lireProfilPrix({ ...profil, ...variation }, demande)).toBeNull();
    }
    for (const changement of [{ sens: "inconnu" }, { prixMin: 95 }, { prixMax: 90 }, { prix: Infinity },
      { nombre: 0 }, { usd: -2 }, { tranche: -1 }, { usd: NaN }]) {
      expect(lireProfilPrix({ ...profil, niveaux: [{ ...long, ...changement }], total: 104 }, demande)).toBeNull();
    }
    expect(lireProfilPrix({ ...profil, niveaux: [], total: 0 }, demande)?.total).toBe(0);
  });

  it("croise les totaux des tranches et des barres locales sans confondre les sens", () => {
    const b = { ts: 1, longUsd: 5200, nbLong: 105, shortUsd: 3000, nbShort: 30 };
    expect(profilConforme(profil, [b])).toBe(true);
    expect(profilConforme(profil, [{ ...b, nbLong: 106, nbShort: 29 }])).toBe(false);
    expect(profilConforme(profil, [{ ...b, longUsd: 5199.99, shortUsd: 3000.01 }])).toBe(false);
  });

  it("refuse un mauvais filtre local et recalcule le total sur les seuls shorts publics", () => {
    const shorts = { ...demande, sens: "short" as const };
    expect(lireProfilPrix(profil, shorts)).toBeNull();
    expect(lireProfilPrix(profil, shorts, true)).toMatchObject({ niveaux: [short], total: 30 });
    expect(lireProfilPrix(profil, { ...shorts, adresse: "0x" + "a".repeat(40) }, true)).toBeNull();
  });
});
