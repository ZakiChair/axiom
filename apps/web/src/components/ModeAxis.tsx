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
  const repli = params.repliConfirme === true;
  return <div className="axis-mode">
    <div className="axis-choix" role="group" aria-label="Mode de signal AXIS">
      <button type="button" aria-pressed={!repli} onClick={() => modifier({ ...params, repliConfirme: false })}>
        Classique
      </button>
      <button type="button" aria-pressed={repli} onClick={() => modifier({ ...params, repliConfirme: true })}>
        Sur repli
      </button>
    </div>
    <p><b>▲ Achat</b>{repli ? "Clôture en baisse avec les critères d’achat toujours réunis." : "Score acheteur et filtres de tendance réunis."}</p>
    <p><b>▼ Vente</b>{repli ? "Deux clôtures vendeuses de suite, ou six votes vendeurs dès la première." : "Seuil de vente atteint à la clôture."}</p>
    {Number(params.stopAtr) > 0 && <small>Le stop suiveur reste immédiat à la clôture.</small>}
    {repli && <small>Mode expérimental · à comparer dans Backtest. Les alertes existantes gardent leurs réglages.</small>}
    {!instance.masque && <button className="axis-dernier" type="button" onClick={() => voirSignalAxis(instance.instanceId, fermer)}>
      <TerminalIcon name="center" size={15} /> Voir le dernier signal
    </button>}
  </div>;
}
