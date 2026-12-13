import { describe, expect, it } from "vitest";
import { windowPanelCommands } from "../commands/windowPanels";
import { ENTREE_FUT, liquidationsUiStore } from "./futuresHlUi";
import { windowManagerStore } from "./windowManager";

describe("navigation Futures Hyperliquid", () => {
  it("FUT ouvre et restaure LIQ sur Futures, une fermeture rétablit Live", () => {
    const commande = windowPanelCommands.find((c) => c.mnemonique === ENTREE_FUT.mnemonique);
    expect(commande?.action).toBe(ENTREE_FUT.ouvrir);
    commande?.action();
    const affichage = () => windowManagerStore.getState().windows.liquidations;
    expect(affichage()).toMatchObject({ open: true, minimized: false });
    expect(liquidationsUiStore.getState().onglet).toBe("futures");
    liquidationsUiStore.setState({ onglet: "historique" });
    windowManagerStore.getState().minimizeWindow("liquidations");
    ENTREE_FUT.ouvrir();
    expect(affichage()).toMatchObject({ open: true, minimized: false });
    expect(liquidationsUiStore.getState().onglet).toBe("futures");
    windowManagerStore.getState().closeWindow("liquidations");
    expect(liquidationsUiStore.getState().onglet).toBe("live");
  });
});
