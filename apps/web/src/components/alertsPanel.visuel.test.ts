import { describe, expect, it } from "vitest";
import { ecartAuNiveau, etatGestion, niveauRelatif, lireNiveau } from "./alertsPanel.visuel";

describe("suivi visuel des alertes", () => {
  it("évite de compter une alerte expirée aussi dans les pauses", () => {
    expect(etatGestion({ actif: false, expireTs: 100 }, 100)).toBe("Expirées");
    expect(etatGestion({ actif: false, expireTs: 100 }, 99)).toBe("En pause");
    expect(etatGestion({ actif: true }, 100)).toBe("Activées");
  });
  it("mesure le déplacement signé depuis le graphe, même si le seuil est déjà dépassé", () => {
    expect(ecartAuNiveau(100, 101)).toBe("+1,00 %");
    expect(ecartAuNiveau(200, 180)).toBe("−10,00 %");
    expect(ecartAuNiveau(100, 100)).toBe("0,00 %");
    expect(ecartAuNiveau(100, 100.001)).toBe("↑ < 0,01 %");
    expect(ecartAuNiveau(0, 50)).toBeNull();
    expect(ecartAuNiveau(10, Infinity)).toBeNull();
  });
  it("préserve les très petits cours et ne donne jamais un seuil de zéro par arrondi", () => {
    expect(niveauRelatif(100, -5)).toBe(95);
    expect(niveauRelatif(0.00000001, 1)).toBe(0.0000000101);
    expect(niveauRelatif(Infinity, 5)).toBeNull();
    expect(niveauRelatif(0, 5)).toBeNull();
  });
  it("distingue le niveau nul d’une saisie vide et accepte la virgule décimale", () => {
    expect(lireNiveau(" ")).toBeNull();
    expect(lireNiveau("1,25")).toBe(1.25);
    expect(lireNiveau("0")).toBe(0);
    expect(lireNiveau("5e-7")).toBe(5e-7);
    expect(lireNiveau("2,1.3")).toBeNull();
  });
});
