import { useRef, useState, type ComponentProps, type KeyboardEvent } from "react";
import { useMobileLayout } from "../hooks/useMobileLayout";
import { IS_VERCEL } from "../lib/deployment";
import { normaliser } from "./indicateurAlias";
import { TerminalIcon } from "./TerminalIcon";
import type { entreeNeuve, SECTIONS_FONCTIONS } from "./Toolbar";
import { Badge, LARGEUR_MNEMONIQUE } from "./ui";
import "./catalogues.css";

interface Props {
  sections: typeof SECTIONS_FONCTIONS;
  estNeuve: typeof entreeNeuve;
  fermer: () => void;
}

const icones: Record<string, ComponentProps<typeof TerminalIcon>["name"]> = {
  "Marché & dérivés": "candles",
  "Macro & tradfi": "indicators",
  "On-chain & stablecoins": "layers",
  "Analyse": "flow",
  "Risque & portefeuille": "profile",
  "Outils": "settings",
};

const raccourcis = [
  ["EQS", "Screener", "M3 5h18l-7 8v5l-4 2v-7z"],
  ["ALRT", "Alertes", "M6 10a6 6 0 0 1 12 0c0 5 2 5 2 7H4c0-2 2-2 2-7M10 20a2.5 2.5 0 0 0 4 0M12 2v2"],
  ["EXPY", "Journal", "M5 18V5a2 2 0 0 1 2-2h12v14H7a2 2 0 0 0 0 4h12M18 17v4M9 8h6M9 12h4"],
] as const;

export default function CatalogueFonctions({ sections, estNeuve, fermer }: Props) {
  const mobile = useMobileLayout();
  const [recherche, rechercher] = useState("");
  const [famille, choisir] = useState("");
  const liste = useRef<HTMLDivElement>(null);
  const terme = normaliser(recherche);
  const mots = terme.split(" ");
  // Un code exact passe en tête, notamment FUND avant FUNDX.
  const exact = (f: { mnemonique: string }) => Number(f.mnemonique.toLowerCase() === terme);
  const groupes = sections.map(({ groupe, entrees }) => ({
    groupe,
    entrees: entrees.filter((f) => {
      const texte = normaliser([f.mnemonique, f.libelle, groupe].join(" "));
      return mots.every((mot) => texte.includes(mot));
    }).sort((a, b) => exact(b) - exact(a)),
  }));
  const visibles = groupes
    .filter((s) => (!famille || s.groupe === famille) && s.entrees.length)
    .sort((a, b) => Number(b.entrees.some(exact)) - Number(a.entrees.some(exact)));
  const nombre = visibles.reduce((total, s) => total + s.entrees.length, 0);
  const familles = ["", ...sections.map((s) => s.groupe)];

  function surTouche(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || !["Enter", "ArrowDown", "ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    const lignes = liste.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    if (!lignes?.length) return;
    if (e.key === "Enter") lignes[0]?.click();
    else lignes[e.key === "ArrowUp" ? lignes.length - 1 : 0]?.focus();
  }

  return (
    <>
      <label className="catalogue-recherche">
        <TerminalIcon name="search" />
        <input type="search" aria-label="Rechercher une fonction" placeholder={mobile ? "Fonction ou code" : "Rechercher une fonction ou un code"}
          autoFocus={!mobile} autoComplete="off" spellCheck={false} value={recherche}
          onChange={(e) => rechercher(e.target.value)} onKeyDown={surTouche} />
        <span role="status">{nombre} <span>fonction{nombre === 1 ? "" : "s"}</span></span>
      </label>
      {!famille && !terme && (
        <div className="fonctions-rapides" role="group" aria-label="Accès rapides">
          {raccourcis.map(([code, nom, trace]) => {
            const entree = sections.flatMap(s => s.entrees).find(f => f.mnemonique === code);
            return entree && (
              <button key={code} type="button" onClick={() => { entree.ouvrir(); fermer(); }}>
                <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none"
                  stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d={trace} />
                </svg>
                {nom}
                {!mobile && <kbd aria-hidden="true">{code}</kbd>}
              </button>
            );
          })}
        </div>
      )}
      <div className="fonctions-contenu">
        {mobile ? (
          <select aria-label="Famille de fonctions" value={famille} onChange={(e) => choisir(e.target.value)}>
            {familles.map((id) => <option key={id} value={id}>{id || "Toutes les fonctions"}</option>)}
          </select>
        ) : (
          <div className="fonctions-familles" role="group" aria-label="Famille de fonctions">
            {familles.map((id) => (
              <button key={id} type="button" aria-pressed={id === famille} onClick={() => choisir(id)}>
                <TerminalIcon name={icones[id] ?? "grid"} size={16} />
                {id || "Toutes"}
              </button>
            ))}
          </div>
        )}
        <div ref={liste} className="fonctions-liste" key={famille + ":" + recherche}>
          {!nombre && <p className="catalogue-vide">Aucune fonction trouvée.</p>}
          {visibles.map(({ groupe, entrees }) => (
            <div key={groupe}>
              <h3 className="catalogue-groupe">{groupe}</h3>
              {entrees.map((f) => (
                <button key={f.mnemonique} type="button" role="menuitem"
                  onClick={() => { f.ouvrir(); fermer(); }}>
                  <span className={LARGEUR_MNEMONIQUE}>{f.mnemonique}</span>
                  <span>{f.libelle}</span>
                  {IS_VERCEL && f.vercel !== undefined && f.vercel !== "full" && (
                    <Badge ton={f.vercel === "unusable" ? "down" : "warn"}>
                      {f.vercel === "unusable" ? "UNUSABLE" : "PARTIAL"}
                    </Badge>
                  )}
                  {estNeuve(f) && <Badge ton="accent">nouveau</Badge>}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
      {!mobile && <div className="catalogue-aide">
        <span><kbd>↑</kbd><kbd>↓</kbd> Parcourir</span>
        <span><kbd>Entrée</kbd> Ouvrir</span>
        <span><kbd>Échap</kbd> Fermer</span>
      </div>}
    </>
  );
}
