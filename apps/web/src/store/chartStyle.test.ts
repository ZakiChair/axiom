import { afterEach, describe, expect, it, vi } from "vitest";

async function recharger() {
  vi.resetModules();
  return (await import("./chartStyle")).chartStyleStore;
}

afterEach(() => vi.unstubAllGlobals());

describe("Préférence de tracé du prix", () => {
  it.each([null, "valeur inconnue"])("affiche les bougies par défaut (%s)", async (valeur) => {
    vi.stubGlobal("localStorage", { getItem: () => valeur });
    expect((await recharger()).getState().mode).toBe("candles");
  });

  it("restaure la courbe au rechargement et mémorise le retour aux bougies", async () => {
    const stockage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      setItem: (cle: string, valeur: string) => stockage.set(cle, valeur),
      getItem: (cle: string) => stockage.get(cle) ?? null,
    });
    (await recharger()).getState().toggle();
    const store = await recharger();
    expect(store.getState().mode).toBe("line");
    store.getState().toggle();
    expect((await recharger()).getState().mode).toBe("candles");
  });

  it("ne mémorise une courbe ouverte par lien que si l'utilisateur la choisit", async () => {
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem });
    const store = await recharger();
    store.setState({ mode: "line" });
    expect(setItem).not.toHaveBeenCalled();
    store.getState().setMode("line");
    expect(setItem).toHaveBeenCalledWith("axiom:chartStyle:v1", "line");
  });

  it("actualise chaque vue montée une seule fois par changement même sans stockage", async () => {
    const refuser = () => { throw new Error("Stockage inaccessible"); };
    vi.stubGlobal("localStorage", { getItem: refuser, setItem: refuser });
    const store = await recharger();
    expect(store.getState().mode).toBe("candles");
    const principal = vi.fn();
    const secondaire = vi.fn();
    store.subscribe(principal);
    const demonter = store.subscribe(secondaire);
    store.getState().setMode("line");
    store.getState().setMode("line");
    expect(store.getState().mode).toBe("line");
    demonter();
    store.getState().toggle();
    expect(principal).toHaveBeenCalledTimes(2);
    expect(secondaire).toHaveBeenCalledTimes(1);
  });
});
