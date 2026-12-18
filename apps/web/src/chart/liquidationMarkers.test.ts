/**
 * Heatmap de liquidations — logique PURE : taille de bucket « jolie », index de bucket,
 * colormap viridis (interpolée + clampée), et le NOUVEAU modèle d'événements bruts
 * (sérialisation v2, fusion/dédoublonnage, borne FIFO, seed Coinalyze). Le rendu
 * KLineChart et le couplage aux stores ne sont pas testés.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// liquidationMarkers.ts appelle registerOverlay + importe ./drawing (klinecharts) et
// ../store/theme (pose [data-theme] au chargement) + s'abonne à des flux WS/daemon à
// l'import : on stub le tout pour importer les fonctions PURES en environnement Node.
import { vi } from "vitest";
vi.mock("klinecharts", () => ({ registerOverlay: () => {} }));
vi.mock("./drawing", () => ({ getActiveChart: () => null }));
vi.mock("../store/theme", () => ({
  themeStore: { getState: () => ({ theme: "dark" }), subscribe: () => () => {} },
}));
// Espions hoistés : le refcount UI (retenirFluxLiq) est testé sur le VRAI sync() du
// singleton — on observe l'ouverture/fermeture de l'abonnement via ces spies.
const { subSpy, unsubSpy } = vi.hoisted(() => {
  const unsubSpy = vi.fn();
  const subSpy = vi.fn((_symbole: string, _ecoute: (liq: import("../data/liquidations").Liquidation) => void) => unsubSpy);
  return { subSpy, unsubSpy };
});
vi.mock("../data/liquidations", () => ({ subscribeLiquidations: subSpy }));
// Amorçage : le daemon et le fournisseur tiers sont pilotés par test (l'ORDRE des replis
// est justement ce qu'on vérifie) ; les pures de santé (`collecteurLiqMuet`) restent RÉELLES.
const { liqGetSpy, coinalyzeSpy, santeSpy, supporteSpy } = vi.hoisted(() => ({
  liqGetSpy: vi.fn<(symbol: string, opts: import("../data/daemon").OptionsLiquidationsGet) => Promise<unknown[] | null>>(async () => null),
  coinalyzeSpy: vi.fn<() => Promise<unknown[]>>(async () => []),
  santeSpy: vi.fn<() => unknown>(() => null),
  supporteSpy: vi.fn(() => false),
}));
vi.mock("../data/coinalyze", () => ({ fetchLiquidationHistory: coinalyzeSpy }));
vi.mock("../data/daemon", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../data/daemon")>()),
  liquidationsGet: liqGetSpy,
  liquidationsPush: async () => false,
  santeLiquidationsDaemon: santeSpy,
  daemonSupporte: supporteSpy,
}));

import type { Candle } from "@axiom/types";
import { marketStore } from "../store/market";
import {
  bornerEvenements,
  bucketIndex,
  candleContenant,
  couleurViridis,
  dernierTempsVenue,
  deserialiserEvenements,
  fusionnerEvenements,
  joursApproxDansEvenements,
  joursSansEvenements,
  filtrerSeedSurJours,
  fluxLiqRetenu,
  liqEventsStore,
  liqMarksStore,
  MAX_EVENTS,
  PERIODE_POLL_HL_MS,
  retenirFluxLiq,
  seedDepuisCoinalyze,
  serialiserEvenements,
  tailleBucket,
  type LiqEvent,
} from "./liquidationMarkers";

describe("tailleBucket", () => {
  it("~0,1 % du prix arrondi à un pas joli (1/2/5 × 10ⁿ)", () => {
    expect(tailleBucket(65000)).toBe(50); // 65 → 50
    expect(tailleBucket(1900)).toBe(2); // 1.9 → 2
    expect(tailleBucket(100)).toBe(0.1); // 0.1 → 0.1
    expect(tailleBucket(0.001)).toBeCloseTo(1e-6, 12); // 1e-6 → 1e-6
  });
  it("prix nul/invalide → repli 1", () => {
    expect(tailleBucket(0)).toBe(1);
    expect(tailleBucket(NaN)).toBe(1);
  });
});

describe("bucketIndex", () => {
  it("floor(prix/taille) — même bucket dans la bande [idx·t, (idx+1)·t)", () => {
    expect(bucketIndex(65020, 50)).toBe(1300); // 65000..65050 → 1300
    expect(bucketIndex(65049, 50)).toBe(1300);
    expect(bucketIndex(65050, 50)).toBe(1301);
  });
});

describe("couleurViridis", () => {
  it("arrêts exacts aux bornes et au milieu", () => {
    expect(couleurViridis(0)).toEqual([68, 1, 84]); // violet
    expect(couleurViridis(0.5)).toEqual([33, 145, 140]); // teal
    expect(couleurViridis(1)).toEqual([253, 231, 37]); // jaune
  });
  it("clampe hors [0,1]", () => {
    expect(couleurViridis(-2)).toEqual([68, 1, 84]);
    expect(couleurViridis(5)).toEqual([253, 231, 37]);
  });
  it("interpole entre deux arrêts (t=0.125 → milieu violet↔bleu)", () => {
    // seg=0.5 entre [68,1,84] et [59,82,139] → moyenne arrondie
    expect(couleurViridis(0.125)).toEqual([64, 42, 112]);
  });
});

describe("persistance des événements v3 (serialiser/deserialiser)", () => {
  const evs: LiqEvent[] = [
    { time: 1000, side: "long", price: 64000, qty: 0.5, usd: 32000, venue: "bybit" },
    { time: 2000, side: "short", price: 65400, qty: 0.2, usd: 13080, venue: "binance" },
  ];

  it("aller-retour préservant les événements (side, prix, qty, usd, venue)", () => {
    const round = deserialiserEvenements(serialiserEvenements(evs));
    expect(round).toEqual(evs);
  });

  it("corrige uniquement les positions Bybit du format v2, une seule fois", () => {
    const v2 = JSON.stringify({ v: 2, e: [[1000, 1, 64000, 0.5, 32000, "bybit"], [2000, 1, 65400, 0.2, 13080, "binance"]] });
    const convertis = deserialiserEvenements(v2);
    expect(convertis).toEqual(evs);
    expect(deserialiserEvenements(serialiserEvenements(convertis))).toEqual(evs);
  });

  it("ancien format v1 {t,b} → [] (jeté)", () => {
    const v1 = JSON.stringify({ t: 50, b: [[1300, 5000], [1301, 12000]] });
    expect(deserialiserEvenements(v1)).toEqual([]);
  });

  it("tolère l'absent / corrompu / mauvaise version → []", () => {
    expect(deserialiserEvenements(null)).toEqual([]);
    expect(deserialiserEvenements("pas du json")).toEqual([]);
    expect(deserialiserEvenements(JSON.stringify({ v: 1, e: [] }))).toEqual([]);
    expect(deserialiserEvenements(JSON.stringify({ v: 2 }))).toEqual([]); // e absent
  });

  it("écarte les tuples invalides (mauvaise longueur / side hors 0-1 / prix ≤ 0 / venue non-string)", () => {
    const raw = JSON.stringify({
      v: 3,
      e: [
        [1000, 0, 64000, 0.5, 32000, "bybit"], // valide
        [1000, 2, 64000, 0.5, 32000, "bybit"], // side01 invalide
        [1000, 0, -1, 0.5, 32000, "bybit"], // prix ≤ 0
        [1000, 0, 64000, 0.5, 32000], // longueur ≠ 6
        [1000, 0, 64000, 0.5, 32000, 42], // venue non-string
      ],
    });
    expect(deserialiserEvenements(raw)).toEqual([
      { time: 1000, side: "long", price: 64000, qty: 0.5, usd: 32000, venue: "bybit" },
    ]);
  });

  it("exclut les événements approx (seed Coinalyze) de la persistance", () => {
    // Le tuple v2 (6 champs, figé) ne porte pas `approx` : persister un événement approx le
    // ferait réapparaître au reload comme événement réel (et bloquerait le re-seed). On ne
    // persiste donc QUE les événements réels ; leur round-trip reste inchangé.
    const mixte: LiqEvent[] = [
      ...evs,
      { time: 3000, side: "long", price: 63000, qty: NaN, usd: 5000, venue: "coinalyze", approx: true },
    ];
    expect(deserialiserEvenements(serialiserEvenements(mixte))).toEqual(evs);
  });

  it("ne persiste que les PERSIST_EVENTS derniers événements", () => {
    // 4000 > PERSIST_EVENTS (3000) : on ne garde que les 3000 derniers (les plus récents).
    const gros: LiqEvent[] = Array.from({ length: 4000 }, (_, i) => ({
      time: i,
      side: "long",
      price: 100 + i,
      qty: 1,
      usd: 100,
      venue: "bybit",
    }));
    const round = deserialiserEvenements(serialiserEvenements(gros));
    expect(round.length).toBe(3000);
    expect(round[0]?.time).toBe(1000); // le plus ancien conservé = index 1000
    expect(round[round.length - 1]?.time).toBe(3999);
  });
});

describe("bornerEvenements (FIFO)", () => {
  it("écarte les plus anciens quand la longueur dépasse la borne", () => {
    const evs: LiqEvent[] = Array.from({ length: 5 }, (_, i) => ({
      time: i,
      side: "long",
      price: 100,
      qty: 1,
      usd: 1,
      venue: "bybit",
    }));
    const borne = bornerEvenements(evs, 3);
    expect(borne.map((e) => e.time)).toEqual([2, 3, 4]); // 3 derniers
  });

  it("renvoie tel quel si sous la borne", () => {
    const evs: LiqEvent[] = [{ time: 1, side: "long", price: 100, qty: 1, usd: 1, venue: "bybit" }];
    expect(bornerEvenements(evs, 3)).toBe(evs);
  });
});

describe("fusionnerEvenements (fusion + dédoublonnage)", () => {
  it("dédoublonne par clé t|venue|side|price|qty et trie par temps croissant", () => {
    const local: LiqEvent[] = [
      { time: 2000, side: "long", price: 64000, qty: 0.5, usd: 32000, venue: "bybit" },
      { time: 1000, side: "short", price: 65000, qty: 0.1, usd: 6500, venue: "bybit" },
    ];
    const daemon: LiqEvent[] = [
      // Doublon exact du 1er événement local (même t|venue|price|qty) → écarté.
      { time: 2000, side: "long", price: 64000, qty: 0.5, usd: 32000, venue: "bybit" },
      { time: 1500, side: "long", price: 63000, qty: 0.2, usd: 12600, venue: "binance" },
    ];
    const fusion = fusionnerEvenements(local, daemon);
    expect(fusion.map((e) => e.time)).toEqual([1000, 1500, 2000]); // trié, sans doublon
  });

  it("ne confond pas deux événements de même temps mais prix/venue différents", () => {
    const a: LiqEvent[] = [{ time: 1000, side: "long", price: 64000, qty: 1, usd: 1, venue: "bybit" }];
    const b: LiqEvent[] = [{ time: 1000, side: "long", price: 64000, qty: 1, usd: 1, venue: "binance" }];
    expect(fusionnerEvenements(a, b)).toHaveLength(2);
    expect(fusionnerEvenements(a, [{ ...a[0]!, side: "short" }])).toHaveLength(2);
  });
});

describe("dernierTempsVenue (curseur du poll HL)", () => {
  it("renvoie le plus grand time de la venue, null si absente", () => {
    const events: LiqEvent[] = [
      { time: 3000, side: "long", price: 1, qty: 1, usd: 1, venue: "hyperliquid" },
      { time: 5000, side: "long", price: 1, qty: 1, usd: 1, venue: "bybit" },
      { time: 4000, side: "short", price: 1, qty: 1, usd: 1, venue: "hyperliquid" },
    ];
    expect(dernierTempsVenue(events, "hyperliquid")).toBe(4000);
    expect(dernierTempsVenue(events, "okx")).toBeNull();
    expect(dernierTempsVenue([], "hyperliquid")).toBeNull();
  });
});

describe("amorçage Coinalyze (candleContenant / seedDepuisCoinalyze)", () => {
  function candle(time: number, low: number, high: number): Candle {
    return { time, open: low, high, low, close: high, volume: 1 };
  }
  const candles: Candle[] = [candle(1000, 64000, 64200), candle(2000, 65000, 65400)];

  it("candleContenant renvoie la bougie contenant t (plus grand temps ≤ t), undefined si avant", () => {
    expect(candleContenant(candles, 1500)?.time).toBe(1000);
    expect(candleContenant(candles, 2000)?.time).toBe(2000);
    expect(candleContenant(candles, 9999)?.time).toBe(2000);
    expect(candleContenant(candles, 500)).toBeUndefined();
  });

  it("place le LONG au bas et le SHORT au haut de la bougie contenante, avec approx:true", () => {
    const seed = seedDepuisCoinalyze(
      [
        { time: 1500, longUsd: 3000, shortUsd: 1000 },
        { time: 2500, longUsd: 500, shortUsd: 2000 },
      ],
      candles,
    );
    // Bougie [64000,64200] : long au low 64000, short au high 64200.
    expect(seed).toContainEqual(
      expect.objectContaining({ time: 1500, side: "long", price: 64000, usd: 3000, approx: true }),
    );
    expect(seed).toContainEqual(
      expect.objectContaining({ time: 1500, side: "short", price: 64200, usd: 1000, approx: true }),
    );
    // Bougie [65000,65400] : long au low 65000, short au high 65400.
    expect(seed).toContainEqual(
      expect.objectContaining({ time: 2500, side: "long", price: 65000, usd: 500, approx: true }),
    );
    expect(seed).toContainEqual(
      expect.objectContaining({ time: 2500, side: "short", price: 65400, usd: 2000, approx: true }),
    );
    expect(seed.every((e) => e.venue === "coinalyze")).toBe(true);
  });

  it("ignore les intervalles hors des bougies chargées et les volumes nuls", () => {
    const seed = seedDepuisCoinalyze(
      [{ time: 10, longUsd: 100, shortUsd: 100 }, { time: 1500, longUsd: 0, shortUsd: 0 }],
      candles,
    );
    expect(seed).toHaveLength(0);
  });
});

describe("liqMarksStore — mode de coloration (intensité / dominance)", () => {
  it("défaut « intensite » ; setMode force, basculerMode alterne", () => {
    expect(liqMarksStore.getState().mode).toBe("intensite");
    liqMarksStore.getState().basculerMode();
    expect(liqMarksStore.getState().mode).toBe("dominance");
    liqMarksStore.getState().basculerMode();
    expect(liqMarksStore.getState().mode).toBe("intensite");
    liqMarksStore.getState().setMode("dominance");
    expect(liqMarksStore.getState().mode).toBe("dominance");
    liqMarksStore.getState().setMode("intensite"); // remise à l'état par défaut
    expect(liqMarksStore.getState().mode).toBe("intensite");
  });
});

describe("retenirFluxLiq (refcount des consommateurs UI)", () => {
  it("active l'abonnement quand SEULE la fenêtre retient le flux (heatmap OFF), le coupe à la relâche", () => {
    expect(liqMarksStore.getState().actif).toBe(false);
    subSpy.mockClear();
    unsubSpy.mockClear();
    const relacher = retenirFluxLiq();
    expect(subSpy).toHaveBeenCalledTimes(1);
    relacher();
    expect(unsubSpy).toHaveBeenCalledTimes(1);
    // Buffer vidé et publié à l'arrêt (état « inactif » propre).
    expect(liqEventsStore.getState().events).toEqual([]);
  });

  it("refcount : un seul abonnement pour deux reteneurs ; relâche idempotente", () => {
    subSpy.mockClear();
    unsubSpy.mockClear();
    const r1 = retenirFluxLiq();
    const r2 = retenirFluxLiq();
    expect(subSpy).toHaveBeenCalledTimes(1); // pas de 2e WS pour le 2e reteneur
    r1();
    r1(); // double relâche du même jeton → no-op (ne vole pas la retenue de r2)
    expect(unsubSpy).not.toHaveBeenCalled();
    r2();
    expect(unsubSpy).toHaveBeenCalledTimes(1);
  });

  it("heatmap ON : l'abonnement survit à la relâche de la fenêtre, tombe à la bascule OFF", () => {
    subSpy.mockClear();
    unsubSpy.mockClear();
    const relacher = retenirFluxLiq();
    liqMarksStore.getState().basculer(); // heatmap ON
    relacher();
    expect(unsubSpy).not.toHaveBeenCalled(); // la bascule retient encore le flux
    liqMarksStore.getState().basculer(); // heatmap OFF → plus aucun reteneur
    expect(unsubSpy).toHaveBeenCalledTimes(1);
  });
});

describe("amorce du buffer — repli tiers quand le collecteur daemon est MUET", () => {
  /** Santé d'un collecteur qui n'a jamais rien reçu depuis un daemon démarré en 1970. */
  const SANTE_MUETTE = {
    demarreTs: 0,
    venues: { bybit: { dernierMessageTs: 0, derniereErreur: null } },
  };
  const candles: Candle[] = [
    { time: 1000, open: 64000, high: 64200, low: 64000, close: 64200, volume: 1 },
  ];

  beforeEach(() => {
    // Historique d'appels remis à zéro (convention du fichier, cf. mockClear ci-dessus) :
    // sans cela le cas « collecteur vivant » lirait l'appel Coinalyze du cas précédent.
    liqGetSpy.mockClear();
    coinalyzeSpy.mockClear();
    santeSpy.mockClear();
    liqGetSpy.mockResolvedValue(null);
    coinalyzeSpy.mockResolvedValue([]);
    santeSpy.mockReturnValue(null);
    marketStore.setState({ candles });
  });

  it("daemon qui répond VIDE mais collecteur muet → repli Coinalyze", async () => {
    marketStore.setState({ symbol: "XRPUSDT" });
    liqGetSpy.mockResolvedValue([]); // daemon joignable, historique vide
    santeSpy.mockReturnValue(SANTE_MUETTE);
    coinalyzeSpy.mockResolvedValue([{ time: 1500, longUsd: 3000, shortUsd: 0 }]);

    const relacher = retenirFluxLiq();
    await vi.waitFor(() => expect(liqEventsStore.getState().events.length).toBeGreaterThan(0));
    expect(liqEventsStore.getState().events[0]?.venue).toBe("coinalyze");
    relacher();
  });

  it("daemon VIDE et collecteur VIVANT → repli Coinalyze CIBLÉ sur les jours sans événement réel", async () => {
    marketStore.setState({ symbol: "DOTUSDT" });
    // Collecteur vivant : l'historique daemon fait foi pour les jours qu'il couvre ;
    // les jours SANS aucun événement réel sont complétés par Coinalyze (filtré).
    liqGetSpy.mockResolvedValue([]);
    santeSpy.mockReturnValue({
      demarreTs: Date.now(),
      venues: { bybit: { dernierMessageTs: Date.now(), derniereErreur: null } },
    });
    coinalyzeSpy.mockResolvedValue([{ time: 1500, longUsd: 3000, shortUsd: 0 }]);

    const relacher = retenirFluxLiq();
    await vi.waitFor(() => expect(coinalyzeSpy).toHaveBeenCalled());
    // Le point de 1970 ne tombe sur aucun jour manquant de la fenêtre 7 j → filtré.
    expect(liqEventsStore.getState().events).toEqual([]);
    relacher();
  });

  it("collecteur vivant + jour récent manquant → le seed Coinalyze de CE jour est gardé", async () => {
    // Paire propre à ce scénario, son historique restera en mémoire après la fermeture.
    marketStore.setState({ symbol: "LTCUSDT" });
    // Un événement réel daemon aujourd'hui + un point Coinalyze d'hier : hier est un
    // jour manquant → le seed est conservé ; aujourd'hui (couvert) n'est pas re-seedé.
    liqGetSpy.mockResolvedValue([
      { t: Date.now() - 60_000, side: "long", price: 100, qty: 1, usd: 50, venue: "bybit" },
    ]);
    santeSpy.mockReturnValue({
      demarreTs: Date.now(),
      venues: { bybit: { dernierMessageTs: Date.now(), derniereErreur: null } },
    });
    coinalyzeSpy.mockResolvedValue([
      { time: Date.now() - 26 * 3_600_000, longUsd: 3000, shortUsd: 0 },
    ]);

    const relacher = retenirFluxLiq();
    await vi.waitFor(() =>
      expect(liqEventsStore.getState().events.some((e) => e.venue === "coinalyze")).toBe(true),
    );
    const evts = liqEventsStore.getState().events;
    expect(evts.some((e) => e.venue === "bybit")).toBe(true);
    expect(evts.filter((e) => e.venue === "coinalyze")).toHaveLength(1);
    expect(evts.find((e) => e.venue === "coinalyze")?.approx).toBe(true);
    relacher();
  });
});

// ───────── Repli Coinalyze par jour (collecteur vivant, jours manquants) ─────────

describe("joursSansEvenements / filtrerSeedSurJours / joursApproxDansEvenements", () => {
  const t = (j: number, h = 12) => Date.UTC(2024, 0, j, h);
  const ev = (
    partial: Partial<LiqEvent> & Pick<LiqEvent, "time" | "side" | "price" | "usd">,
  ): LiqEvent => ({ qty: 1, venue: "test", ...partial });

  it("liste les jours UTC de la fenêtre sans événement de venue réelle", () => {
    const events = [
      ev({ time: t(2), side: "long", price: 1, usd: 1 }), // venue "test" → jour 2 couvert
      ev({ time: t(4), side: "short", price: 1, usd: 1, venue: "coinalyze", approx: true }),
      // approx seul → le jour 4 reste « sans événement réel »
    ];
    const jours = joursSansEvenements(events, t(1, 0), t(5, 0), t(5, 12));
    expect(jours.has("2024-01-02")).toBe(false);
    expect(jours.has("2024-01-03")).toBe(true);
    expect(jours.has("2024-01-04")).toBe(true);
    // Le jour courant (2024-01-05) est EXCLU même sans événement : il est partiel,
    // des événements réels arriveront — un seed approx y ferait doublon.
    expect(jours.has("2024-01-05")).toBe(false);
    expect(jours.size).toBe(3); // jours 1, 3, 4
  });

  it("fenêtre vide → set vide", () => {
    expect(joursSansEvenements([], t(3), t(1), t(5)).size).toBe(0);
  });

  it("filtrerSeedSurJours ne garde que les seeds tombant un jour demandé", () => {
    const seed = [
      ev({ time: t(1), side: "long", price: 1, usd: 10, venue: "coinalyze", approx: true }),
      ev({ time: t(2), side: "long", price: 1, usd: 20, venue: "coinalyze", approx: true }),
      ev({ time: t(3), side: "long", price: 1, usd: 30, venue: "coinalyze", approx: true }),
    ];
    const gardes = filtrerSeedSurJours(seed, new Set(["2024-01-02", "2024-01-03"]));
    expect(gardes.map((e) => e.usd)).toEqual([20, 30]);
    expect(filtrerSeedSurJours(seed, new Set())).toEqual([]);
  });

  it("joursApproxDansEvenements compte les jours UTC distincts couverts par l'approx", () => {
    const events = [
      ev({ time: t(1), side: "long", price: 1, usd: 1, approx: true }),
      ev({ time: t(1, 20), side: "short", price: 1, usd: 1, approx: true }), // même jour
      ev({ time: t(3), side: "long", price: 1, usd: 1, approx: true }),
      ev({ time: t(3), side: "long", price: 1, usd: 1 }), // réel : ignoré du compteur approx
    ];
    expect(joursApproxDansEvenements(events)).toBe(2);
    expect(joursApproxDansEvenements([])).toBe(0);
  });
});

// ───────── Série sans marché perp : flux traité comme inactif (spec §2) ─────────

describe("flux de liquidations hors marché perp (séries, Twelve Data, composites)", () => {
  // Reteneurs UI relâchés dans afterEach, même après une assertion en échec : un reteneur oublié
  // garderait le flux retenu et ferait échouer en cascade les tests suivants.
  const relachements: Array<() => void> = [];
  const retenir = (): void => { relachements.push(retenirFluxLiq()); };
  beforeEach(() => {
    subSpy.mockClear();
    unsubSpy.mockClear();
    liqGetSpy.mockClear();
    coinalyzeSpy.mockClear();
    liqGetSpy.mockResolvedValue(null); // daemon absent, comme sur Vercel : l'amorce irait chez Coinalyze
    coinalyzeSpy.mockResolvedValue([]);
    marketStore.setState({ candles: [] });
  });
  afterEach(() => {
    for (const relacher of relachements.splice(0)) relacher();
    liqMarksStore.getState().setActif(false);
    marketStore.setState({ exchange: "binance", symbol: "BTCUSDT", candles: [] });
  });

  it.each([
    ["synthetic", "STABLE.D"],
    ["synthetic", "TOTAL3"],
    ["synthetic", "binance:BTCUSDT|/|binance:ETHUSDT"],
    ["twelvedata", "SPY"],
    ["twelvedata", "EUR/USD"],
  ] as const)("%s:%s retenu par la fenêtre et la heatmap : aucun WS, aucune amorce, rien d'« en attente »", async (exchange, symbol) => {
    marketStore.setState({ exchange, symbol });
    retenir();
    liqMarksStore.getState().setActif(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(subSpy).not.toHaveBeenCalled();
    expect(liqGetSpy).not.toHaveBeenCalled();
    expect(coinalyzeSpy).not.toHaveBeenCalled();
    // Une alerte cascade ne doit pas recevoir un faux 0 sur un buffer qui ne se remplira jamais.
    expect(fluxLiqRetenu()).toBe(false);
    expect(liqEventsStore.getState().enAttente).toBe(false);
  });

  it("retour sur un perp : la bascule persistée redevient effective (WS + amorce), puis « en attente »", async () => {
    marketStore.setState({ exchange: "synthetic", symbol: "STABLE.D" });
    liqMarksStore.getState().setActif(true);
    expect(subSpy).not.toHaveBeenCalled();
    marketStore.setState({ exchange: "binance", symbol: "BTCUSDT" });
    expect(subSpy).toHaveBeenCalledWith("BTCUSDT", expect.any(Function));
    expect(fluxLiqRetenu()).toBe(true);
    expect(liqEventsStore.getState().enAttente).toBe(true);
    await vi.waitFor(() => expect(coinalyzeSpy).toHaveBeenCalled());
    // Et l'inverse : quitter le perp pour la série désabonne et vide le buffer.
    marketStore.setState({ exchange: "synthetic", symbol: "STABLE.D" });
    expect(unsubSpy).toHaveBeenCalledTimes(1);
    expect(liqEventsStore.getState()).toMatchObject({ events: [], enAttente: false });
  });

  it("changement de SOURCE seul (symbole conservé) : désabonne vers Twelve Data, réabonne au retour", () => {
    marketStore.setState({ exchange: "binance", symbol: "BTCUSDT" });
    retenir();
    expect(subSpy).toHaveBeenCalledTimes(1);
    marketStore.setState({ exchange: "twelvedata" });
    expect(unsubSpy).toHaveBeenCalledTimes(1);
    expect(fluxLiqRetenu()).toBe(false);
    marketStore.setState({ exchange: "binance" });
    expect(subSpy).toHaveBeenCalledTimes(2);
  });
});

describe("lecture progressive de la carte", () => {
  const heure = 3_600_000;
  const debut = Date.UTC(2026, 11, 18, 12);
  const recent = { t: debut - 2000, side: "short" as const, venue: "bybit" as const, price: 30, qty: 4, usd: 120 };
  const ancien = { ...recent, t: debut - 2 * heure };
  const bougie = { time: debut - 60_000, open: 25, close: 30, high: 35, low: 20, volume: 1 };
  const ouvrir = (symbol: string) => {
    marketStore.setState({ symbol, exchange: "binance", candles: [] });
    liqMarksStore.getState().setActif(true);
  };

  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(debut);
    liqGetSpy.mockReset().mockResolvedValue(null);
    coinalyzeSpy.mockReset().mockResolvedValue([]);
    subSpy.mockClear();
    santeSpy.mockReturnValue(null);
  });

  afterEach(() => {
    liqMarksStore.getState().setActif(false);
    liqMarksStore.getState().setDensite("pics");
    marketStore.setState({ exchange: "binance", symbol: "BTCUSDT", candles: [] });
    vi.useRealTimers();
    supporteSpy.mockReturnValue(false);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("publie l’heure récente sans attendre la semaine et ne double ni le flux direct ni l’archive", async () => {
    let finir!: (lignes: unknown[]) => void;
    liqGetSpy.mockResolvedValueOnce([recent]).mockReturnValueOnce(new Promise(resolve => { finir = resolve; }));
    ouvrir("SOLUSDT");
    await vi.waitFor(() => expect(liqEventsStore.getState().events).toHaveLength(1));
    expect(liqEventsStore.getState().chargement).toBe(true);
    expect(liqGetSpy.mock.calls[0]?.[1].depuis).toBe(debut - heure);
    expect(liqGetSpy.mock.calls[1]?.[1]).toMatchObject({ depuis: debut - 7 * 24 * heure, jusqua: debut - heure - 1 });
    const live = subSpy.mock.calls[0]![1];
    live({ ...recent, time: recent.t, notionalUsd: recent.usd });
    live({ ...recent, time: recent.t + 500, notionalUsd: recent.usd });
    finir([ancien, recent]);
    await vi.waitFor(() => expect(liqEventsStore.getState().chargement).toBe(false));
    expect(liqEventsStore.getState().events.map(e => e.time)).toEqual([ancien.t, recent.t, recent.t + 500]);
    expect(liqMarksStore.getState().densite).toBe("pics");
    const rev = liqEventsStore.getState().rev;
    liqMarksStore.getState().setDensite("detail");
    expect(liqEventsStore.getState().rev).toBe(rev);
    expect(subSpy).toHaveBeenCalledTimes(1);
    expect(liqGetSpy).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])("échec de l’archive signalé même si l’heure récente est vide (vide = %s)", async vide => {
    liqGetSpy.mockResolvedValueOnce(vide ? [] : [recent]).mockResolvedValueOnce(null);
    ouvrir("ATOMUSDT");
    await vi.waitFor(() => expect(liqEventsStore.getState().chargement).toBe(false));
    expect(liqEventsStore.getState().historiqueIncomplet).toBe(true);
    expect(liqEventsStore.getState().events).toHaveLength(vide ? 0 : 1);
    subSpy.mock.calls[0]![1]({ ...recent, time: debut, notionalUsd: recent.usd });
    expect(liqEventsStore.getState().historiqueIncomplet).toBe(true);

    // La prochaine paire n’a pas de daemon. Une absence initiale est un cas normal.
    marketStore.setState({ symbol: "ARBUSDT" });
    expect(liqEventsStore.getState().historiqueIncomplet).toBe(false);
    await vi.waitFor(() => expect(liqEventsStore.getState().chargement).toBe(false));
    expect(liqEventsStore.getState().historiqueIncomplet).toBe(false);
  });

  it("assainit les doublons d’un ancien profil local avant la première publication et garde l’ordre chronologique", async () => {
    const ligne = [recent.t, 1, recent.price, recent.qty, recent.usd, recent.venue];
    const profil = JSON.stringify({ v: 3, e: [ligne, ligne, [ancien.t, ...ligne.slice(1)]] });
    vi.stubGlobal("localStorage", { getItem: () => profil, setItem: vi.fn() });
    liqGetSpy.mockResolvedValueOnce([recent]).mockResolvedValueOnce([ancien]);
    ouvrir("AAVEUSDT");
    expect(liqEventsStore.getState().events.map(e => e.time)).toEqual([ancien.t, recent.t]);
    await vi.waitFor(() => expect(liqEventsStore.getState().chargement).toBe(false));
    expect(liqEventsStore.getState().events.map(e => e.time)).toEqual([ancien.t, recent.t]);
  });

  it("retour immédiat sur une paire, archive disponible en mémoire et seule la période récente est relue", async () => {
    liqGetSpy.mockResolvedValueOnce([recent]).mockResolvedValueOnce([ancien]);
    ouvrir("ETHUSDT");
    await vi.waitFor(() => expect(liqEventsStore.getState().events).toHaveLength(2));
    marketStore.setState({ symbol: "DOGEUSDT" });
    expect(liqEventsStore.getState().events).toEqual([]);
    liqGetSpy.mockResolvedValueOnce([recent]);
    marketStore.setState({ symbol: "ETHUSDT" });
    expect(liqEventsStore.getState().events.map(e => e.time)).toEqual([ancien.t, recent.t]);
    await vi.waitFor(() => expect(liqEventsStore.getState().chargement).toBe(false));
    expect(liqGetSpy.mock.calls.filter(([s]) => s === "ETHUSDT")).toHaveLength(3);
    expect(liqEventsStore.getState().events).toHaveLength(2);
  });

  it("une paire vide ne redemande aucune archive avant expiration du cache", async () => {
    liqGetSpy.mockResolvedValue([]);
    ouvrir("XLMUSDT");
    await vi.waitFor(() => expect(liqEventsStore.getState().chargement).toBe(false));
    expect(liqGetSpy).toHaveBeenCalledTimes(2);
    liqMarksStore.getState().setActif(false);
    ouvrir("XLMUSDT");
    await vi.waitFor(() => expect(liqEventsStore.getState().chargement).toBe(false));
    expect(liqGetSpy).toHaveBeenCalledTimes(3);
    liqMarksStore.getState().setActif(false);
    vi.mocked(Date.now).mockReturnValue(debut + 61_000);
    ouvrir("XLMUSDT");
    await vi.waitFor(() => expect(liqEventsStore.getState().chargement).toBe(false));
    expect(liqGetSpy).toHaveBeenCalledTimes(5);
  });

  it("la relecture périodique d’un relevé Hyperliquid déjà affiché ne réveille pas le dessin", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "clearTimeout", "clearInterval"] });
    supporteSpy.mockReturnValue(true);
    const hl = { ...recent, venue: "hyperliquid" };
    liqGetSpy.mockResolvedValueOnce([hl]).mockResolvedValueOnce([]).mockResolvedValueOnce([hl]);
    ouvrir("TRXUSDT");
    await vi.advanceTimersByTimeAsync(1);
    expect(liqEventsStore.getState().events).toHaveLength(1);
    const rev = liqEventsStore.getState().rev;
    await vi.advanceTimersByTimeAsync(PERIODE_POLL_HL_MS);
    expect(liqGetSpy.mock.calls[2]?.[1].venue).toBe("hyperliquid");
    expect(liqEventsStore.getState().rev).toBe(rev);
  });

  it("annule l’ancien A et rejette ses réponses et rappels après un aller-retour A-B-A", async () => {
    let finir!: (lignes: unknown[]) => void;
    liqGetSpy.mockReturnValueOnce(new Promise(resolve => { finir = resolve; }));
    ouvrir("AVAXUSDT");
    const signal = liqGetSpy.mock.calls[0]?.[1].signal;
    marketStore.setState({ symbol: "LINKUSDT" });
    marketStore.setState({ symbol: "AVAXUSDT" });
    expect(signal?.aborted).toBe(true);
    subSpy.mock.calls[0]![1]({ ...recent, time: recent.t, notionalUsd: recent.usd });
    finir([ancien]);
    await vi.waitFor(() => expect(liqEventsStore.getState().chargement).toBe(false));
    expect(liqEventsStore.getState().events).toEqual([]);
  });

  it("garde les derniers points si une page est tronquée dans le sens des temps croissants", async () => {
    const page = Array.from({ length: MAX_EVENTS }, (_, i) => ({ ...recent, t: debut - 2 * heure + i }));
    liqGetSpy.mockResolvedValueOnce([recent]).mockResolvedValueOnce(page)
      .mockResolvedValueOnce([page.at(-1), { ...recent, t: debut - heure - 2 }]);
    ouvrir("SUIUSDT");
    await vi.waitFor(() => expect(liqEventsStore.getState().events).toHaveLength(MAX_EVENTS));
    await vi.waitFor(() => expect(liqEventsStore.getState().chargement).toBe(false));
    expect(liqEventsStore.getState().events.slice(-2).map(ev => ev.time)).toEqual([debut - heure - 2, recent.t]);
    expect(liqGetSpy).toHaveBeenCalledTimes(3);
  });

  it("replace le repli arrivé avant les bougies sans nouvel appel et s’efface devant les relevés réels", async () => {
    coinalyzeSpy.mockResolvedValueOnce([{ time: recent.t, longUsd: 13, shortUsd: 22 }]);
    ouvrir("ADAUSDT");
    await vi.waitFor(() => expect(coinalyzeSpy).toHaveBeenCalled());
    expect(liqEventsStore.getState().events).toEqual([]);
    marketStore.setState({ candles: [bougie] });
    expect(liqEventsStore.getState().events.map(e => e.price)).toEqual([20, 35]);
    marketStore.setState({ candles: [] });
    marketStore.setState({ candles: [{ ...bougie, high: 38 }] });
    expect(liqEventsStore.getState().events.map(e => e.price)).toEqual([20, 38]);
    expect(coinalyzeSpy).toHaveBeenCalledTimes(1);
    subSpy.mock.calls[0]![1]({ ...recent, time: recent.t, notionalUsd: recent.usd });
    expect(liqEventsStore.getState().events.map(e => e.price)).toEqual([30]);
  });
});
