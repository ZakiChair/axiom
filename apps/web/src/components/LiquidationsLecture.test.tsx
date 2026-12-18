import { describe, expect, it } from "vitest";
import { prixLiq } from "./LiquidationsLecture";

describe("lecture des prix publiés", () => {
  it("distingue les bornes des tranches de prix rapprochées", () => {
    expect(prixLiq(93_412)).toBe("93,412.00");
    expect(prixLiq(1.002)).toBe("1.002");
    expect(prixLiq(1.0025)).toBe("1.0025");
    expect(prixLiq(0.00000012)).toBe("0.00000012");
    expect(prixLiq(0.000000125)).toBe("0.000000125");
  });
});
