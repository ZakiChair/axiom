/**
 * Vue SMILE de la fenêtre « Options » (OMON) — extraite d'OptionsWindow.tsx (composant présentationnel).
 *
 * Bloc TOUJOURS monté (visibilité en CSS via `visible`, pas d'unmount) : le canvas porte les
 * listeners natifs de useDomaineZoom, câblés au montage — un unmount/remount au changement d'onglet
 * les perdrait. TOUTE la logique (state, mémos, effets, useDomaineZoom, handlers) reste dans
 * l'orchestrateur ; ce fichier ne reçoit que des props.
 */
import type { PointMouvementAttendu } from "../../data/mouvementAttendu";
import type { MarcheOptions } from "../../data/marcheOptions";
import { LectureSmile } from "./LectureSmile";
import type { Skew25d } from "../../data/skew";
import type { LectureProbasNiveau } from "../../data/probaImplicite";
import { formatUsd, formatDec, formatPourcentage, formatEntier } from "../../lib/format";
import { TuileStat, InfobulleGraphe, Input } from "../ui";
import { formatStrike } from "./dessins";
import { formatPointsIv, formatUsdExact } from "./format";

/** Point du smile survolé — calls et puts sont deux OptionPoint séparés, d'où jusqu'à 4 lignes
 *  (plus les deux probabilités implicites au strike survolé). */
export interface SurvolSmile extends LectureProbasNiveau {
  xPix: number;
  largeur: number;
  strike: number;
  ivCall: number | null;
  ivPut: number | null;
  oiCall: number | null;
  oiPut: number | null;
}

interface Props {
  visible: boolean;
  refCanvas: React.RefObject<HTMLCanvasElement>;
  survolSmile: SurvolSmile | null;
  onSurvolSmile: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  onSortieSmile: () => void;
  maxPain: number | null;
  underlying: number;
  dvol: number | null;
  dvolIvRank: number | null;
  pcRatio: number;
  skew25: Skew25d | null;
  pcVolRatio: number;
  mouvement: PointMouvementAttendu | undefined;
  resume: MarcheOptions;
  devise: "BTC" | "ETH";
  selection: boolean;
  /** Niveau saisi (texte brut) ; vide = niveauDefaut. */
  niveauProba: string;
  onNiveauProba: (v: string) => void;
  /** Forward de l'échéance arrondi (null sans courbe exploitable). */
  niveauDefaut: number | null;
  lectureProba: LectureProbasNiveau;
}

/** Probabilité [0 ; 1] en %, « — » si absente (jamais un zéro de remplissage). */
const formatProba = (p: number | null): string => formatPourcentage(p === null ? null : 100 * p, 1);

export function VueSmile({
  visible,
  refCanvas,
  survolSmile,
  onSurvolSmile,
  onSortieSmile,
  maxPain,
  underlying,
  dvol,
  dvolIvRank,
  pcRatio,
  skew25,
  pcVolRatio,
  mouvement,
  resume,
  devise,
  selection,
  niveauProba,
  onNiveauProba,
  niveauDefaut,
  lectureProba,
}: Props) {
  return (
    <div className={visible && selection ? "omon-smile" : "hidden"}>
      <LectureSmile mouvement={mouvement} skew={skew25} />
      <div className="omon-cle">
        <h3>Volatilité implicite par prix d’exercice</h3>
        <span className="omon-call">Call · droit d’achat</span>
        <span className="omon-put">Put · droit de vente</span>
      </div>
      <div className="rounded-md border border-border bg-bg p-2">
        <div className="relative">
          <canvas
            ref={refCanvas}
            className="omon-graphe w-full"
            role="img"
            aria-label="Volatilité implicite annualisée des calls et puts par prix d’exercice en dollars"
            onPointerDown={onSurvolSmile}
            onPointerMove={onSurvolSmile}
            onPointerLeave={(event) => { if (event.pointerType !== "touch") onSortieSmile(); }}
          />
          {survolSmile && (
            <InfobulleGraphe
              xPix={survolSmile.xPix}
              largeurGraphe={survolSmile.largeur}
              titre={`Strike ${formatStrike(survolSmile.strike)}`}
              lignes={[
                { label: "IV call", valeur: formatPourcentage(survolSmile.ivCall, 1), couleur: "var(--serie-1)" },
                { label: "IV put", valeur: formatPourcentage(survolSmile.ivPut, 1), couleur: "var(--serie-2)" },
                { label: "OI call", valeur: formatDec(survolSmile.oiCall, 2) },
                { label: "OI put", valeur: formatDec(survolSmile.oiPut, 2) },
                { label: "P(clôture > K à T)", valeur: formatProba(survolSmile.pCloture) },
                { label: "P(toucher) log-normal", valeur: formatProba(survolSmile.pToucher) },
              ]}
            />
          )}
        </div>
      </div>
      <p className="omon-aide">L’axe vertical montre la volatilité annualisée. Les courbes se superposent quand les deux valeurs sont égales.</p>
      <h3>Clôture au-dessus d’un niveau</h3>
      <p className="omon-aide">Le prix des options donne une mesure risque-neutre, pas une probabilité réelle.</p>
      <div className="omon-niveau">
        <Input type="number" aria-label="Niveau de prix"
          placeholder={niveauDefaut === null ? "niveau (USD)" : String(niveauDefaut)}
          value={niveauProba}
          onChange={(e) => onNiveauProba(e.target.value)} />
        <TuileStat disposition="inline" label="P(clôture > K à T), risque-neutre"
          valeur={formatProba(lectureProba.pCloture)}
          title={`P(toucher avant T), modèle log-normal : ${formatProba(lectureProba.pToucher)}`} />
      </div>
      <details className="omon-aide">
        <summary>Comment lire ces estimations ?</summary>
        <p>Le straddle additionne les prix modèles du call et du put les plus proches du prix à terme. La fourchette représente ce prix à terme plus ou moins ce coût. Ce ne sont ni des limites de prix, ni un intervalle de confiance.</p>
        <p>Les deltas mesurent la sensibilité du prix de l’option au sous-jacent. Le skew 25Δ compare les volatilités des options les plus proches des deltas +0,25 et −0,25 selon le modèle de Black-Scholes.</p>
        <p>K désigne le niveau saisi en dollars et T l’échéance. Si le champ est vide, K prend le prix à terme arrondi. Un tiret remplace une valeur hors de la grille de prix.</p>
        <p>La méthode de Breeden-Litzenberger utilise les pentes des prix modèles Deribit convertis par le prix à terme. Les probabilités interpolées entre milieux des intervalles sont bornées entre 0 et 1 et rendues décroissantes.</p>
        <p>L’infobulle estime aussi le contact avant l’échéance avec un modèle log-normal sans dérive, 2·Φ(−|ln(K/S)| / (σ ATM·√T)). S = prix courant approché par le prix à terme de la première échéance. Ce modèle peut surestimer le taux de contact observé.</p>
      </details>
      <h3>Échéance sélectionnée</h3>
      <div className="omon-reperes">
        <div>
          <span>Volatilité annualisée au terme</span>
          <b>{formatPourcentage(mouvement?.ivAtm, 1)}</b>
          Près du prix à terme de {formatUsdExact(underlying)}.
        </div>
        <div>
          <span>Positions ouvertes · put / call</span>
          <b>{formatDec(pcRatio, 2)}</b>
          {Number.isFinite(pcRatio)
            ? Math.abs(pcRatio - 1) < 0.005 ? "Les volumes ouverts sont proches."
              : pcRatio > 1 ? "Plus de puts que de calls ouverts." : "Plus de calls que de puts ouverts."
            : "Rapport indisponible."}
        </div>
        <div>
          <span>Écart de volatilité à 25Δ</span>
          <b>{formatPointsIv(skew25?.rr25)}</b>
          Volatilité du call moins celle du put, à delta comparable.
        </div>
        <div>
          <span>Max pain</span>
          <b>{formatUsdExact(maxPain)}</b>
          Prix qui minimise le versement total à l’échéance. Aucune cible de cours.
        </div>
      </div>
      <h3>Où se concentrent les positions ouvertes ?</h3>
      {resume.dominante ? <p className="omon-aide">
        Le <b>{new Date(resume.dominante.expiryMs).toLocaleDateString("fr-FR", { dateStyle: "long", timeZone: "UTC" })}</b> regroupe
        {" "}<b>{formatPourcentage(resume.dominante.partOiPct, 1)}</b> de l’intérêt ouvert connu sur les options inverses {devise} de Deribit.
        {" "}{resume.oiUsd === null ? "Valorisation en dollars indisponible." : <>Valeur notionnelle de toutes les échéances combinées · <b>{formatUsd(resume.oiUsd)}</b>.</>}
      </p> : <p className="omon-aide">Concentration indisponible.</p>}
      <div className="omon-reperes">
        <div>
          <span>Volatilité à 30 jours · DVOL</span>
          <b>{formatPourcentage(dvol, 1)}</b>
          {dvolIvRank === null ? "Rang sur 90 jours indisponible." : `Sur 90 jours, ${formatEntier(dvolIvRank)} % des relevés sont inférieurs à cette valeur.`}
        </div>
        <div>
          <span>Volumes sur 24 h · put / call</span>
          <b>{formatDec(pcVolRatio, 2)}</b>
          Ce rapport compare les échanges sur toutes les échéances.
        </div>
      </div>
    </div>
  );
}
