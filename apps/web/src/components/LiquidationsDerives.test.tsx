import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LiquidationsDerives } from "./LiquidationsDerives";

describe("liquidations observées dans Dérivés", () => {
  const a = { time: Date.UTC(2026, 11, 18, 12), longUsd: 300_000, shortUsd: 50_000 };
  it("distingue les rachats des ventes et garde l’espace d’un intervalle sans observation", () => {
    const b = { time: a.time + 600_000, longUsd: 0, shortUsd: 150_000 };
    const html = renderToStaticMarkup(<LiquidationsDerives buckets={[a, b]} />);
    expect(html).toContain("Shorts");
    expect(html).toContain("Longs");
    expect(html).toContain("$300.00K");
    expect(html).toContain("$200.00K");
    expect(html).toContain("sans montant rapporté");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("Pic");
    expect(html).not.toContain("NaN");
  });
  it("retire la figure en l’absence de données", () => {
    expect(renderToStaticMarkup(<LiquidationsDerives buckets={[]} />)).toBe("");
  });
});
