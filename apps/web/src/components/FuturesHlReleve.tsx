import { useEffect, useState, type ReactNode } from "react";
import type { ActiviteHl, LiquidationHl, MouvementHl, PositionHl } from "../data/futuresHl";
import { liquidationsGet, type LiqDaemon } from "../data/daemon";
import { IS_VERCEL } from "../lib/deployment";
import { formatDateHeure, formatHeure, formatUsd } from "../lib/format";
import {
  avertissementsHl, filtrerMouvements, liquidationsLocalesHl, prixUsd, symboleLocalHl, type FiltreAction, type FiltreSens,
} from "./FuturesHl.util";
import { Badge, Bouton, Chargement, NoteSource, Segmente, SegmenteCompact, Select, Vide } from "./ui";

type VueHl = "positions" | "executions" | "liquidations";
export interface FiltresHl { vue: VueHl; sens: FiltreSens; action: FiltreAction }
const VUES = [
  { id: "positions", label: "Positions" },
  { id: "executions", label: "Exécutions" },
  { id: "liquidations", label: "Liquidations" },
] as const;
const SENS = [
  { id: "tous", label: "Tous" }, { id: "long", label: "Longs" }, { id: "short", label: "Shorts" },
] as const;
const ACTIONS = { ouverture: "Ouverture", renfort: "Renfort", reduction: "Réduction", cloture: "Fermeture" };
const PAR_PAGE = 25;
const taille = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 9 });

export function adresseCourte(adresse: string) {
  return `${adresse.slice(0, 6)}…${adresse.slice(-4)}`;
}

type Filtrer = (adresse: string) => void;

function Ligne({ entree, filtrer }: { entree: PositionHl | MouvementHl | LiquidationHl; filtrer: Filtrer }) {
  const { sens, adresse, quantite, coin, notionnel } = entree;
  const position = "entree" in entree;
  return (
    <li>
      <div className="fut-identite">
        <strong className={sens === "long" ? "text-up" : "text-down"}>
          {sens === "long" ? "Long" : "Short"}{position && entree.levier !== null && ` ×${entree.levier}`}
        </strong>
        {!position && <span>{formatHeure(entree.temps)}</span>}
        <button type="button" title={adresse} aria-label={`Isoler le compte ${adresse}`}
          onClick={() => filtrer(adresse)}>{adresseCourte(adresse)}</button>
        <strong>{formatUsd(notionnel)}</strong>
      </div>
      <div className="fut-detail">
        {!position && ("action" in entree ? (
          <>
            <b>{ACTIONS[entree.action]}</b>
            {entree.liquidation && <Badge ton="warn">Liquidation</Badge>}
          </>
        ) : <b>{entree.contrepartie ? "Liquidation vue par la contrepartie" : "Liquidation confirmée"}</b>)}
        <span>{taille.format(quantite)} {coin}</span>
        {position ? (
          <>
            <span>Entrée <b>{prixUsd(entree.entree)}</b></span>
            <span>Seuil liq. <b>{prixUsd(entree.liquidation)}</b></span>
            <span>PnL latent <b className={entree.pnl === null ? "" : entree.pnl < 0 ? "text-down" : "text-up"}>
              {formatUsd(entree.pnl)}
            </b></span>
          </>
        ) : <span>à <b>{prixUsd(entree.prix)}</b></span>}
      </div>
    </li>
  );
}

/** Un seul lot de lignes dans le DOM, y compris pour les comptes les plus actifs. */
export function Liste<T>({ lignes, rendre }: { lignes: T[]; rendre: (ligne: T, i: number) => ReactNode }) {
  const [page, definir] = useState(0);
  const debut = page * PAR_PAGE;
  const navigation = lignes.length > PAR_PAGE && (
    <div className="fut-pages">
      <Bouton disabled={!page} onClick={() => definir(page - 1)}>Précédent</Bouton>
      <span>{debut + 1}–{Math.min(lignes.length, debut + PAR_PAGE)} sur {lignes.length}</span>
      <Bouton disabled={debut + PAR_PAGE >= lignes.length} onClick={() => definir(page + 1)}>Suivant</Bouton>
    </div>
  );
  return (
    <>
      {navigation}
      <ul className="fut-lignes">{lignes.slice(debut, debut + PAR_PAGE).map(rendre)}</ul>
    </>
  );
}

/** Les archives locales n’ont pas d’adresse. Les afficher à part évite de compter deux fois la même opération. */
function Archives({ symbole, debut, fin, sens }: { symbole: string; debut: number; fin: number; sens: FiltreSens }) {
  const [lignes, definir] = useState<LiqDaemon[] | null>();
  useEffect(() => {
    let actif = true;
    void liquidationsGet(symbole, { depuis: debut, jusqua: fin, venue: "hyperliquid", limite: 2000 }).then(lues => {
      if (actif) definir(lues && liquidationsLocalesHl(lues, debut, fin));
    });
    return () => { actif = false; };
  }, [symbole, debut, fin]);
  const visibles = lignes?.filter(l => sens === "tous" || l.side === sens);
  return (
    <>
      <NoteSource>Collecte locale partielle · 2 000 lignes maximum. Des liquidations peuvent aussi figurer ci-dessus.</NoteSource>
      {lignes === undefined && <Chargement libelle="Lecture du daemon…" />}
      {lignes === null && <Vide>Archives locales indisponibles. Démarrez axiomd pour consulter la collecte.</Vide>}
      {visibles && (visibles.length === 0 ? <Vide>Aucune liquidation correspondante en archive.</Vide> : (
        <Liste key={sens} lignes={visibles} rendre={(l, i) => (
          <li key={i} className="fut-identite">
            <span>{formatHeure(l.t)}</span>
            <strong className={l.side === "long" ? "text-up" : "text-down"}>{l.side === "long" ? "Long" : "Short"}</strong>
            <span>à {prixUsd(l.price)}</span><strong>{formatUsd(l.usd)}</strong>
          </li>
        )} />
      ))}
    </>
  );
}

function Repartition({ positions, sens, choisir }: {
  positions: PositionHl[]; sens: FiltreSens; choisir: (sens: FiltreSens) => void;
}) {
  const longs = positions.filter(p => p.sens === "long").reduce((s, p) => s + p.notionnel, 0);
  const shorts = positions.filter(p => p.sens === "short").reduce((s, p) => s + p.notionnel, 0);
  if (!(longs + shorts > 0)) return null;
  return (
    <div className="fut-repartition" role="group" aria-label="Notionnels des positions ouvertes observées">
      <button type="button" aria-pressed={sens === "long"} className="text-up"
        onClick={() => choisir("long")}>Longs {formatUsd(longs)}</button>
      <button type="button" aria-pressed={sens === "tous"} onClick={() => choisir("tous")}>Tous</button>
      <button type="button" aria-pressed={sens === "short"} className="text-down"
        onClick={() => choisir("short")}>Shorts {formatUsd(shorts)}</button>
      <div aria-hidden="true"><div style={{ width: `${100 * longs / (longs + shorts)}%` }} /></div>
    </div>
  );
}

export function FuturesHlReleve({ coin, releve, adresse, filtrer, filtres, modifier }: {
  coin: string; releve: ActiviteHl; adresse?: string; filtrer: Filtrer;
  filtres: FiltresHl; modifier: (filtres: FiltresHl) => void;
}) {
  const { sens, action, vue } = filtres;
  const [archives, ouvrirArchives] = useState(false);
  const { adresses, positions, mouvements, liquidations, debut, fin } = releve;
  const nb = adresses.length;
  const avertissements = avertissementsHl(releve);
  const symbole = !IS_VERCEL && !adresse && vue === "liquidations" && symboleLocalHl(coin);
  const lignes = (vue === "positions" ? positions : vue === "executions" ? filtrerMouvements(mouvements, action) : liquidations)
    .filter(l => sens === "tous" || l.sens === sens);
  const lu = vue === "positions" ? releve.nbPositionsLues : releve.nbHistoriquesLus;
  const libelle = vue === "positions" ? "position ouverte" : vue === "executions" ? "exécution" : "liquidation confirmée";
  return (
    <>
      <div className="fut-couverture">
        <span>{adresse ? "Compte filtré" : `Échantillon · ${nb} compte${nb > 1 ? "s" : ""}`}</span>
        <span>{vue === "positions" ? `Positions au ${formatDateHeure(fin)}` : `1 h · ${formatDateHeure(debut)} – ${formatDateHeure(fin)}`}</span>
      </div>
      {avertissements.length > 0 && <p role="alert" className="text-warn">{avertissements.join(" ")}</p>}
      <Segmente options={VUES} actif={vue} onChange={vue => modifier({ ...filtres, vue })} />
      {vue === "positions" ? (
        <Repartition positions={positions} sens={sens} choisir={sens => modifier({ ...filtres, sens })} />
      ) : <div className="fut-filtres">
        <SegmenteCompact options={SENS} actif={sens} onChange={sens => modifier({ ...filtres, sens })} ariaLabel="Sens des positions" />
        {vue === "executions" ? (
          <Select aria-label="Type d’exécution" value={action} onChange={e => modifier({ ...filtres, action: e.target.value as FiltreAction })}>
            <option value="toutes">Toutes les exécutions</option>
            <option value="sorties">Fermetures et réductions</option>
            <option value="entrees">Ouvertures et renforts</option>
          </Select>
        ) : lu > 0 && <span>{lignes.length} résultat{lignes.length > 1 ? "s" : ""}</span>}
      </div>}
      {!nb ? <Vide>Aucun compte observé parmi les derniers échanges de {coin}. Essayez une adresse publique.</Vide>
        : !lu ? <Vide>{vue === "positions" ? "Positions indisponibles." : "Historiques indisponibles."}</Vide>
        : !lignes.length ? <Vide>Aucune {libelle} dans les données consultées avec ces filtres.</Vide>
        : <Liste key={vue + sens + action + fin} lignes={lignes}
            rendre={l => <Ligne key={"id" in l ? l.id : l.adresse} entree={l} filtrer={filtrer} />} />}
      <NoteSource>
        {!adresse && "Jusqu’à trois comptes classés par volume sur les échanges récents de cet actif. Couverture partielle. "}
        {vue === "positions" ? "Seuils de liquidation indicatifs fournis par Hyperliquid, susceptibles de changer."
          : vue === "executions" ? "Une inversion apparaît en deux mouvements, fermeture puis ouverture."
          : "Seules les exécutions où Hyperliquid identifie le compte liquidé sont retenues."}
      </NoteSource>
      {symbole && (
        <>
          <Bouton aria-expanded={archives} onClick={() => ouvrirArchives(!archives)}>
            {archives ? "Masquer les archives locales" : "Voir les liquidations Hyperliquid du daemon"}
          </Bouton>
          {archives && <Archives key={fin} symbole={symbole} debut={debut} fin={fin} sens={sens} />}
        </>
      )}
    </>
  );
}
