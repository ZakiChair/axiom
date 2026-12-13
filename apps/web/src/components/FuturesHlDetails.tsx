import { useState, type ReactNode } from "react";
import { colonnesPrix, TAILLE_PAGE_HL, type ArchiveHl, type ArchivePositionsHl, type ColonneHl } from "../data/hlArchive";
import { formatUsd } from "../lib/format";
import { prixUsd } from "./FuturesHl.util";
import { adresseCourte, Liste } from "./FuturesHlReleve";
import { dateUtc, FuturesHlCourbe } from "./FuturesHlCourbe";
import { Bouton, NoteSource, Vide } from "./ui";

const sources = { reservoir: "Reservoir", noeud: "Nœud HL", import: "Import", flux: "Flux HL" };
const quantite = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 16 });

export function Attribution() {
  return <NoteSource>
    <a href="https://hydromancer.xyz" target="_blank" rel="noreferrer">Hydromancer Reservoir</a>
    {" · "}<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>
    {" · "}<a href="https://huggingface.co/datasets/Hydromancer/hyperliquid-reservoir" target="_blank" rel="noreferrer">Données</a>
    {" · "}regroupées par AXIOM
  </NoteSource>;
}

export function Bilan({ chiffres }: { chiffres: Pick<ArchivePositionsHl, "nbLong" | "nbShort" | "longUsd" | "shortUsd"> }) {
  return (
    <div className="fut-bilan">
      <span><small>Longs · {chiffres.nbLong ? chiffres.nbLong.toLocaleString("fr-FR") : "—"}</small>
        <b className="text-up">{formatUsd(chiffres.nbLong ? chiffres.longUsd : null)}</b></span>
      <span><small>Shorts · {chiffres.nbShort ? chiffres.nbShort.toLocaleString("fr-FR") : "—"}</small>
        <b className="text-down">{formatUsd(chiffres.nbShort ? chiffres.shortUsd : null)}</b></span>
    </div>
  );
}

type Page = { offset: number; paginer: (debut: number) => void };

function Pagination({ offset, paginer, total }: Page & { total: number }) {
  if (total <= TAILLE_PAGE_HL) return null;
  const fin = offset + TAILLE_PAGE_HL;
  return (
    <div className="fut-pages">
      <Bouton disabled={!offset} onClick={() => paginer(offset - TAILLE_PAGE_HL)}>Précédent</Bouton>
      <span>{offset + 1}–{Math.min(total, fin)} sur {total.toLocaleString("fr-FR")}</span>
      <Bouton disabled={fin >= total} onClick={() => paginer(fin)}>Suivant</Bouton>
    </div>
  );
}

type Filtrer = { filtrer: (adresse: string) => void };
function Compte({ adresse, filtrer }: Filtrer & { adresse: string }) {
  return (
    <button type="button" title={adresse} aria-label={`Filtrer les archives de ${adresse}`}
      onClick={() => filtrer(adresse)}>{adresseCourte(adresse)}</button>
  );
}

function Sens({ sens }: { sens: "long" | "short" }) {
  return <strong className={sens === "long" ? "text-up" : "text-down"}>{sens === "long" ? "Long" : "Short"}</strong>;
}

export function ExecutionsArchive({ archive: a, filtrer, ...page }: Page & Filtrer & { archive: ArchiveHl }) {
  return (
    <>
      <Pagination {...page} total={a.total} />
      <ul className="fut-lignes" aria-label="Exécutions archivées">
        {a.liquidations.map(l => (
          <li key={l.coin + ":" + l.temps + ":" + l.tid}>
            <div className="fut-identite">
              <Sens sens={l.sens} />
              <span>{dateUtc(l.temps, "ms")}</span>
              {l.adresse && <Compte adresse={l.adresse} filtrer={filtrer} />}
              <strong>{formatUsd(l.usd)}</strong>
            </div>
            <div className="fut-detail">
              <b>{quantite.format(l.quantite)} {a.coin} à {prixUsd(l.prix)}</b>
              {l.mark !== null && <span>Mark {prixUsd(l.mark)}</span>}
              <span>{sources[l.source]}{l.methode && (l.methode === "market" ? " · marché" : " · backstop")}</span>
            </div>
            <details>
              <summary>ID {l.tid}</summary>
              <div>{l.adresse ?? "Compte indisponible"}</div>
              <div>{l.quantite} × ${l.prix} · {dateUtc(l.temps, "ms")} UTC</div>
              {l.mark !== null && <div>Mark ${l.mark}</div>}
            </details>
          </li>
        ))}
      </ul>
    </>
  );
}

function Seuils({ positions: p }: { positions: ArchivePositionsHl }) {
  const [selection, choisir] = useState<ColonneHl>();
  return (
    <>
      {p.niveaux.length > 0 ? (
        <FuturesHlCourbe axe="seuils" colonnes={colonnesPrix(p.niveaux)} detail={choisir} suivre={selection ? choisir : undefined} />
      ) : <Vide>Aucun seuil fourni pour les positions observées.</Vide>}
      {selection && (
        <>
          <Bouton onClick={() => choisir(undefined)}>Fermer le détail des seuils</Bouton>
          <Liste key={selection.debut} lignes={selection.niveaux} rendre={n => (
            <li className="fut-identite" key={n.sens + n.prix}>
              <Sens sens={n.sens} />
              <span>{n.nombre} × {n.prixMin !== undefined && n.prixMax !== undefined && n.prixMin !== n.prixMax
                ? `$${n.prixMin} – $${n.prixMax}` : `seuil $${n.prix}`}</span>
              <strong>{formatUsd(n.usd)}</strong>
            </li>
          )} />
        </>
      )}
      <NoteSource>
        Seuils indicatifs au moment du relevé. Ils peuvent changer avant l’exécution.
        {p.nbNiveaux > p.niveaux.length && ` Les ${p.nbNiveaux} niveaux sont regroupés en ${p.niveaux.length} tranches selon leur prix moyen pondéré.`}
        {p.sansSeuil > 0 && ` Sans seuil connu · ${p.sansSeuil}.`}
      </NoteSource>
    </>
  );
}

export function PositionsArchive({ archive: a, filtrer, children, ...page }: Page & Filtrer & {
  archive: ArchiveHl; children: ReactNode;
}) {
  const p = a.positions;
  const nb = p.nbLong + p.nbShort;
  return (
    <>
      <div className="fut-couverture">
        {p.source === "reservoir" && p.jour !== null
          ? <span>Instantané du {dateUtc(p.jour, "jour")} UTC · heure inconnue</span>
          : <span>Dernier relevé par compte · lectures non simultanées</span>}
        {p.source === "api" && p.premiere && p.derniere
          ? <span>{dateUtc(p.premiere)} – {dateUtc(p.derniere)} UTC</span> : null}
      </div>
      {nb ? (
        <>
          <Bilan chiffres={p} />
          <Seuils positions={p} />
          {p.source === "reservoir" && <Attribution />}
          {children}
          <Pagination {...page} total={nb} />
          <ul className="fut-lignes" aria-label="Positions archivées">
            {p.positions.map(l => (
              <li key={l.adresse}>
                <div className="fut-identite">
                  <Sens sens={l.sens} />
                  {l.levier !== null && <span>×{l.levier}</span>}
                  <Compte adresse={l.adresse} filtrer={filtrer} />
                  <strong>{formatUsd(l.usd)}</strong>
                </div>
                <div className="fut-detail">
                  <span>{quantite.format(l.quantite)} {a.coin}</span>
                  <span>Entrée <b>{prixUsd(l.entree)}</b></span>
                  <span>Seuil <b>{prixUsd(l.seuil)}</b></span>
                  {l.pnl !== null && <span>PnL latent {formatUsd(l.pnl)}</span>}
                  {l.source === "api" && <span>{dateUtc(l.ts, "ms")} UTC</span>}
                </div>
                <details>
                  <summary>Valeurs sources</summary>
                  <div>{l.adresse}</div>
                  <div>{l.quantite} {a.coin} · ${l.usd}</div>
                  {l.entree !== null && <div>Entrée ${l.entree}</div>}
                  {l.seuil !== null && <div>Seuil ${l.seuil}</div>}
                </details>
              </li>
            ))}
          </ul>
        </>
      ) : <><Vide>Aucune position archivée avec ces filtres.</Vide>{children}</>}
    </>
  );
}
