import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useStore } from "zustand";
import { raccourciPour } from "../commands/hotkeys";
import { settingsUiStore } from "../store/settings-ui";
import { afficherCouleurs, themeStore } from "../store/theme";
import { THEMES, THEME_LABEL, themeClair, type ThemeId } from "../store/themeCatalog";
import { clePalette, COULEURS, lirePalette, variablesPalette, type Palette } from "../store/themePalette";
import { LIBELLES, normaliser, original, verifierPalette, type ErreurPalette, type Original } from "./themeValidation";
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
function Apercu({ id, palette }: { id: ThemeId; palette?: Partial<Palette> }) {
  return (
    <svg data-axiom-swatch={id} aria-hidden="true" viewBox="0 0 108 40" preserveAspectRatio="none"
      style={palette && variablesPalette(palette)}>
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

function Pinceau() {
  return (
    <svg className="theme-brush" aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none"
      stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 11 15 2.8a1.55 1.55 0 0 1 2.2 2.2L9 13m-2-2c-4-1-3 4-5 5.5 4 1 8 .2 7-3.5Z" />
    </svg>
  );
}

export function ThemeSwitcher() {
  const { theme, previousTheme, preview, setTheme } = useStore(themeStore);
  const reglages = useStore(settingsUiStore, s => s.open);
  const [edition, editer] = useState<{ id: ThemeId; base: Original } | null>(null);
  const nuancier = useRef<HTMLSpanElement>(null);
  const personnaliser = useRef<HTMLButtonElement>(null);
  const [filtre, filtrer] = useState<Filtre>("Tous");
  const visibles = THEMES.filter(id => correspond(id, filtre));

  // Les réglages restent montés hors écran. Les fermer ou changer de thème annule l'essai.
  useLayoutEffect(() => { editer(null); }, [reglages, theme]);

  if (edition?.id === theme) {
    return <Editeur {...edition} fermer={() => {
      editer(null);
      requestAnimationFrame(() => personnaliser.current?.focus());
    }} />;
  }

  return (
    <div className="axiom-appearance">
      <span ref={nuancier} hidden data-axiom-swatch={theme} />
      <div className="theme-current">
        <span>{preview ? "Aperçu" : "Thème"} <strong>{THEME_LABEL[theme]}</strong></span>
        <button className="theme-customize" ref={personnaliser} type="button"
          aria-label={"Personnaliser " + THEME_LABEL[theme]} onClick={() => {
            const style = getComputedStyle(nuancier.current!);
            const base = original(cle => style.getPropertyValue("--" + cle).trim().toLowerCase());
            editer({ id: theme, base });
          }}>
          <Pinceau /> Personnaliser
        </button>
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
        {visibles.map(id => {
          const palette = lirePalette(id);
          const perso = Object.keys(palette).length > 0;
          return (
            <button key={id} type="button" aria-pressed={theme === id} onClick={() => setTheme(id)}
              aria-description={perso ? "Palette personnalisée" : undefined}>
              <Apercu id={id} palette={perso ? palette : undefined} />
              {perso && <Pinceau />}
              <span>{THEME_LABEL[id]}</span>
              {theme === id && (
                <svg className="theme-check" aria-hidden="true" viewBox="0 0 16 16" fill="none"
                  stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m2.5 8 3.5 3.5 7-7" />
                </svg>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Editeur({ id, base, fermer }: { id: ThemeId; base: Original; fermer: () => void }) {
  const titre = useRef<HTMLHeadingElement>(null);
  const identifiant = useId();
  const [initial] = useState(() => lirePalette(id));
  const [champs, saisir] = useState(() => ({ ...base.couleurs, ...initial }));
  const [apercu, essayer] = useState(initial);
  const [erreur, invalider] = useState<ErreurPalette | null>(null);
  const [stockage, signaler] = useState("");
  const restaurer = useRef(false);
  const modifie = COULEURS.some(cle => apercu[cle] !== initial[cle]);

  useLayoutEffect(() => {
    titre.current?.focus({ preventScroll: true });
    titre.current?.closest("form")?.scrollIntoView({ block: "nearest" });
    return () => {
      if (restaurer.current && themeStore.getState().theme === id) afficherCouleurs(lirePalette(id));
    };
  }, [id]);

  function modifier(valeurs: Palette) {
    saisir(valeurs);
    signaler("");
    const choix = verifierPalette(base, valeurs);
    // Tant que la saisie est incomplète, garder le dernier aperçu lisible des deux côtés.
    if ("cle" in choix) return invalider(choix);
    invalider(null);
    essayer(choix);
    restaurer.current = true;
    afficherCouleurs(choix);
  }

  function enregistrer() {
    if (erreur || !modifie) return;
    try {
      if (Object.keys(apercu).length) localStorage.setItem(clePalette(id), JSON.stringify(apercu));
      else localStorage.removeItem(clePalette(id));
    } catch {
      signaler("Stockage local indisponible. Vos couleurs n’ont pas été enregistrées.");
      return;
    }
    restaurer.current = false;
    themeStore.getState().setTheme(id);
    fermer();
  }

  return (
    <form className="axiom-appearance theme-editor" role="group" aria-labelledby={identifiant}
      onSubmit={event => { event.preventDefault(); enregistrer(); }}
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        fermer();
      }}>
      <div className="theme-current">
        <h4 ref={titre} tabIndex={-1} id={identifiant}>Personnaliser {THEME_LABEL[id]}</h4>
        <button type="button" onClick={() => modifier(base.couleurs)}
          disabled={COULEURS.every(cle => normaliser(champs[cle]) === base.couleurs[cle])}>
          Couleurs d’origine
        </button>
      </div>
      <div className="theme-compare">
        <div><Apercu id={id} /><span>Original</span></div>
        <div><Apercu id={id} palette={apercu} /><span>Aperçu</span></div>
      </div>
      <div className="theme-fields">
        {COULEURS.map(cle => {
          const nom = LIBELLES[cle];
          const hex = normaliser(champs[cle]);
          const original = base.couleurs[cle];
          const changer = (valeur: string) => modifier({ ...champs, [cle]: valeur });
          return (
            <div key={cle} className="theme-field">
              <input type="color" value={hex || original} aria-label={"Choisir la couleur " + nom}
                onChange={event => changer(event.target.value)} />
              <label htmlFor={identifiant + cle}>{nom}</label>
              <input type="text" id={identifiant + cle} aria-label={nom + " en hexadécimal"}
                value={champs[cle]} onChange={event => changer(event.target.value)}
                onBlur={() => { if (hex && hex !== champs[cle]) saisir({ ...champs, [cle]: hex }); }}
                onFocus={event => event.currentTarget.select()} autoComplete="off" spellCheck={false}
                aria-invalid={erreur?.cle === cle} aria-describedby={erreur?.cle === cle ? identifiant + "-etat" : undefined} />
              <button type="button" title={"Rétablir " + nom} aria-label={"Rétablir " + nom}
                disabled={hex === original} onClick={() => changer(original)}>
                <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none"
                  stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2 2.5V7h4.5M2.5 6a5.7 5.7 0 1 1 .5 5" />
                </svg>
              </button>
            </div>
          );
        })}
      </div>
      <div className="theme-feedback" role="status" id={identifiant + "-etat"} data-error={!!(erreur || stockage)}>
        {erreur?.message || stockage || "Enregistrez vos couleurs pour les retrouver sur cet appareil."}
      </div>
      <div className="theme-actions">
        <button type="button" onClick={fermer}>Annuler</button>
        <button type="submit" disabled={!!erreur || !modifie}>Enregistrer</button>
      </div>
    </form>
  );
}
