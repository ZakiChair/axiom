import { useState, type KeyboardEvent } from "react";
import { useStore } from "zustand";
import { raccourciPour } from "../commands/hotkeys";
import { themeStore } from "../store/theme";
import { THEMES, THEME_LABEL, themeClair, type ThemeId } from "../store/themeCatalog";
import "./theme-switcher.css";

const FILTRES = ["Tous", "Sombres", "Clairs"] as const;
type Filtre = (typeof FILTRES)[number];
const raccourci = raccourciPour("Thème");

function correspond(id: ThemeId, filtre: Filtre) {
  return filtre === "Tous" || themeClair(id) === (filtre === "Clairs");
}

/** Les flèches déplacent le focus dans la grille sans modifier le thème ni le marché. */
function naviguer(event: KeyboardEvent<HTMLDivElement>) {
  if (!event.key.startsWith("Arrow")) return;
  const grille = event.currentTarget;
  const colonnes = getComputedStyle(grille).gridTemplateColumns.split(" ").length;
  const pas: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -colonnes, ArrowDown: colonnes };
  const boutons = Array.from(grille.querySelectorAll("button"));
  const index = boutons.indexOf(event.target as HTMLButtonElement);
  const prochain = boutons[index + (pas[event.key] ?? 0)];
  if (!prochain || index < 0) return;
  event.preventDefault();
  event.stopPropagation();
  prochain.focus();
}

/** Même tracé et mêmes échelles dans chaque miniature pour comparer les couleurs. */
function Apercu({ id }: { id: ThemeId }) {
  return (
    <svg data-axiom-swatch={id} aria-hidden="true" viewBox="0 0 108 40" preserveAspectRatio="none">
      <rect width="108" height="40" fill="var(--bg)" />
      <path d="M0 12h108M0 28h108M26 0v40M54 0v40M82 0v40" stroke="var(--grid)" />
      <path d="M0 34C20 34 24 19 42 23S65 28 81 17S101 18 108 10" stroke="var(--accent)" strokeWidth="1.6" fill="none" />
      <g stroke="var(--candle-up)">
        <path d="M6 19v15m16-21v14m8-19v14m24-5v15m8-18v13m16-17v13m8-20v13m16-12v14" />
        <path strokeWidth="4.5" d="M6 23v8m16-14v8m8-14v8m24 1v8m8-11v6m16-10v6m8-13v7m16-6v8" />
      </g>
      <g stroke="var(--candle-down)">
        <path d="M14 20v12m24-26v14m8-7v17m24-18v12m24-20v11" />
        <path strokeWidth="4.5" d="M14 22v6m24-18v7m8-1v10m24-11v6m24-14v6" />
      </g>
    </svg>
  );
}

export function ThemeSwitcher() {
  const { theme, previousTheme, preview, setTheme } = useStore(themeStore);
  const [filtre, filtrer] = useState<Filtre>("Tous");
  const visibles = THEMES.filter(id => correspond(id, filtre));

  return (
    <div className="axiom-appearance">
      <div className="theme-current">
        <span>{preview ? "Aperçu" : "Thème"} <strong>{THEME_LABEL[theme]}</strong></span>
        {previousTheme ? (
          <button type="button" onClick={() => {
            if (!visibles.includes(previousTheme)) filtrer("Tous");
            setTheme(previousTheme);
          }}>
            <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none"
              stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 2 2 6l4 4M2 6h8a4 4 0 0 1 0 8H8" />
            </svg>
            Revenir à {THEME_LABEL[previousTheme]}
          </button>
        ) : raccourci && (
          <span className="theme-shortcut">Thème suivant <kbd>{raccourci}</kbd></span>
        )}
      </div>
      <div className="theme-filters" role="group" aria-label="Filtrer les thèmes">
        {FILTRES.map(nom => (
          <button key={nom} type="button" aria-pressed={nom === filtre} onClick={() => filtrer(nom)}>
            {nom}
          </button>
        ))}
      </div>
      <div className="axiom-themes" role="group" aria-label="Thème" onKeyDown={naviguer}>
        {visibles.map(id => (
          <button key={id} type="button" aria-pressed={theme === id} onClick={() => setTheme(id)}>
            <Apercu id={id} />
            <span>{THEME_LABEL[id]}</span>
            {theme === id && (
              <svg className="theme-check" aria-hidden="true" viewBox="0 0 16 16" fill="none"
                stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m2.5 8 3.5 3.5 7-7" />
              </svg>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
