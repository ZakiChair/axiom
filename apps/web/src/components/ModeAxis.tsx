import { modeSignalAxis } from "@axiom/indicators";
import type { ActiveIndicator } from "../store/indicators";
import { voirSignalAxis } from "../lib/vueCourbe";
import { TerminalIcon } from "./TerminalIcon";

interface Props {
  instance: ActiveIndicator;
  modifier: (params: ActiveIndicator["params"]) => void;
  fermer: () => void;
}

export function ModeAxis({ instance, modifier, fermer }: Props) {
  const { params } = instance;
  const mode = modeSignalAxis(params);
  const choisir = (choix: typeof mode) =>
    modifier({ ...params, repliConfirme: choix === "repli", troisClotures: choix === "persistance" });
  const achat = mode === "persistance" ? "Score et filtres d’achat réunis trois clôtures de suite."
    : mode === "repli" ? "Clôture en baisse avec les critères d’achat toujours réunis."
    : "Score acheteur et filtres de tendance réunis.";
  return <div className="axis-mode">
    <div className="axis-choix" role="group" aria-label="Mode de signal AXIS">
      <button type="button" aria-pressed={mode === "classique"} onClick={() => choisir("classique")}>
        Classique
      </button>
      <button type="button" aria-pressed={mode === "repli"} onClick={() => choisir("repli")}>
        Sur repli
      </button>
      <button type="button" aria-pressed={mode === "persistance"} onClick={() => choisir("persistance")}>
        3 clôtures
      </button>
    </div>
    <p><b>▲ Achat</b>{achat}</p>
    <p><b>▼ Vente</b>{mode === "classique" ? "Seuil de vente atteint à la clôture." : "Deux clôtures vendeuses de suite, ou six votes vendeurs dès la première."}</p>
    {Number(params.stopAtr) > 0 && <small>Le stop suiveur reste immédiat à la clôture.</small>}
    {mode !== "classique" && <small>Mode expérimental · {mode === "persistance" ? "signaux plus tardifs" : "à comparer dans Backtest"}. Les alertes existantes gardent leurs réglages.</small>}
    {!instance.masque && <button className="axis-dernier" type="button" onClick={() => voirSignalAxis(instance.instanceId, fermer)}>
      <TerminalIcon name="center" size={15} /> Voir le dernier signal
    </button>}
  </div>;
}
