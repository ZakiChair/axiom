/**
 * Tests de alertsStore — logique de conteneur (création, bascule, suppression,
 * FUSION par id des mises à jour du moteur, journal borné). S'exécute en env node :
 * `localStorage` est absent → la persistance interne est un no-op silencieux (couvert
 * par les try/catch du store), ce qui n'affecte pas la logique testée ici.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AlertDef, Declenchement } from "@axiom/alerts";
import {
  alertePrixAuNiveau,
  alertsStore,
  arrondirNiveauAlerte,
  lireInitial,
  type NouvelleAlerte,
} from "./alerts";

const NOUVELLE: NouvelleAlerte = {
  symbol: "btcusdt",
  source: "binance",
  condition: { type: "prix-croise", niveau: 100, sens: "hausse" },
};

beforeEach(() => {
  alertsStore.setState({ defs: [], journal: [] });
});

describe("alertePrixAuNiveau (pur)", () => {
  it("construit une condition prix-croise normalisée", () => {
    const a = alertePrixAuNiveau("btcusdt", "binance", 42_150.5, "hausse");
    expect(a.symbol).toBe("BTCUSDT");
    expect(a.source).toBe("binance");
    expect(a.condition).toEqual({ type: "prix-croise", niveau: 42_150.5, sens: "hausse" });
    expect(a.message).toBeUndefined();
  });

  it("accepte sens baisse / les-deux et message optionnel", () => {
    const b = alertePrixAuNiveau("ethusdt", "coinbase", 3_200, "baisse", "SR");
    expect(b.condition).toEqual({ type: "prix-croise", niveau: 3_200, sens: "baisse" });
    expect(b.message).toBe("SR");
    const c = alertePrixAuNiveau("SOLUSDT", "binance", 100, "les-deux");
    expect(c.condition.type).toBe("prix-croise");
    if (c.condition.type === "prix-croise") expect(c.condition.sens).toBe("les-deux");
  });

  it("est consommable par alertsStore.ajouter", () => {
    alertsStore.getState().ajouter(alertePrixAuNiveau("btc", "binance", 99, "les-deux"));
    const d = alertsStore.getState().defs[0];
    expect(d?.symbol).toBe("BTC");
    expect(d?.condition).toEqual({ type: "prix-croise", niveau: 99, sens: "les-deux" });
    expect(d?.actif).toBe(true);
  });
});

describe("arrondirNiveauAlerte (pur)", () => {
  it("arrondit selon la magnitude (~5 sig, 2–8 décimales)", () => {
    expect(arrondirNiveauAlerte(42150.123456)).toBe(42150.12); // 2 déc. (~42k)
    expect(arrondirNiveauAlerte(1.234567)).toBe(1.2346); // 4 déc. (~1)
    // 0.00123456 → log10≈-2.91 → floor -3 → 7 décimales
    expect(arrondirNiveauAlerte(0.00123456)).toBe(0.0012346);
  });

  it("gère zéro et non-finis", () => {
    expect(arrondirNiveauAlerte(0)).toBe(0);
    expect(Number.isNaN(arrondirNiveauAlerte(Number.NaN))).toBe(true);
  });
});

describe("ajouter", () => {
  it("préserve les identifiants des sources du ratio dans la définition créée", () => {
    const symbol = "binance:BTCUSDT|/|binance:ETHUSDT";
    const prix = alertePrixAuNiveau(symbol, "synthetic", 32, "hausse");
    expect(prix.symbol).toBe(symbol);
    expect(alertsStore.getState().ajouter(prix)).toBe(true);
    expect(alertsStore.getState().defs[0]?.symbol).toBe(symbol);
  });

  it("crée une def active, non calibrée, avec symbole normalisé et id", () => {
    alertsStore.getState().ajouter(NOUVELLE);
    const d = alertsStore.getState().defs[0];
    expect(d?.symbol).toBe("BTCUSDT");
    expect(d?.actif).toBe(true);
    expect(d?.arme).toBeUndefined(); // calibrage à la première évaluation
    expect(d?.declenchements).toEqual([]);
    expect(typeof d?.id).toBe("string");
  });

  it("conserve une échéance fournie et refuse un champ présent invalide", () => {
    const expireTs = Date.now() + 60_000;
    expect(alertsStore.getState().ajouter({ ...NOUVELLE, expireTs })).toBe(true);
    expect(alertsStore.getState().defs[0]?.expireTs).toBe(expireTs);
    expect(alertsStore.getState().ajouter({ ...NOUVELLE, expireTs: undefined })).toBe(false);
    expect(alertsStore.getState().ajouter({ ...NOUVELLE, expireTs: Number.NaN })).toBe(false);
    expect(alertsStore.getState().defs).toHaveLength(1);
    const id = alertsStore.getState().defs[0]!.id;
    alertsStore.getState().basculerActif(id);
    alertsStore.getState().basculerActif(id);
    expect(alertsStore.getState().defs[0]?.expireTs).toBe(expireTs);
  });

  it("la prolongation est explicite et ne réactive pas une alerte en pause", () => {
    alertsStore.getState().ajouter(NOUVELLE);
    const id = alertsStore.getState().defs[0]!.id;
    alertsStore.getState().basculerActif(id);
    expect(alertsStore.getState().prolonger(id, Date.now() + 60_000)).toBe(true);
    expect(alertsStore.getState().defs[0]).toMatchObject({ actif: false, expireTs: expect.any(Number) });
    expect(alertsStore.getState().prolonger(id, Date.now() - 1)).toBe(false);
  });
});

describe("basculerActif / supprimer", () => {
  it("bascule l'état actif d'une def par id", () => {
    alertsStore.getState().ajouter(NOUVELLE);
    const id = alertsStore.getState().defs[0]?.id ?? "";
    alertsStore.getState().basculerActif(id);
    expect(alertsStore.getState().defs[0]?.actif).toBe(false);
    alertsStore.getState().basculerActif(id);
    expect(alertsStore.getState().defs[0]?.actif).toBe(true);
  });

  it("supprime une def par id", () => {
    alertsStore.getState().ajouter(NOUVELLE);
    const id = alertsStore.getState().defs[0]?.id ?? "";
    alertsStore.getState().supprimer(id);
    expect(alertsStore.getState().defs).toHaveLength(0);
  });
});

describe("appliquerMisesAJour (fusion par id)", () => {
  it("remplace les defs de même id et n'en ressuscite aucune supprimée", () => {
    const a: AlertDef = {
      id: "x",
      symbol: "BTCUSDT",
      source: "binance",
      condition: { type: "prix-croise", niveau: 100, sens: "hausse" },
      actif: true,
      declenchements: [],
    };
    alertsStore.setState({ defs: [a], journal: [] });

    // Le moteur renvoie une version armée + une def d'id inconnu (déjà supprimée).
    const majPresente: AlertDef = { ...a, arme: false, declenchements: [1000] };
    const majFantome: AlertDef = { ...a, id: "supprimee" };
    alertsStore.getState().appliquerMisesAJour([majPresente, majFantome]);

    const defs = alertsStore.getState().defs;
    expect(defs).toHaveLength(1); // le fantôme n'est PAS ajouté
    expect(defs[0]?.arme).toBe(false);
    expect(defs[0]?.declenchements).toEqual([1000]);
  });
});

describe("journal", () => {
  it("empile en tête et borne à 100 entrées", () => {
    for (let i = 0; i < 105; i++) {
      const d: Declenchement = { alertId: "x", ts: i, valeur: i, message: `m${i}` };
      alertsStore.getState().ajouterJournal(d);
    }
    const j = alertsStore.getState().journal;
    expect(j).toHaveLength(100);
    expect(j[0]?.ts).toBe(104); // plus récent en tête
    alertsStore.getState().viderJournal();
    expect(alertsStore.getState().journal).toHaveLength(0);
  });
});

describe("lireInitial — hydratation par élément (un item corrompu est écarté, pas le boot cassé)", () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    const mock: Storage = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
      clear: () => data.clear(),
      key: () => null,
      get length() {
        return data.size;
      },
    };
    (globalThis as { localStorage?: Storage }).localStorage = mock;
  });

  afterEach(() => {
    delete (globalThis as { localStorage?: Storage }).localStorage;
  });

  it("écarte les defs null / sans condition et conserve les valides", () => {
    // {"id":"x","actif":true} sans condition : resyncTicker ferait `d.condition.type`
    // → TypeError dans le useEffect de App → ErrorBoundary racine à CHAQUE boot.
    localStorage.setItem(
      "axiom:alerts:v1",
      JSON.stringify({
        defs: [
          null,
          { id: "x", actif: true },
          {
            id: "ok",
            symbol: "BTCUSDT",
            source: "binance",
            condition: { type: "prix-croise", niveau: 100, sens: "hausse" },
            actif: true,
            declenchements: [],
          },
        ],
        journal: [null, 42, { alertId: "ok", ts: 1, valeur: 2, message: "m" }],
      })
    );

    const etat = lireInitial();

    expect(etat.defs.map((d) => d.id)).toEqual(["ok"]);
    expect(etat.journal).toHaveLength(1);
  });

  it("écarte les échéances invalides au lieu de les restaurer comme permanentes", () => {
    const base = { id: "a", symbol: "BTCUSDT", source: "binance", condition: { type: "prix-croise", niveau: 100, sens: "hausse" }, actif: true, declenchements: [] };
    localStorage.setItem("axiom:alerts:v1", JSON.stringify({ defs: [
      { ...base, id: "legacy" },
      { ...base, id: "valide", expireTs: 1234 },
      { ...base, id: "nul", expireTs: null },
      { ...base, id: "texte", expireTs: "1234" },
      { ...base, id: "zero", expireTs: 0 },
    ], journal: [] }));
    expect(lireInitial().defs.map((d) => d.id)).toEqual(["legacy", "valide"]);
  });

  it("valide strictement métrique, comparateur et seuil d'une alerte flux importée", () => {
    localStorage.setItem(
      "axiom:alerts:v1",
      JSON.stringify({
        defs: [
          { id: "ok", symbol: "BTCUSDT", source: "binance", condition: { type: "flux-capitaux-seuil", metrique: "exchange-netflow", comparateur: "<", valeur: -1000 }, actif: true, declenchements: [] },
          { id: "m", symbol: "BTCUSDT", source: "binance", condition: { type: "flux-capitaux-seuil", metrique: "inconnue", comparateur: "<", valeur: 1 }, actif: true, declenchements: [] },
          { id: "c", symbol: "BTCUSDT", source: "binance", condition: { type: "flux-capitaux-seuil", metrique: "exchange-netflow", comparateur: "=", valeur: 1 }, actif: true, declenchements: [] },
          { id: "n", symbol: "BTCUSDT", source: "binance", condition: { type: "flux-capitaux-seuil", metrique: "exchange-netflow", comparateur: ">", valeur: "NaN" }, actif: true, declenchements: [] },
        ],
        journal: [],
      }),
    );
    expect(lireInitial().defs.map((d) => d.id)).toEqual(["ok"]);
  });

  it("valide strictement métrique, comparateur et seuil d'une alerte on-chain importée", () => {
    localStorage.setItem(
      "axiom:alerts:v1",
      JSON.stringify({
        defs: [
          { id: "ok", symbol: "BTCUSDT", source: "binance", condition: { type: "onchain-seuil", metrique: "mvrv-z", comparateur: ">=", valeur: 7 }, actif: true, declenchements: [] },
          { id: "m", symbol: "BTCUSDT", source: "binance", condition: { type: "onchain-seuil", metrique: "exchange-netflow", comparateur: ">=", valeur: 7 }, actif: true, declenchements: [] },
          { id: "c", symbol: "BTCUSDT", source: "binance", condition: { type: "onchain-seuil", metrique: "sopr", comparateur: "==", valeur: 1 }, actif: true, declenchements: [] },
          { id: "n", symbol: "BTCUSDT", source: "binance", condition: { type: "onchain-seuil", metrique: "hashprice", comparateur: "<", valeur: "35" }, actif: true, declenchements: [] },
        ],
        journal: [],
      }),
    );
    expect(lireInitial().defs.map((d) => d.id)).toEqual(["ok"]);
  });

  it("écarte les instantanés de journal dont date, unité ou source feraient casser le rendu", () => {
    localStorage.setItem("axiom:alerts:v1", JSON.stringify({
      defs: [],
      journal: [
        { alertId: "ok", ts: 1, valeur: 2, message: "m", instantane: { unite: "%", observeLe: 1, source: "DefiLlama" } },
        { alertId: "date", ts: 1, valeur: 2, message: "m", instantane: { unite: "%", observeLe: 1e100, source: "DefiLlama" } },
        { alertId: "unite", ts: 1, valeur: 2, message: "m", instantane: { unite: "", observeLe: 1, source: "DefiLlama" } },
        { alertId: "source", ts: 1, valeur: 2, message: "m", instantane: { unite: "%", observeLe: 1, source: "" } },
      ],
    }));
    expect(lireInitial().journal.map((d) => d.alertId)).toEqual(["ok"]);
  });

  it("conserve le signal mais retire une preuve importée composite malformée ou future", () => {
    const base = { alertId: "a", ts: 2_000, valeur: 101, message: "signal" };
    const origine = { ...base, symbol: "BTCUSDT", source: "binance", timeframe: "1h",
      condition: { type: "prix-croise", niveau: 100, sens: "hausse" } };
    localStorage.setItem("axiom:alerts:v1", JSON.stringify({ defs: [], journal: [
      { ...base, preuve: { origine: { ...origine, condition: { type: "composite", conditions: null } }, contexte: {} } },
      { ...base, alertId: "b", preuve: { origine: { ...origine, alertId: "b" }, contexte: { derniereBougie: { time: 3_000, open: 1, high: 1, low: 1, close: 1, volume: 1 } } } },
      { ...base, alertId: "c", preuve: { origine: { ...origine, alertId: "c" }, contexte: {},
        analyse: { schemaVersion: 1, captureLe: 2_001, lectures: [] } } },
    ] }));
    const journal = lireInitial().journal;
    expect(journal.map((d) => d.alertId)).toEqual(["a", "b", "c"]);
    expect(journal.every((d) => d.preuve === undefined)).toBe(true);
  });
});

describe("timeframe de la définition (conditions de bougie)", () => {
  it("propage le timeframe fourni à la création", () => {
    alertsStore.getState().ajouter({
      symbol: "btcusdt",
      source: "binance",
      condition: { type: "variation-pct", seuilPct: 5, fenetreMs: 60_000 },
      timeframe: "15m",
    });
    expect(alertsStore.getState().defs[0]?.timeframe).toBe("15m");
  });

  it("laisse le timeframe absent quand il n'est pas fourni (defs héritées)", () => {
    alertsStore.getState().ajouter(NOUVELLE);
    expect(alertsStore.getState().defs[0]?.timeframe).toBeUndefined();
  });

  it("conserve le timeframe à l'hydratation (garde de forme non bloquante)", () => {
    const data = new Map<string, string>();
    (globalThis as { localStorage?: Storage }).localStorage = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
      clear: () => data.clear(),
      key: () => null,
      get length() {
        return data.size;
      },
    };
    localStorage.setItem(
      "axiom:alerts:v1",
      JSON.stringify({
        defs: [
          {
            id: "tf",
            symbol: "BTCUSDT",
            source: "binance",
            condition: { type: "variation-pct", seuilPct: 5, fenetreMs: 60_000 },
            timeframe: "4h",
            actif: true,
            declenchements: [],
          },
        ],
        journal: [],
      })
    );
    expect(lireInitial().defs[0]?.timeframe).toBe("4h");
    delete (globalThis as { localStorage?: Storage }).localStorage;
  });
});
