/**
 * SidebarSection — en-tête uniforme des panneaux de la colonne droite, repliable.
 *
 * Titre, séparateur, action optionnelle et badge sont communs à toutes les sections.
 *
 * REPLIABLE (accordéon) : avec `collapsible`, l'en-tête devient cliquable (chevron
 * ▼/▶) et les enfants sont DÉMONTÉS quand la section est repliée. La Watchlist reste
 * ouverte par défaut et occupe l'espace (`grow`) ; Dérivés / Macro / Comparer sont
 * repliés par défaut pour ne pas écraser les paires. Le slot `action` reste frère du
 * bouton de bascule (cliquer « rafraîchir » ne replie pas la section).
 *
 * ÉTAT CONTRÔLÉ : le pli/dépli vit dans `uiSectionsStore` (indexé par `title`), et non
 * plus dans un `useState` local — il devient ainsi PERSISTABLE (persist.ts) et capturé
 * par les workspaces, tout en restant piloté par clic. `defaultOpen` sert de repli tant
 * que la section n'a jamais été (dé)pliée manuellement.
 *
 * Tokens sémantiques uniquement (border/text-dim) => cohérent avec tous les thèmes.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { useStore } from "zustand";
import { uiSectionsStore } from "../store/ui-sections";
import "./watchlist.css";

interface SidebarSectionProps {
  /** Clé de persistance et titre par défaut. */
  title: string;
  /** Permet de traduire le titre sans perdre l'état des espaces enregistrés. */
  label?: string;
  /** Contenu optionnel aligné à droite de l'en-tête (badge, bouton…). Caché si replié. */
  action?: ReactNode;
  /** Corps de la section. */
  children: ReactNode;
  /**
   * true => la section grandit et défile quand OUVERTE (cas Watchlist : `min-h-0 flex-1`).
   * false (défaut) => la section épouse la hauteur de son contenu.
   */
  grow?: boolean;
  /** Section repliable (en-tête cliquable + chevron). Défaut false (en-tête statique). */
  collapsible?: boolean;
  /** Ouverte par défaut quand repliable. Défaut true. */
  defaultOpen?: boolean;
  /** Compteur/pastille affiché près du titre (ex. « 3 paires »). */
  badge?: ReactNode;
}

export function SidebarSection({
  title,
  label = title,
  action,
  children,
  grow = false,
  collapsible = false,
  defaultOpen = true,
  badge,
}: SidebarSectionProps) {
  // État de pli lu dans le store (clé = titre) ; retombe sur `defaultOpen` si jamais (dé)plié.
  const open = useStore(uiSectionsStore, (s) => s.open[title] ?? defaultOpen);
  const isOpen = !collapsible || open;
  const heading = useRef<HTMLButtonElement>(null);
  const targeted = useStore(uiSectionsStore, (s) => s.target === title);
  useEffect(() => {
    if (!targeted) return;
    const frame = requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "nearest" });
      uiSectionsStore.setState({ target: null });
    });
    return () => cancelAnimationFrame(frame);
  }, [targeted]);

  // Grandit pour remplir l'espace disponible si OUVERTE et `grow`, mais SANS jamais
  // passer sous son min-content (chrome + liste à hauteur minimale) : `flex-1` seul (pas
  // de `min-h-0`) garde ce plancher, donc le débordement part dans le scroll de l'aside
  // au lieu d'écraser la Watchlist à 0 ligne. Sinon la section épouse son contenu.
  const sectionClass = `axiom-side-section flex flex-col border-t border-border ${
    isOpen && grow ? "flex-1" : "shrink-0"
  }`;

  const titleNode = (
    <span className="axiom-side-title">
      <span>{label}</span>
      {badge != null && <span className="axiom-side-badge">{badge}</span>}
      {collapsible && (
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none"
          stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d={isOpen ? "m4 6 4 4 4-4" : "m6 4 4 4-4 4"} />
        </svg>
      )}
    </span>
  );

  return (
    <section className={sectionClass} data-panel={title}>
      <header className="axiom-side-heading">
        {collapsible ? (
          <button
            ref={heading}
            type="button"
            onClick={() => uiSectionsStore.getState().toggle(title, defaultOpen)}
            aria-label={label !== title ? `${title} · ${label}` : undefined}
            aria-expanded={isOpen}
            className="flex min-w-0 flex-1 items-center self-stretch text-left"
          >
            {titleNode}
          </button>
        ) : (
          titleNode
        )}
        {action != null && isOpen && <div className="flex items-center gap-1">{action}</div>}
      </header>
      {isOpen && children}
    </section>
  );
}
