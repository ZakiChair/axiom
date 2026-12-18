import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ReleveCloturesHl } from "../data/cloturesHl";
import CloturesHl, { BilanCloturesHl } from "./CloturesHl";

const debut = Date.UTC(2026, 11, 18, 12);
const tranche = { debut, fin: debut + 60_000, longUsd: 0, shortUsd: 0, nbLong: 0, nbShort: 0 };
const releve: ReleveCloturesHl = {
  ...tranche, coin: "BTC", fin: debut + 3_600_000,
  comptesDemandes: 3, comptesLus: 3, tronque: false, limite: false,
  tranches: Array.from({ length: 60 }, (_, i) => ({ ...tranche, debut: debut + i * 60_000, fin: debut + (i + 1) * 60_000 })),
};

describe("clôtures Hyperliquid dans l’indicateur de liquidations", () => {
  it("ne publie aucun zéro avant réception ni en l’absence d’échantillon", () => {
    const attente = renderToStaticMarkup(<CloturesHl base="BTC" fermer={() => {}} />);
    expect(attente).toContain("BTC");
    expect(attente).not.toContain("$0");
    const vide = renderToStaticMarkup(<BilanCloturesHl releve={{ ...releve, comptesDemandes: 0, comptesLus: 0 }} />);
    expect(vide).toContain("Aucun compte");
    expect(vide).not.toContain("$0");
  });

  it("montre les deux côtés et le montant observé même pendant une heure calme", () => {
    const html = renderToStaticMarkup(<BilanCloturesHl releve={releve} />);
    expect(html).toContain("Shorts clôturés");
    expect(html).toContain("Longs clôturés");
    expect(html).toContain("Aucune clôture");
    expect(html).toContain("$0.00");
    expect(html).not.toContain('role="slider"');
    expect(html).not.toContain("NaN");
  });

  it("les deux montants restent positifs et la minute la plus chargée est sélectionnée", () => {
    const tranches = releve.tranches.slice();
    tranches[7] = { ...tranches[7]!, shortUsd: 1500, longUsd: 200, nbShort: 2, nbLong: 1 };
    tranches[45] = { ...tranches[45]!, longUsd: 1600, nbLong: 1 };
    const html = renderToStaticMarkup(<BilanCloturesHl releve={{
      ...releve, shortUsd: 1500, longUsd: 1800, nbLong: 2, nbShort: 2,
      comptesLus: 2, tronque: true, limite: true, tranches,
    }} />);
    expect(html).toContain("$1.50K");
    expect(html).toContain("$1.80K");
    expect(html).toContain("aria-valuenow=\"8\"");
    expect(html).toContain("aria-valuemax=\"60\"");
    expect(html).toContain("$200.00");
    expect(html).toContain("quota");
    expect(html).toContain("tronqué");
    expect(html).not.toContain("−$");
  });
});
