import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { INDICATORS } from "@axiom/indicators";
import { LECTURES } from "./lectures";
import { LectureIndicateur } from "./LectureIndicateur";

describe("Lecture des indicateurs et stratégies", () => {
  it("propose une explication spécifique pour chaque entrée et pour le profil OCN hors registre", () => {
    const ids = [...INDICATORS.map(d => d.id), "ocn"];
    expect(Object.keys(LECTURES).sort()).toEqual(ids.sort());
    expect(new Set(Object.values(LECTURES)).size).toBe(ids.length);
    for (const id of ids) expect(LECTURES[id]?.trim(), id).toBeTruthy();
  });

  it("garde l’aide accessible à côté d’un ajout interdit", () => {
    const html = renderToStaticMarkup(
      <LectureIndicateur def={{ id: "cvd", name: "CVD" }} raison="Binance uniquement">
        <button disabled>Ajouter</button>
      </LectureIndicateur>
    );
    expect(html).toContain('aria-label="Comprendre CVD"');
    expect(html).toContain('aria-expanded="false"');
    expect(html.match(/disabled/g)).toHaveLength(1);
    expect(html).toContain("Binance uniquement");
    expect(html).toContain("aria-describedby=");
    expect(html).not.toContain(LECTURES.cvd);
  });

  it("distingue les repères faciles à confondre", () => {
    expect(LECTURES.takerBuyRatio).toContain("0,5");
    expect(LECTURES.takerBuySellRatio).toContain("1");
    expect(LECTURES.fundingRate).toContain("0,01 %");
    expect(LECTURES.gmma).toContain("pointillés");
    expect(LECTURES.ttmSqueeze).toContain("fond coloré");
    expect(LECTURES.stablecoinPrint).toContain("couverture");
    expect(LECTURES.hlWhalesNet).toContain("échantillon");
    expect(LECTURES.stratAxisSr).toContain("pré-signal");
  });
});
