/**
 * Fenêtre LIQ — calculs PURS : filtre de fenêtre glissante, stats agrégées (totaux
 * long/short, dominance, max, répartition par venue), buckets temporels du
 * mini-histogramme et magnitude log du feed.
 */
import { describe, expect, it } from "vitest";
import type { LiqEvent } from "../chart/liquidationMarkers";
import type { LiqDaemon, SanteLiquidationsDaemon } from "../data/daemon";
import { SEUIL_COLLECTEUR_MUET_MS } from "../data/daemon";
import {
  bucketsTemporels,
  bucketsPrix,
  couvreFenetre,
  daemonVersEvenements,
  filtrerFenetre,
  grouperCascades,
  libelleCollecteHeat,
  libelleSourceHl,
  magnitudeRelative,
  statsLiquidations,
  topLiquidations,
  usdParMinute,
} from "./liquidationsWindow.util";

/** Fabrique un LiqEvent avec défauts raisonnables. */
function ev(partiel: Partial<LiqEvent>): LiqEvent {
  return { time: 1_000, side: "long", price: 100, qty: 1, usd: 100, venue: "bybit", ...partiel };
}

describe("filtrerFenetre", () => {
  it("ne garde que les événements à time ≥ depuisMs (borne incluse)", () => {
    const events = [ev({ time: 999 }), ev({ time: 1_000 }), ev({ time: 2_000 })];
    expect(filtrerFenetre(events, 1_000).map((e) => e.time)).toEqual([1_000, 2_000]);
  });
  it("liste vide → liste vide", () => {
    expect(filtrerFenetre([], 0)).toEqual([]);
  });
});

describe("statsLiquidations", () => {
  it("agrège totaux long/short, dominance, nb, max et répartition par venue", () => {
    const events = [
      ev({ side: "long", usd: 300, venue: "bybit" }),
      ev({ side: "long", usd: 100, venue: "okx" }),
      ev({ side: "short", usd: 600, venue: "bybit" }),
    ];
    const s = statsLiquidations(events);
    expect(s.longUsd).toBe(400);
    expect(s.shortUsd).toBe(600);
    expect(s.total).toBe(1_000);
    expect(s.partLong).toBeCloseTo(0.4);
    expect(s.nb).toBe(3);
    expect(s.maxUsd).toBe(600);
    expect(s.parVenue).toEqual({
      bybit: { usd: 900, nb: 2 },
      okx: { usd: 100, nb: 1 },
    });
  });
  it("liste vide → zéros et partLong null (pas de division par zéro)", () => {
    const s = statsLiquidations([]);
    expect(s).toMatchObject({ longUsd: 0, shortUsd: 0, total: 0, partLong: null, nb: 0, maxUsd: 0 });
    expect(s.parVenue).toEqual({});
  });
});

describe("bucketsTemporels", () => {
  it("répartit les événements dans nBuckets réguliers sur [depuisMs, nowMs]", () => {
    const events = [
      ev({ time: 0, side: "long", usd: 10 }), // bucket 0
      ev({ time: 40, side: "short", usd: 20 }), // bucket 1 (pas = 25)
      ev({ time: 99, side: "long", usd: 30 }), // dernier bucket
      ev({ time: 100, side: "short", usd: 40 }), // borne nowMs incluse → dernier bucket
    ];
    const buckets = bucketsTemporels(events, 0, 100, 4);
    expect(buckets).toHaveLength(4);
    expect(buckets.map((b) => b.t)).toEqual([0, 25, 50, 75]);
    expect(buckets[0]).toEqual({ t: 0, longUsd: 10, shortUsd: 0 });
    expect(buckets[1]).toEqual({ t: 25, longUsd: 0, shortUsd: 20 });
    expect(buckets[2]).toEqual({ t: 50, longUsd: 0, shortUsd: 0 });
    expect(buckets[3]).toEqual({ t: 75, longUsd: 30, shortUsd: 40 });
  });
  it("écarte les événements hors fenêtre", () => {
    const buckets = bucketsTemporels([ev({ time: -1, usd: 5 }), ev({ time: 101, usd: 5 })], 0, 100, 2);
    expect(buckets.every((b) => b.longUsd === 0 && b.shortUsd === 0)).toBe(true);
  });
  it("paramètres dégénérés (nBuckets < 1 ou fenêtre vide) → []", () => {
    expect(bucketsTemporels([ev({})], 0, 100, 0)).toEqual([]);
    expect(bucketsTemporels([ev({})], 100, 100, 4)).toEqual([]);
  });
});

describe("bucketsPrix", () => {
  it("range chaque prix publié une fois et conserve les tranches vides", () => {
    const tranches = bucketsPrix([
      ev({ price: 104, side: "short", usd: 40 }),
      ev({ price: 100, usd: 5 }),
      ev({ price: 102, side: "short", usd: 20 }),
      ev({ price: 100.25, usd: 11 }),
      ev({ price: 99, approx: true }),
    ], 5);
    expect(tranches.map(t => t.min)).toEqual([100, 101, 102, 103, 104]);
    expect(tranches.map(t => [t.longUsd, t.shortUsd])).toEqual([[16, 0], [0, 0], [0, 20], [0, 0], [0, 40]]);
    expect(tranches.at(-1)?.max).toBe(105);
  });
  it("distingue un prix unique du manque d’observations", () => {
    expect(bucketsPrix([ev({ price: 0 }), ev({ price: NaN })], 32)).toEqual([]);
    expect(bucketsPrix([ev({}), ev({ side: "short" })], 32)).toEqual([{ min: 100, max: 100, longUsd: 100, shortUsd: 100 }]);
  });
  it("préserve les deux côtés aux limites décimales et les petits prix", () => {
    const tranches = bucketsPrix([ev({ price: .00000012 }), ev({ price: .00000015, side: "short" })], 4);
    expect(tranches.length).toBeLessThanOrEqual(4);
    expect(tranches[0]?.longUsd).toBe(100);
    expect(tranches.at(-1)?.shortUsd).toBe(100);
  });
});

describe("daemonVersEvenements", () => {
  it("traduit t → time et copie side/price/qty/usd/venue (jamais de flag approx)", () => {
    const rows: LiqDaemon[] = [
      { t: 1_000, venue: "okx", side: "short", price: 200, qty: 2, usd: 400 },
      { t: 2_000, venue: "bybit", side: "long", price: 100, qty: 3, usd: 300 },
    ];
    expect(daemonVersEvenements(rows)).toEqual([
      { time: 1_000, side: "short", price: 200, qty: 2, usd: 400, venue: "okx" },
      { time: 2_000, side: "long", price: 100, qty: 3, usd: 300, venue: "bybit" },
    ]);
  });
  it("liste vide → liste vide", () => {
    expect(daemonVersEvenements([])).toEqual([]);
  });
});

describe("topLiquidations", () => {
  it("renvoie les n plus grosses liquidations, triées par notionnel décroissant", () => {
    const events = [ev({ usd: 100 }), ev({ usd: 500 }), ev({ usd: 300 }), ev({ usd: 200 })];
    const copie = [...events];
    expect(topLiquidations(events, 2).map((e) => e.usd)).toEqual([500, 300]);
    // L'entrée n'est pas mutée (tri sur copie).
    expect(events).toEqual(copie);
  });
  it("n plus grand que la liste → toute la liste triée", () => {
    expect(topLiquidations([ev({ usd: 1 }), ev({ usd: 2 })], 10).map((e) => e.usd)).toEqual([2, 1]);
  });
  it("n ≤ 0 ou liste vide → []", () => {
    expect(topLiquidations([ev({})], 0)).toEqual([]);
    expect(topLiquidations([], 5)).toEqual([]);
  });
});

describe("grouperCascades", () => {
  // Entrée en ordre ANTÉ-CHRONOLOGIQUE (du plus récent au plus ancien), comme le feed.

  it("fusionne les liq consécutives de même côté espacées de < ecartMs et agrège", () => {
    const events = [
      ev({ time: 5_000, side: "long", usd: 300, price: 105, venue: "bybit" }),
      ev({ time: 4_000, side: "long", usd: 200, price: 95, venue: "okx" }),
      ev({ time: 3_000, side: "long", usd: 100, price: 100, venue: "bybit" }),
    ];
    const items = grouperCascades(events);
    expect(items).toHaveLength(1);
    const g = items[0];
    if (g?.type !== "groupe") throw new Error("groupe attendu");
    expect(g.events.map((e) => e.time)).toEqual([5_000, 4_000, 3_000]); // ordre feed conservé
    expect(g.sommeUsd).toBe(600);
    expect(g.prixMin).toBe(95);
    expect(g.prixMax).toBe(105);
    expect(g.side).toBe("long");
    expect(g.venues).toEqual(["bybit", "okx"]); // uniques, ordre d'apparition
    expect(g.debut).toBe(3_000);
    expect(g.fin).toBe(5_000);
  });

  it("coupe le groupe sur changement de côté (liq consécutives uniquement)", () => {
    const events = [
      ev({ time: 3_000, side: "long" }),
      ev({ time: 2_500, side: "short" }),
      ev({ time: 2_000, side: "long" }),
    ];
    const items = grouperCascades(events);
    expect(items.map((i) => i.type)).toEqual(["seul", "seul", "seul"]);
  });

  it("coupe le groupe quand l'écart atteint ecartMs (borne exclue)", () => {
    const events = [
      ev({ time: 10_000, side: "short" }),
      ev({ time: 8_000, side: "short" }), // écart = 2 000 = ecartMs → PAS groupé
      ev({ time: 6_001, side: "short" }), // écart = 1 999 < ecartMs → groupé avec 8 000
    ];
    const items = grouperCascades(events, 2_000);
    expect(items.map((i) => i.type)).toEqual(["seul", "groupe"]);
    const g = items[1];
    if (g?.type !== "groupe") throw new Error("groupe attendu");
    expect(g.events.map((e) => e.time)).toEqual([8_000, 6_001]);
  });

  it("une liq isolée reste une ligne seule (référence conservée)", () => {
    const seul = ev({ time: 1_000 });
    const items = grouperCascades([seul]);
    expect(items).toEqual([{ type: "seul", ev: seul }]);
  });

  it("conserve l'ordre anté-chronologique des items du feed", () => {
    const events = [
      ev({ time: 9_000, side: "long" }),
      ev({ time: 5_000, side: "short", usd: 10 }),
      ev({ time: 4_500, side: "short", usd: 20 }),
      ev({ time: 1_000, side: "long" }),
    ];
    const items = grouperCascades(events);
    expect(items.map((i) => i.type)).toEqual(["seul", "groupe", "seul"]);
    expect(items[0]?.type === "seul" && items[0].ev.time).toBe(9_000);
    expect(items[2]?.type === "seul" && items[2].ev.time).toBe(1_000);
  });

  it("liste vide → []", () => {
    expect(grouperCascades([])).toEqual([]);
  });
});

describe("usdParMinute", () => {
  it("somme les usd des événements de la dernière minute glissante (borne incluse)", () => {
    const now = 100_000;
    const events = [
      ev({ time: now - 60_001, usd: 1 }), // hors fenêtre
      ev({ time: now - 60_000, usd: 10 }), // borne incluse
      ev({ time: now - 1_000, usd: 100 }),
      ev({ time: now, usd: 1_000 }),
    ];
    expect(usdParMinute(events, now)).toBe(1_110);
  });

  it("liste vide → 0", () => {
    expect(usdParMinute([], 1_000_000)).toBe(0);
  });
});

describe("couvreFenetre", () => {
  const now = 10_000_000;
  it("buffer vide → false", () => {
    expect(couvreFenetre([], 3_600_000, now)).toBe(false);
  });
  it("un seul événement récent (now − 60 s) ne couvre pas l'heure → false", () => {
    expect(couvreFenetre([ev({ time: now - 60_000 })], 3_600_000, now)).toBe(false);
  });
  it("un événement plus vieux que la fenêtre (now − 2 h) → true", () => {
    expect(couvreFenetre([ev({ time: now - 2 * 3_600_000 })], 3_600_000, now)).toBe(true);
  });
});

describe("magnitudeRelative", () => {
  it("échelle log ∈ [0,1] : 0 pour usd nul, 1 pour usd = maxUsd", () => {
    expect(magnitudeRelative(0, 1_000_000)).toBe(0);
    expect(magnitudeRelative(1_000_000, 1_000_000)).toBe(1);
    const mi = magnitudeRelative(1_000, 1_000_000);
    expect(mi).toBeGreaterThan(0);
    expect(mi).toBeLessThan(1);
  });
  it("maxUsd ≤ 0 → 0 (pas de NaN)", () => {
    expect(magnitudeRelative(100, 0)).toBe(0);
  });
});

describe("libelleSourceHl (honnêteté de la source Hyperliquid)", () => {
  const NOW = 10_000_000;
  function santeHl(hl: Record<string, unknown>): SanteLiquidationsDaemon {
    return {
      demarreTs: NOW - 10 * 60_000,
      venues: {
        hyperliquid: {
          dernierMessageTs: NOW - 5_000,
          derniereErreur: null,
          partiel: true,
          couverture: 0.55,
          adressesSuivies: 10,
          ...hl,
        },
      },
    };
  }

  it("null sans santé daemon ou sans venue hyperliquid", () => {
    expect(libelleSourceHl(null, NOW)).toBeNull();
    expect(
      libelleSourceHl(
        { demarreTs: NOW, venues: { bybit: { dernierMessageTs: NOW, derniereErreur: null } } },
        NOW,
      ),
    ).toBeNull();
  });

  it("venue vivante : adresses suivies + couverture mesurée + différé", () => {
    expect(libelleSourceHl(santeHl({}), NOW)).toBe(
      "Hyperliquid : 10 adresses suivies · couverture ≈ 55 % du flux makers · différé ≤ 30 s",
    );
  });

  it("couverture null → « couverture en mesure » ; erreur ajoutée en fin", () => {
    expect(
      libelleSourceHl(
        santeHl({ couverture: null, derniereErreur: "limite : 10 users" }),
        NOW,
      ),
    ).toBe(
      "Hyperliquid : 10 adresses suivies · couverture en mesure · différé ≤ 30 s · limite : 10 users",
    );
  });

  it("venue muette (> seuil, bornée au démarrage) → « flux muet depuis N min »", () => {
    const muet = santeHl({ dernierMessageTs: 0 });
    const now = NOW - 10 * 60_000 + SEUIL_COLLECTEUR_MUET_MS + 60_000;
    expect(libelleSourceHl(muet, now)).toBe(
      `Hyperliquid : flux muet depuis ${Math.round((SEUIL_COLLECTEUR_MUET_MS + 60_000) / 60_000)} min`,
    );
  });
});

describe("libelleCollecteHeat — ligne de collecte des instantanés HL", () => {
  const now = Date.UTC(2024, 0, 10, 12);
  const collecte = {
    actif: true,
    dernierInstantaneTs: now - 4 * 60_000,
    periodeMs: 300_000,
    retentionMs: 14 * 24 * 3_600_000,
    premierTs: now - 2 * 86_400_000,
  };

  it("daemon jamais joint / collecte arrêtée : raison explicite", () => {
    expect(libelleCollecteHeat(null, 0, null, now)).toContain("daemon axiomd");
    expect(libelleCollecteHeat({ ...collecte, actif: false }, 0, null, now)).toContain(
      "collecte daemon arrêtée",
    );
  });

  it("collecte active : depuis, instantanés, rétention, dernier âge, couverture mesurée", () => {
    const l = libelleCollecteHeat(collecte, 42, 0.23, now);
    expect(l).toContain("Heatmap HL : collecte daemon active depuis");
    expect(l).toContain("42 instantanés (14 j)");
    expect(l).toContain("dernier il y a 4 min");
    expect(l).toContain("couverture ≈ 23 % OI");
  });

  it("aucun instantané / couverture inconnue : « jamais » et « couverture en mesure »", () => {
    const l = libelleCollecteHeat(
      { ...collecte, dernierInstantaneTs: 0, premierTs: null },
      0,
      null,
      now,
    );
    expect(l).toContain("0 instantané");
    expect(l).toContain("dernier jamais");
    expect(l).toContain("couverture en mesure");
  });
});
