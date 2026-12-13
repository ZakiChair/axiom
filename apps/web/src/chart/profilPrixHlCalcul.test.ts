import { expect, test } from "vitest";
import type { NiveauPrixHl } from "../../../../shared/hlPrix";
import { lignesVisiblesHl, periodePrixHl, preparerPrixHl, selectionnerPrixHl } from "./profilPrixHlCalcul";

const niveau = (prix: number, sens: "long" | "short", usd: number, tranche?: number): NiveauPrixHl =>
  ({ prix, prixMin: prix, prixMax: prix, sens, usd, nombre: 1, tranche });

test("Le jour d'une photographie conserve son imprécision, les autres plages gardent les heures UTC", () => {
  const t = Date.UTC(2026, 10, 17), jour = 86_400_000;
  expect(periodePrixHl("seuils", t, t + jour - 1)).toBe("17/11/2026 UTC · heure inconnue");
  expect(periodePrixHl("seuils", t + 3_600_000, t + 3_600_000)).toBe("17/11/2026 · 01:00 UTC");
  expect(periodePrixHl("executions", t, t + jour * 5 - 1)).toBe("17/11/2026 – 21/11/2026 UTC");
  expect(periodePrixHl("executions", t - 600_000, t + 600_000)).toBe("16/11/2026 23:50 – 17/11/2026 00:10 UTC");
});

test("Deux sens dans une tranche de prix restent distincts et gardent les extrêmes de la tranche", () => {
  const groupes = preparerPrixHl([
    niveau(100, "long", 120, 0), niveau(110, "short", 80, 0), niveau(200, "long", 50, 1),
  ]);
  expect(groupes).toHaveLength(2);
  expect(groupes[0]).toMatchObject({ prix: 104, min: 100, max: 110, long: 120, short: 80, nbLong: 1, nbShort: 1 });
});

test("Les prix exacts restent séparés sauf si réellement confondus à l'écran", () => {
  const groupes = preparerPrixHl([
    niveau(70, "long", 101), niveau(80, "short", 20), niveau(80, "long", 2),
    niveau(81, "long", 90), niveau(180, "short", 1), niveau(300, "short", 120),
  ]);
  expect(groupes).toHaveLength(5);
  const ecran = lignesVisiblesHl(groupes, [131, 86, 83, 23, -3], 20, 100);
  expect(ecran).toHaveLength(2);
  expect(ecran[0]).toMatchObject({ y: 23, min: 180, short: 1 });
  expect(ecran[1]).toMatchObject({ min: 80, max: 81, long: 92, short: 20, nbLong: 2, nbShort: 1 });
  expect(selectionnerPrixHl(ecran)).toBe(1);
  expect(selectionnerPrixHl(ecran, 24)).toBe(0);
  expect(lignesVisiblesHl(groupes, [200, 105, 78, 36, NaN], 20, 100)).toHaveLength(3);
  expect(groupes[1]?.long).toBe(2);
});

test("Aucun niveau visible ne produit de prix fantôme", () => {
  const groupes = preparerPrixHl([niveau(42, "long", 4)]);
  expect(lignesVisiblesHl(groupes, [NaN], 0, 100)).toEqual([]);
  expect(lignesVisiblesHl(groupes, [-0.01], 0, 100)).toEqual([]);
  expect(lignesVisiblesHl(groupes, [100.1], 0, 100)).toEqual([]);
  expect(selectionnerPrixHl([])).toBe(-1);
});
