import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LectureSmile } from "./LectureSmile";
import type { PointMouvementAttendu } from "../../data/mouvementAttendu";

const mouvement: PointMouvementAttendu = {
  expiryMs: Date.UTC(2026, 9, 2, 8), joursRestants: 4, bruitee: false, forward: 100_000, strikeAtm: 100_000,
  ivAtm: 50, straddleBase: 0.04, straddleUsd: 4000, straddlePct: 4, borneBasse: 96_000, borneHaute: 104_000,
  emIvPct: 5.23, emIvUsd: 5230,
};
const skew = { rr25: -2.58, ivCall: 50, ivPut: 52.58, strikeCall: 104_000, strikePut: 97_000 };

describe("lecture du smile à l’échéance choisie", () => {
  it("distingue le coût des deux primes d’un écart-type et identifie le côté le plus cher en points d’IV", () => {
    const html = renderToStaticMarkup(<LectureSmile mouvement={mouvement} skew={skew} />);
    expect(html).toContain("$96,000");
    expect(html).toContain("$104,000");
    expect(html).toContain("±4.00 %");
    expect(html).not.toContain("5.23 %");
    expect(html).toContain("puts");
    expect(html).toContain("droit de vendre à $97,000");
    expect(html).toContain("droit d’acheter à $104,000");
    expect(html).toContain("52.58 %");
    expect(html).toContain("50.00 %");
    expect(html).toContain("2.58 points");
    expect(html).not.toMatch(/\b2\.58 %/);
    expect(html).toContain("direction");
  });

  it("si un prix manque, ne montre ni intervalle ni fausse amplitude", () => {
    const html = renderToStaticMarkup(<LectureSmile mouvement={{ ...mouvement, straddleBase: null, straddleUsd: null,
      straddlePct: null, borneBasse: null, borneHaute: null }} skew={null} />);
    expect(html).toContain("Amplitude indisponible");
    expect(html).not.toContain("±");
    expect(html).not.toContain("$0");
    expect(html).not.toContain("Voir les deux options");
    expect(html).toContain("(25Δ) indisponible");
  });

  it("échéance très proche, les conditions et le signe changent avec la sélection", () => {
    const html = renderToStaticMarkup(<LectureSmile mouvement={{ ...mouvement, joursRestants: 1, bruitee: true }}
      skew={{ ...skew, rr25: 1.41, ivCall: 53.99 }} />);
    expect(html).toContain("48 h");
    expect(html).toContain("calls");
    expect(html).toContain("1.41 point");
  });
});
