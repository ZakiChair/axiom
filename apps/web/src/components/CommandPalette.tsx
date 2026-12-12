/**
 * CommandPalette — palette de commandes ⌘K.
 *
 * Ouverte par ⌘K/Ctrl+K (ou la touche « ? » pour l'aide), elle propose une ligne de
 * saisie unique façon Bloomberg : recherche fuzzy sur le registre de commandes, plus
 * une interprétation LIBRE de la saisie en navigation (« SOL 4H », « btcusdt »). La
 * commande de navigation synthétisée apparaît en tête des résultats, ou en fin de liste
 * quand une commande du registre matche mieux — mais elle n'est jamais supprimée.
 *
 * Navigation au clavier (flèches + Entrée), aperçu de la commande sélectionnée, et
 * historique des 20 dernières commandes (localStorage, clé dédiée). Un mode « aide »
 * affiche la table des raccourcis clavier. Basse fréquence : aucun re-render sur tick.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useStore } from "zustand";
import {
  paletteStore,
  construireRegistre,
  parseNavigation,
  commandeNavigation,
  rechercher,
  CATEGORIE_LABEL_LONG,
  type CategorieCommande,
  type Commande,
  type NavCommande,
} from "../commands/registry";
import { RACCOURCIS_AIDE, lignesMnemoniques } from "../commands/hotkeys";
import { URL_SIGNALER_PROBLEME } from "../lib/lienRetours";
import { PortailMobile } from "./ui";
import { useMobileLayout } from "../hooks/useMobileLayout";
import { TerminalIcon } from "./TerminalIcon";
import "./catalogues.css";

/** Entrée d'historique persistée (id de commande + texte de saisie pour rejouer la navigation). */
interface EntreeHistorique {
  id: string;
  libelle: string;
  texte: string;
}

/** Élément affiché : commande + texte de saisie associé (pour l'historique). */
export interface Item {
  cmd: Commande;
  texte: string;
}

/** Clé localStorage de l'historique (distincte des autres clés axiom:*). */
const CLE_HISTO = "axiom:paletteHistory:v1";
/** Nombre maximum d'entrées d'historique conservées. */
const MAX_HISTO = 20;

/**
 * Décide si la navigation doit être proéminente (en tête de la palette).
 * La navigation prend la tête si :
 *  - La saisie contient un timeframe explicite (« SOL 4H »)
 *  - La saisie a plusieurs tokens (« SOL 4H »), sauf si elle est en entier un mot-clé d'une
 *    commande (« dominance stablecoins ») : Entrée ouvrait sinon la paire DOMINANCE
 *  - Aucune commande du registre ne matche la saisie (utilisateur cherche à naviguer)
 * Sinon, la commande (si trouvée) prend la tête.
 */
export function devraitAvoirNavProeminent(
  requete: string,
  nav: NavCommande | null,
  registre: readonly Commande[],
): boolean {
  const q = requete.trim();
  if (nav === null) return false;

  // Navigation explicite : timeframe → proéminente.
  if (nav.timeframe !== undefined) return true;

  // Saisie entière = mot-clé d'une commande → la commande garde la tête.
  if (registre.some((c) => c.motsCles.includes(q.toLowerCase()))) return false;

  // Plusieurs tokens → proéminente (complexe, probablement une navigation).
  const tokens = q.split(/\s+/).filter((t) => t.length > 0);
  if (tokens.length > 1) return true;

  // Aucune commande ne matche → proéminente (utilisateur navigant).
  if (rechercher(registre, q).length === 0) return true;

  // Sinon, la commande prend la tête.
  return false;
}

/**
 * Construit la liste affichée pour une requête NON vide : résultats fuzzy du registre
 * plus la commande de navigation synthétisée. PURE (extraite du useMemo pour être
 * testable avec le registre RÉEL — pas de jsdom dans apps/web).
 */
export function construireItemsRecherche(requete: string, registre: readonly Commande[]): Item[] {
  // La recherche et la priorité de navigation doivent lire la même commande,
  // même après un collage contenant des espaces multiples ou insécables.
  const q = requete.trim().replace(/\s+/g, " ");
  const base: Item[] = rechercher(registre, q).map((cmd) => ({ cmd, texte: "" }));
  const nav = parseNavigation(q);
  if (nav === null) return base;
  // La navigation n'est JAMAIS supprimée : proéminente en tête, sinon RÉTROGRADÉE en
  // fin de liste. L'omettre privait « ETH » (qui matche 6 commandes en fuzzy) de
  // « Changer la paire », et Entrée basculait un indicateur.
  const itemNav: Item = { cmd: commandeNavigation(nav), texte: q };
  return devraitAvoirNavProeminent(q, nav, registre) ? [itemNav, ...base] : [...base, itemNav];
}

/** Garde de type d'une entrée d'historique restaurée. */
function estEntree(x: unknown): x is EntreeHistorique {
  if (typeof x !== "object" || x === null) return false;
  const o = x as Record<string, unknown>;
  return typeof o.id === "string" && typeof o.libelle === "string" && typeof o.texte === "string";
}

/** Lecture tolérante de l'historique (localStorage indisponible / JSON corrompu => []). */
function lireHistorique(): EntreeHistorique[] {
  try {
    const raw = localStorage.getItem(CLE_HISTO);
    if (raw === null) return [];
    const v: unknown = JSON.parse(raw);
    if (Array.isArray(v)) return v.filter(estEntree).slice(0, MAX_HISTO);
  } catch {
    /* best-effort */
  }
  return [];
}

const categories = {
  toutes: "Toutes",
  panneau: "Panneaux",
  indicateur: "Indicateurs",
  action: "Actions",
  theme: "Thèmes",
  timeframe: "Unités",
  navigation: "Navigation",
} satisfies Record<CategorieCommande | "toutes", string>;

export function CommandPalette() {
  const mobile = useMobileLayout();
  const ouvert = useStore(paletteStore, (s) => s.ouvert);
  const mode = useStore(paletteStore, (s) => s.mode);
  const fermer = useStore(paletteStore, (s) => s.fermer);

  // Reconstruit à chaque OUVERTURE : les jeux d'indicateurs nommés sont dynamiques,
  // un registre mémoïsé une fois pour toutes ne les aurait jamais vus. Fréquence
  // basse (une ouverture de palette), coût négligeable.
  const registre = useMemo(() => construireRegistre(), [ouvert]);
  const [requete, setRequete] = useState("");
  const [indexSel, setIndexSel] = useState(0);
  const [filtre, setFiltre] = useState("");
  const [historique, setHistorique] = useState<EntreeHistorique[]>(() => lireHistorique());

  const inputRef = useRef<HTMLInputElement>(null);
  const listeRef = useRef<HTMLDivElement>(null);
  const aideRef = useRef<HTMLDivElement>(null);

  // L'historique propose uniquement les commandes qui existent encore.
  const recentes = useMemo(() => {
    const items: Item[] = [];
    for (const e of historique) {
      if (e.id === "nav") {
        const nav = parseNavigation(e.texte);
        if (nav !== null) items.push({ cmd: commandeNavigation(nav), texte: e.texte });
      } else {
        const cmd = registre.find((c) => c.id === e.id);
        if (cmd !== undefined) items.push({ cmd, texte: e.texte });
      }
    }
    return items;
  }, [historique, registre]);

  // À la première frappe on quitte les commandes récentes pour chercher dans tout le registre.
  const avecHistorique = !requete.trim() && recentes.length > 0;
  const categorie = filtre || (avecHistorique ? "recentes" : "toutes");
  const options = Object.entries(avecHistorique ? { recentes: "Récentes", ...categories } : categories);
  const items = useMemo<Item[]>(() => {
    if (categorie === "recentes") return recentes;
    const q = requete.trim();
    const liste = q ? construireItemsRecherche(q, registre) : registre.map((cmd) => ({ cmd, texte: "" }));
    return categorie === "toutes" ? liste : liste.filter(({ cmd }) => cmd.categorie === categorie);
  }, [requete, registre, categorie, recentes]);

  const choisir = (valeur: string) => {
    setFiltre(valeur === "recentes" ? "" : valeur);
    if (!mobile) inputRef.current?.focus();
  };

  // Ouverture : recharge l'historique, remet la saisie à zéro, focalise le champ.
  useEffect(() => {
    if (!ouvert) return;
    setHistorique(lireHistorique());
    setRequete("");
    setFiltre("");
    setIndexSel(0);
    const origine = document.activeElement;
    return () => {
      // L'action peut avoir ouvert une autre surface avec son propre focus.
      if (document.activeElement === document.body && origine instanceof HTMLElement) origine.focus();
    };
  }, [ouvert]);

  useEffect(() => {
    if (ouvert) (mode === "aide" ? aideRef : inputRef).current?.focus();
  }, [ouvert, mode]);

  // Toute évolution de la liste réinitialise la sélection en tête.
  useEffect(() => {
    setIndexSel(0);
  }, [requete, categorie]);

  // Fait défiler l'élément sélectionné dans la vue.
  useEffect(() => {
    const el = listeRef.current?.querySelector<HTMLElement>(`[data-idx="${indexSel}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [indexSel, items, mode]);

  // Échap ferme (couvre le mode aide, sans champ focalisé).
  useEffect(() => {
    if (!ouvert) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        fermer();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ouvert, fermer]);

  if (!ouvert) return null;

  /** Exécute une commande, la journalise dans l'historique, ferme la palette. */
  const executer = (item: Item): void => {
    item.cmd.action();
    const entree: EntreeHistorique = { id: item.cmd.id, libelle: item.cmd.libelle, texte: item.texte };
    setHistorique((prev) => {
      const filtre = prev.filter((x) => !(x.id === entree.id && x.texte === entree.texte));
      const suivant = [entree, ...filtre].slice(0, MAX_HISTO);
      try {
        localStorage.setItem(CLE_HISTO, JSON.stringify(suivant));
      } catch {
        /* best-effort */
      }
      return suivant;
    });
    fermer();
  };

  const onKeyDownInput = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing || !items.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setIndexSel((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIndexSel((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const it = items[indexSel];
      if (it !== undefined) executer(it);
    }
  };

  const selection = items[indexSel];
  const titre = mode === "aide" ? "Aide des raccourcis" : "Palette de commandes";
  const retour = <button type="button" onClick={fermer} aria-label="Fermer les commandes"
    className="palette-fermer" title="Fermer (Échap)">×</button>;

  function garderFocus(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab" || e.defaultPrevented) return;
    const controles = e.currentTarget.querySelectorAll<HTMLElement>('input, select, button:not([role="option"]), a[href], [tabindex="0"]');
    const debut = controles[0], fin = controles[controles.length - 1];
    if ((e.shiftKey && e.target === debut) || (!e.shiftKey && e.target === fin)) {
      e.preventDefault();
      (e.shiftKey ? fin : debut)?.focus();
    }
  }

  return (
    <PortailMobile fermer={fermer}>
      <div className="axiom-palette fixed inset-0 z-[60] flex items-start justify-center bg-black/60 backdrop-blur-sm"
        onMouseDown={fermer}>
        <div className="axiom-palette-dialog" role="dialog" aria-modal="true" aria-label={titre}
          onMouseDown={(e) => e.stopPropagation()} onKeyDown={garderFocus}>
          {mode === "aide" ? (
            <>
              <div className="catalogue-recherche">
                <strong className="flex-1 text-text">Raccourcis clavier</strong>
                <button type="button" className="text-accent" onClick={() => paletteStore.getState().ouvrir("commandes")}>
                  Commandes
                </button>
                {retour}
              </div>
              <div className="palette-aide" ref={aideRef} tabIndex={0} role="region" aria-label="Raccourcis clavier">
                {[...RACCOURCIS_AIDE, ...lignesMnemoniques(registre)].map((r) => (
                  <div key={r.description}>
                    <kbd className="palette-touche">{r.touche}</kbd>
                    <span>{r.description}</span>
                  </div>
                ))}
              </div>
              <div className="catalogue-aide">
                <a href={URL_SIGNALER_PROBLEME} target="_blank" rel="noopener noreferrer"
                  className="mr-auto text-accent hover:underline">Signaler un problème</a>
                <span><kbd>Échap</kbd> Fermer</span>
              </div>
            </>
          ) : (
            <>
              <div className="catalogue-recherche">
                <TerminalIcon name="search" size={20} />
                <input
                  ref={inputRef}
                  value={requete}
                  onChange={(e) => setRequete(e.target.value)}
                  onKeyDown={onKeyDownInput}
                  placeholder={mobile ? "Commande…" : "Commande — SOL 4H, RSI, DES…"}
                  spellCheck={false}
                  autoComplete="off"
                  aria-label="Saisie de commande"
                  aria-autocomplete="list"
                  aria-controls="palette-resultats"
                  aria-activedescendant={selection ? `palette-item-${indexSel}` : undefined}
                />
                <span role="status">{items.length} <span>résultat{items.length > 1 ? "s" : ""}</span></span>
                <button type="button" className="palette-aide-bouton" title="Raccourcis clavier"
                  aria-label="Aide des raccourcis" onClick={() => paletteStore.getState().ouvrir("aide")}>?</button>
                {retour}
              </div>
              <div className="palette-filtres" role="group" aria-label="Filtrer les commandes">
                {mobile ? (
                  <select aria-label="Catégorie des commandes" value={categorie} onChange={(e) => choisir(e.target.value)}>
                    {options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                ) : options.map(([id, label]) => (
                  <button key={id} type="button" aria-pressed={categorie === id}
                    onClick={() => choisir(id)}>{label}</button>
                ))}
              </div>
              <div ref={listeRef} role="listbox" id="palette-resultats" aria-label="Commandes" className="palette-liste">
                {!items.length && <p className="catalogue-vide">Aucune commande. Essayez « RSI », « SOL 4H » ou « DES ».</p>}
                {items.map((it, i) => (
                  <button
                    key={`${it.cmd.id}:${it.texte}:${i}`}
                    id={`palette-item-${i}`}
                    data-idx={i}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={i === indexSel}
                    onPointerMove={(e) => { if (e.pointerType === "mouse") setIndexSel(i); }}
                    onClick={() => executer(it)}
                  >
                    <span className="palette-code">
                      {it.cmd.id === "nav" ? "→" : it.cmd.mnemonique ?? ""}
                    </span>
                    <span>{it.cmd.libelle}</span>
                    <span className="axiom-palette-categorie">{CATEGORIE_LABEL_LONG[it.cmd.categorie]}</span>
                  </button>
                ))}
              </div>
              <div className="catalogue-aide">
                <span className="palette-apercu">{selection?.cmd.apercu}</span>
                <span className="axiom-palette-raccourcis"><kbd>↑</kbd><kbd>↓</kbd> Parcourir</span>
                <span className="axiom-palette-raccourcis"><kbd>Entrée</kbd> Exécuter</span>
              </div>
            </>
          )}
        </div>
      </div>
    </PortailMobile>
  );
}
