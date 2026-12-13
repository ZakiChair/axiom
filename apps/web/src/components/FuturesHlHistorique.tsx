import { useMemo, useState } from "react";
import type { ActiviteHl, MarcheHl } from "../data/futuresHl";
import {
  catalogueArchive, chargerArchive, definirArchivage, fenetreArchive,
  JOUR_HL, type ColonneHl, type PeriodeHl, type PlageHl,
} from "../data/hlArchive";
import { chargerProfilPrix, profilConforme } from "../data/hlPrix";
import { vuePrixHl } from "../lib/vueCourbe";
import { profilPrixHlStore } from "../store/profilPrixHl";
import { LiquidationsParPrix, ProjectionPrix } from "./FuturesHlPrix";
import { cataloguePublic, joursPublics, regrouperJoursHl } from "../data/hlArchivePublique";
import { Bouton, Chargement, ErreurBloc, Input, NoteSource, Segmente, SegmenteCompact, Select } from "./ui";
import { adresseCourte } from "./FuturesHlReleve";
import type { FiltreSens } from "./FuturesHl.util";
import { FiltreAdresse } from "./FuturesHlAdresse";
import { useLecture, type EtatLecture } from "./FuturesHlLecture";
import { dateUtc } from "./FuturesHlCourbe";
import { Attribution, ExecutionsArchive, PositionsArchive } from "./FuturesHlDetails";
import { Direct, Liquidations } from "./FuturesHlSeries";
import "./FuturesHlHistorique.css";

const PERIODES = [
  { id: "tout", label: "Tout" }, { id: "30j", label: "30 j" }, { id: "7j", label: "7 j" },
  { id: "24h", label: "24 h" }, { id: "1h", label: "1 h" },
] as const;
const VUES = [{ id: "liquidations", label: "Liquidations" }, { id: "positions", label: "Positions" }] as const;
const AXES = [{ id: "temps", label: "Temps" }, { id: "prix", label: "Par prix" }] as const;
const SENS = [{ id: "tous", label: "Tous" }, { id: "long", label: "Longs" }, { id: "short", label: "Shorts" }] as const;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

async function catalogue(signal: AbortSignal) {
  try {
    const local = await catalogueArchive(signal);
    if (local) return { ...local, local: true };
  } catch {
    signal.throwIfAborted();
  }
  return indexPublic(signal);
}

async function indexPublic(signal: AbortSignal) {
  return { ...await cataloguePublic(signal), local: false };
}

function Collecte({ actif, revision }: { actif: boolean; revision: () => void }) {
  const [attente, patienter] = useState(false);
  const [erreur, signaler] = useState(false);
  async function basculer() {
    patienter(true);
    const ok = await definirArchivage(!actif);
    signaler(!ok);
    if (ok) revision();
    patienter(false);
  }
  return (
    <>
      <div className="fut-collecte">
        <span>Collecte locale · {actif ? "activée" : "arrêtée"}</span>
        <Bouton disabled={attente} onClick={basculer}>{actif ? "Arrêter la collecte" : "Activer la collecte"}</Bouton>
      </div>
      {erreur && <ErreurBloc>Modification impossible. Vérifiez axiomd.</ErreurBloc>}
      <NoteSource>
        Axiomd conserve les relevés et les liquidations observés dans la base locale. L’arrêt conserve les archives.
      </NoteSource>
    </>
  );
}

interface Props {
  revision: number;
  coinInitial: string | null;
  marches: MarcheHl[];
  adresseInitiale?: string;
  direct?: ActiviteHl;
  coinDirect?: string;
}

export function FuturesHlHistorique(props: Props) {
  const [publicSeul, ouvrirPublic] = useState(false);
  const [origine, fixer] = useState(props.coinInitial);
  const index = useLecture(publicSeul ? indexPublic : catalogue, props.revision, "Catalogue des archives indisponible.");
  const source = index?.valeur?.local ? "local" : "public";
  return <VueArchive key={source} {...props} coinInitial={origine} index={index}
    changer={publicSeul || index?.valeur?.local ? coin => { profilPrixHlStore.getState().projeter(null); fixer(coin); ouvrirPublic(!publicSeul); } : undefined} />;
}

type VueProps = Props & {
  index?: EtatLecture<Awaited<ReturnType<typeof catalogue>>>;
  changer?: (coin: string) => void;
};

function VueArchive({ revision, coinInitial: origine, marches, adresseInitiale, direct, coinDirect, index, changer }: VueProps) {
  const [choix, choisirCoin] = useState<string>();
  const [periode, choisirPeriode] = useState<PeriodeHl>("tout");
  const [vue, choisirVue] = useState<"positions" | "liquidations">("liquidations");
  const [axe, choisirAxe] = useState<"temps" | "prix">(vuePrixHl ? "prix" : "temps");
  const [sens, choisirSens] = useState<FiltreSens>("tous");
  const [adresse, choisirAdresse] = useState(adresseInitiale);
  const [edition, editer] = useState(false);
  const [jour, choisirJour] = useState<number>();
  const [date, choisirDate] = useState<number>();
  const [zoom, agrandir] = useState<PlageHl>();
  const [page, paginer] = useState(0);
  const [relance, relire] = useState(0);
  const c = index?.valeur;
  const local = c?.local;
  const actifs = useMemo(() => [...new Set([...(c?.actifs ?? []), ...(local ? marches.map(m => m.coin) : [])])]
    .sort((a, b) => a.localeCompare(b)), [c, local, marches]);
  const coin = choix ?? c?.actifs.find(k => k.toUpperCase() === origine?.toUpperCase())
    ?? (c?.actifs.length && !c.actifs.includes("BTC") ? c.actifs[0]! : "BTC");
  const positions = local && vue === "positions";
  const parPrix = !positions && axe === "prix";
  const complet = parPrix && local === false;
  const max = local ? index!.date : c?.derniere ?? Date.now();
  const fin = date === undefined ? max : Math.min(date, max);
  const plage = useMemo(() => {
    if (complet) return fenetreArchive("tout", max, c?.premiere ?? null);
    if (!positions && zoom) return zoom;
    const p = fenetreArchive(periode, fin, c?.premiere ?? null);
    if (!local) p.pas = Math.max(JOUR_HL, p.pas);
    return p;
  }, [periode, fin, c, positions, zoom, local, complet, max]);

  const charger = useMemo(() => local
    ? (signal: AbortSignal) => chargerArchive({ coin, ...plage, sens, adresse, jour: positions ? jour : undefined,
      offset: positions ? 0 : page, offsetPositions: positions ? page : 0 }, signal)
    : null, [local, coin, plage, sens, adresse, positions, jour, page]);
  const lirePrix = useMemo(() => parPrix && local !== undefined
    ? (signal: AbortSignal) => chargerProfilPrix({ coin, ...plage, sens, adresse: local ? adresse : undefined }, local, signal)
    : null, [coin, plage, sens, adresse, local, parPrix]);
  const prix = useLecture(lirePrix, revision, "Profil par prix indisponible. Réessayez ou consultez la série temporelle.");
  const lireJours = useMemo(() => local === false && !parPrix ? (signal: AbortSignal) => joursPublics(coin, signal) : null, [coin, local, parPrix]);
  const donnees = useLecture(charger, relance, "Impossible de lire les archives locales. Vérifiez la version d’axiomd et réessayez.");
  const publics = useLecture(lireJours, revision, "Série quotidienne indisponible.");
  const a = donnees?.valeur;
  const p = a?.positions;
  const barres = a?.barres ?? (publics?.valeur ? regrouperJoursHl(publics.valeur, plage, sens) : null);
  const controle = parPrix && prix?.valeur && (!local || a) ? prix.valeur : undefined;
  const incoherent = a && controle && !profilConforme(controle, a.barres);
  const erreur = index?.erreur || donnees?.erreur || publics?.erreur || prix?.erreur
    || (incoherent && "Les archives ont changé. Rafraîchissez pour actualiser les deux relevés.");
  const profil = !erreur ? controle : undefined;
  const chargement = !erreur && (!index || index.revision !== revision || (parPrix ? !profil : !barres)
    || (local && donnees?.revision !== relance));

  function reinitialiser() {
    paginer(0);
    agrandir(undefined);
  }
  function filtrer(adresse?: string) {
    choisirAdresse(adresse);
    editer(false);
    reinitialiser();
  }
  function intervalle(colonne: ColonneHl) {
    const { debut: depuis, fin: jusqua } = colonne;
    agrandir({ depuis, jusqua, pas: local ? fenetreArchive("tout", jusqua, depuis).pas : JOUR_HL });
    paginer(0);
  }
  function fixerDate(debut?: number) {
    choisirDate(debut === undefined ? undefined : debut + JOUR_HL - 1);
    if (debut !== undefined && periode === "tout") choisirPeriode("24h");
    choisirJour(undefined);
    reinitialiser();
  }
  const cle = [coin, adresse, sens, plage.depuis, plage.jusqua, vue, jour, page, axe].join("-");
  const collecte = p && <>
    {p.source === "api" && <NoteSource>Positions · {p.lues} comptes lus sur {p.connues} connus · {p.erreurs} erreurs</NoteSource>}
    <Collecte actif={p.actif} revision={() => relire(v => v + 1)} />
  </>;
  return (
    <section className="futures-hl fut-archives" aria-label="Archives Hyperliquid" aria-busy={chargement}>
      {c && <>
        <div className="fut-choix">
          <Select aria-label="Actif des archives" value={coin}
            onChange={e => { choisirCoin(e.target.value); choisirJour(undefined); reinitialiser(); }}>
            {(actifs.includes(coin) ? actifs : [coin, ...actifs]).map(k => <option key={k} value={k}>{k}-PERP</option>)}
          </Select>
          {changer && <Bouton onClick={() => changer(coin)}
            title={local ? "Afficher les archives publiques quotidiennes" : "Revenir aux archives locales et à la collecte"}>
            {local ? "Archive publique" : "Archives locales"}
          </Bouton>}
          {local ? (
            adresse ? <Bouton title={adresse} aria-label="Retirer l’adresse des archives" onClick={() => filtrer()}>{adresseCourte(adresse)} ×</Bouton>
              : <Bouton aria-expanded={edition} onClick={() => editer(!edition)}>Par adresse</Bouton>
          ) : !changer && <span>Archive quotidienne · UTC</span>}
        </div>
        {!choix && origine && origine.toUpperCase() !== coin.toUpperCase() &&
          <NoteSource>{origine} est absent du catalogue des archives. Affichage de {coin}.</NoteSource>}
        {local && edition && <FiltreAdresse local appliquer={filtrer} />}
        {!local && adresse && <NoteSource>Les archives publiques sont regroupées sans filtre d’adresse.</NoteSource>}
        {local && <Segmente options={VUES} actif={vue} onChange={v => { choisirVue(v); reinitialiser(); }} />}
        <div className="fut-filtres">
          {!positions && <SegmenteCompact ariaLabel="Axe des liquidations" options={AXES} actif={axe}
            onChange={v => { choisirAxe(v); paginer(0); }} />}
          {!complet && <SegmenteCompact ariaLabel="Période des archives" options={local ? PERIODES : PERIODES.slice(0, 4)} actif={periode}
            onChange={v => { choisirPeriode(v); if (v === "tout") choisirDate(undefined); choisirJour(undefined); reinitialiser(); }} />}
          <SegmenteCompact ariaLabel="Sens des archives" options={SENS} actif={sens} onChange={v => { choisirSens(v); paginer(0); }} />
        </div>
        {positions && p?.jours.length ? (
          <Select value={jour ?? ""} aria-label="Instantané de positions" onChange={e => {
            choisirJour(e.target.value ? Number(e.target.value) : undefined); reinitialiser();
          }}>
            <option value="">Dernier relevé de la période</option>
            {p.jours.map(t => <option key={t} value={t}>Reservoir · {dateUtc(t, "jour")}</option>)}
          </Select>
        ) : null}
        {!(positions && jour !== undefined) && <div className="fut-fin">
          {complet && <span>Archive publique entière</span>}
          {!complet && !zoom && <label>Fin UTC <Input aria-label="Jour de fin UTC" type="date" value={iso(fin)}
            min={c.premiere ? iso(c.premiere) : undefined} max={iso(max)} onChange={e => {
              const t = e.currentTarget.valueAsNumber;
              if (Number.isFinite(t) && t <= max && t + JOUR_HL > (c.premiere ?? 0)) fixerDate(t);
            }} /></label>}
          {!complet && !zoom && periode === "1h" && <Input type="time" aria-label="Heure de fin UTC" value={new Date(fin).toISOString().slice(11, 16)}
            onChange={e => {
              const t = e.currentTarget.valueAsNumber;
              if (Number.isFinite(t)) { choisirDate(Math.floor(fin / JOUR_HL) * JOUR_HL + t + 59_999); reinitialiser(); }
            }} />}
          {!complet && !zoom && date !== undefined && <Bouton onClick={() => fixerDate()}>Dernier</Bouton>}
          {!complet && zoom && <Bouton onClick={reinitialiser}>Dézoomer</Bouton>}
          {!positions && <span className="fut-plage">
            {dateUtc(plage.depuis, local ? "minute" : "jour")} – {dateUtc(plage.jusqua, local ? "minute" : "jour")} UTC
          </span>}
        </div>}
        <ProjectionPrix coin={coin} profil={profil}
          positions={positions ? p : undefined} parAdresse={!!(local && adresse)}
          attente={!!chargement && (parPrix || !!positions)} />
      </>}
      {chargement && <Chargement libelle="Lecture des archives…" />}
      {erreur && <ErreurBloc>{erreur}</ErreurBloc>}
      {index?.erreur && changer && <Bouton onClick={() => changer(coin)}>Revenir aux archives locales</Bouton>}
      {positions && a && <PositionsArchive key={cle} archive={a} offset={page} paginer={paginer} filtrer={filtrer}>
        {collecte}
      </PositionsArchive>}
      {!positions && (parPrix ? profil : barres) && (
        <div className="fut-serie" key={cle}>
          {profil ? <>
            <LiquidationsParPrix profil={profil} />
            {local && <NoteSource>Le flux local ne couvre qu’une partie des liquidations.</NoteSource>}
          </> : barres && <Liquidations plage={plage} barres={barres} local={local}
            detail={zoom || (!local && plage.pas <= JOUR_HL) ? undefined : intervalle} />}
          {(!local || a?.sources.includes("reservoir")) && <Attribution />}
          {a?.derniere != null && <div className="fut-couverture">
            <span>Dernière exécution archivée de {coin} · tous filtres confondus · {dateUtc(a.derniere)} UTC</span>
            {a.derniere < plage.depuis && <Bouton onClick={() => fixerDate(Math.floor(a.derniere! / JOUR_HL) * JOUR_HL)}>Voir ce jour</Bouton>}
          </div>}
          {collecte}
          {a && <ExecutionsArchive archive={a} offset={page} paginer={paginer} filtrer={filtrer} />}
        </div>
      )}
      {!local && index && <>
        <NoteSource>{changer
          ? "Archive publique quotidienne sans filtre par compte. Ouvrez les archives locales pour le détail, les positions et la collecte."
          : "Archives locales indisponibles. Ouvrez AXIOM avec axiomd pour consulter le détail, les positions et gérer la collecte."}</NoteSource>
        {!parPrix && direct && coinDirect && (index.erreur || coin === coinDirect) && <Direct releve={direct} coin={coinDirect} />}
      </>}
    </section>
  );
}
