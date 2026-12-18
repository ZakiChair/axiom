import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { IndicatorDef } from "@axiom/types";
import { LECTURES } from "./lectures";
import "./lecture-indicateur.css";

/** L’aide reste accessible même quand l’ajout est désactivé. Une ouverture locale
 * ne relance ni le rendu des autres lignes ni le calcul des indicateurs. */
export function LectureIndicateur({ def, actif, raison, children }: {
  def?: Pick<IndicatorDef, "id" | "name" | "validation">;
  actif?: string;
  raison?: string | null;
  children: ReactNode;
}) {
  const [ouvert, ouvrir] = useState(false);
  const id = useId();
  const ligne = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ouvert) ligne.current?.scrollIntoView({ block: "nearest" });
  }, [ouvert]);

  const explication = def && LECTURES[def.id];
  if (!def || !explication) return children;
  const titre = actif ? `Comprendre ${actif} sur le graphique` : `Comprendre ${def.name}`;
  return (
    <div className="lecture-indicateur" ref={ligne}>
      {children}
      <button className="lecture-bouton" type="button" title={titre} aria-label={titre}
        aria-describedby={raison ? id + "-raison" : undefined}
        aria-expanded={ouvert} aria-controls={ouvert ? id : undefined} onClick={() => ouvrir(!ouvert)}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" stroke="currentColor"
          strokeWidth="1.5" strokeLinecap="round" fill="none">
          <circle cx="10" cy="10" r="8" /><path d="M10 9v5m0-8v.25" />
        </svg>
      </button>
      {raison && <p id={id + "-raison"} className="lecture-indisponible">{raison}</p>}
      {ouvert && (
        <div className="lecture-texte" id={id}>
          <p>{explication}</p>
          {def.validation === "non-valide" && <p className="text-warn">Cette stratégie n’a pas passé les critères de validation en rejeu.</p>}
        </div>
      )}
    </div>
  );
}
