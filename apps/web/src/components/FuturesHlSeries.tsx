import type { ActiviteHl } from "../data/futuresHl";
import { barresDirect, colonnesTemps, type BarreArchiveHl, type ColonneHl, type PlageHl } from "../data/hlArchive";
import { NoteSource, Vide } from "./ui";
import { avertissementsHl } from "./FuturesHl.util";
import { Bilan } from "./FuturesHlDetails";
import { dateUtc, FuturesHlCourbe } from "./FuturesHlCourbe";

export function Liquidations({ plage, barres, local, detail }: {
  plage: PlageHl; barres: BarreArchiveHl[]; local?: boolean; detail?: (c: ColonneHl) => void;
}) {
  if (!barres.length) return <Vide>Aucune liquidation archivée dans cette sélection. La couverture peut être incomplète.</Vide>;
  const chiffres = barres.reduce((a, b) => ({
    longUsd: a.longUsd + b.longUsd, shortUsd: a.shortUsd + b.shortUsd,
    nbLong: a.nbLong + b.nbLong, nbShort: a.nbShort + b.nbShort,
  }), { longUsd: 0, shortUsd: 0, nbLong: 0, nbShort: 0 });
  return (
    <>
      <Bilan chiffres={chiffres} />
      <FuturesHlCourbe colonnes={colonnesTemps(plage, barres)} detail={detail} />
      <NoteSource>
        Une liquidation peut générer plusieurs exécutions. Les compteurs recensent les exécutions.
        {local && " Le flux local ne couvre qu’une partie des comptes et des liquidations."}
        {" "}Un intervalle vide peut correspondre à une interruption de collecte.
      </NoteSource>
    </>
  );
}

export function Direct({ releve, coin }: { releve: ActiviteHl; coin: string }) {
  const plage = { depuis: releve.debut, jusqua: releve.fin, pas: 60_000 };
  const avertissements = avertissementsHl(releve);
  return (
    <div className="fut-direct">
      <b>Direct {coin} · {releve.nbHistoriquesLus}/{releve.adresses.length} comptes lus · 1 h</b>
      <p>Échantillon séparé de l’archive au {dateUtc(releve.fin)} UTC.</p>
      {avertissements.length > 0 && <p className="text-warn">{avertissements.join(" ")}</p>}
      {releve.liquidations.length > 0
        ? <FuturesHlCourbe colonnes={colonnesTemps(plage, barresDirect(releve.liquidations, plage.pas))} />
        : <Vide>Aucune liquidation confirmée dans le relevé direct.</Vide>}
    </div>
  );
}
