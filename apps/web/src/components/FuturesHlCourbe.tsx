import { useState } from "react";
import type { ColonneHl } from "../data/hlArchive";
import { formatUsd } from "../lib/format";
import { prixUsd } from "./FuturesHl.util";
import { Bouton } from "./ui";

/** Même horloge UTC que les archives et les filtres. */
export function dateUtc(ts: number, precision: "jour" | "minute" | "ms" = "minute") {
  const iso = new Date(ts).toISOString();
  return iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4)
    + (precision === "jour" ? "" : " " + iso.slice(11, precision === "ms" ? 23 : 16));
}

type Axe = "temps" | "seuils" | "executions";

const titre = (axe: Axe, c: ColonneHl) => {
  if (axe !== "temps") {
    const min = c.niveaux.length ? Math.min(...c.niveaux.map(n => n.prixMin ?? n.prix)) : c.debut;
    const max = c.niveaux.length ? Math.max(...c.niveaux.map(n => n.prixMax ?? n.prix)) : c.fin;
    const prefixe = axe === "executions" ? "Prix exécuté · " : c.niveaux.length ? "Seuils observés · " : "";
    return prefixe + prixUsd(min) + (min === max ? "" : " – " + prixUsd(max));
  }
  const memeJour = Math.floor(c.debut / 86400000) === Math.floor(c.fin / 86400000);
  return dateUtc(c.debut) + " – " + dateUtc(c.fin).slice(memeJour ? 11 : 0) + " UTC";
};

/** Une colonne par intervalle, à échelle commune des deux côtés. Aucun tracé continu
 * entre relevés. Le pointeur, le tactile et le clavier lisent la même colonne. */
export function FuturesHlCourbe({ colonnes, axe = "temps", detail, suivre }: {
  colonnes: ColonneHl[];
  axe?: Axe;
  detail?: (c: ColonneHl) => void;
  suivre?: (c: ColonneHl) => void;
}) {
  const prix = axe !== "temps";
  const executions = axe === "executions";
  const [choix, memoriser] = useState<number>();
  const valeurs = colonnes.map(c => Math.max(c.barre?.longUsd ?? 0, c.barre?.shortUsd ?? 0));
  const pic = Math.max(...valeurs);
  if (!(pic > 0)) return null;
  const n = colonnes.length;
  const index = choix !== undefined && choix < n ? choix : valeurs.indexOf(pic);
  const point = colonnes[index]!;
  function choisir(i: number) {
    if (i === index) return;
    memoriser(i);
    suivre?.(colonnes[i]!);
  }
  const b = point.barre;
  const pas = 1000 / n;
  const largeur = Math.min(80, 0.8 * pas);
  const x = (i: number) => pas * (i + 0.5);
  const d = colonnes[0]!.debut;
  const f = colonnes[n - 1]!.fin;
  const legende = (v: number) => prix ? prixUsd(v)
    : f - d <= 86_400_000 ? dateUtc(v).slice(11) : dateUtc(v, "jour");
  const moyennes = prix && colonnes.some(c => c.niveaux.some(n => n.prixMin !== undefined));
  const textes = b ? [
    b.nbLong ? `↑ Longs ${b.nbLong} · ${formatUsd(b.longUsd)}` : "",
    b.nbShort ? `↓ Shorts ${b.nbShort} · ${formatUsd(b.shortUsd)}` : "",
  ] : [];
  const resume = b
    ? textes.filter(Boolean).join(", ")
    : prix ? "Aucun seuil affiché" : "Sans exécution archivée";
  const pointer = (e: React.PointerEvent<SVGSVGElement>) => {
    const cadre = e.currentTarget.getBoundingClientRect();
    choisir(Math.min(n - 1, Math.max(0, Math.floor((e.clientX - cadre.left) / cadre.width * n))));
  };

  return (
    <figure className="fut-courbe">
      <figcaption>
        <b>{axe === "seuils" ? "Seuils de liquidation" : "Liquidations exécutées"}</b>
        {executions && <span><span className="text-up">↑ Longs</span> · <span className="text-down">↓ Shorts</span></span>}
        <span>{executions ? "Prix croissants · USD" : prix ? (moyennes ? "Prix moyens · log." : "Prix · log.") : "Temps · UTC"}</span>
      </figcaption>
      <div className="fut-aire">
        <div className="fut-axe"><span>{formatUsd(pic)}</span><span>0</span><span>{formatUsd(pic)}</span></div>
        <svg viewBox="0 0 1000 180" preserveAspectRatio="none" role="slider" tabIndex={0}
          aria-label={executions ? "Liquidations par prix d’exécution" : prix ? "Répartition des seuils par prix" : "Liquidations par intervalle"}
          aria-valuemin={1} aria-valuemax={n} aria-valuenow={index + 1} aria-valuetext={titre(axe, point) + " · " + resume}
          onPointerMove={pointer} onPointerDown={pointer}
          onKeyDown={e => {
            const cible = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: n - 1 }[e.key];
            if (cible === undefined || typeof cible !== "number") return;
            e.preventDefault();
            e.stopPropagation();
            choisir(Math.min(n - 1, Math.max(0, cible)));
          }}>
          <path d="M0 4H1000M0 47H1000M0 133H1000M0 176H1000" stroke="var(--border)" strokeDasharray="5 5" />
          <path d="M0 90H1000" stroke="var(--text-dim)" strokeOpacity=".55" strokeWidth="2" />
          <rect x={pas * index} y="0" height="180" width={pas} fill="var(--window-accent)" opacity=".1" />
          {colonnes.map(({ barre }, i) => {
            if (!barre) return null;
            const haut = barre.longUsd / pic * 86;
            const bas = barre.shortUsd / pic * 86;
            return (
              <g key={i} opacity={i === index ? 1 : 0.8}>
                <rect x={x(i) - largeur / 2} y={90 - haut} width={largeur} height={haut} fill="var(--up)" />
                <rect x={x(i) - largeur / 2} y={90} width={largeur} height={bas} fill="var(--down)" />
              </g>
            );
          })}
          <path d={`M${x(index)} 0V180`} stroke="var(--window-accent)" strokeWidth="2" strokeDasharray="4 3" />
        </svg>
        <div className="fut-temps">
          <span>{legende(d)}</span>
          {n > 2 && <span>{legende(prix ? colonnes[Math.floor(n / 2)]!.debut : (d + f) / 2)}</span>}
          {(n > 1 || d !== f) && <span>{legende(f)}</span>}
        </div>
      </div>
      <div className="fut-lecture">
        <div>
          <b>{titre(axe, point)}</b>
          {b ? <div>
            {textes[0] && <span className="text-up">{textes[0]}</span>}
            {textes[1] && <span className="text-down">{textes[1]}</span>}
          </div> : <span>{resume}</span>}
        </div>
        {executions && n > 1 && <>
          <Bouton aria-label="Tranche inférieure" disabled={index === 0} onClick={() => choisir(index - 1)}>←</Bouton>
          <Bouton aria-label="Tranche supérieure" disabled={index === n - 1} onClick={() => choisir(index + 1)}>→</Bouton>
        </>}
        {detail && <Bouton disabled={!b} onClick={() => detail(point)}>Détail</Bouton>}
      </div>
    </figure>
  );
}
