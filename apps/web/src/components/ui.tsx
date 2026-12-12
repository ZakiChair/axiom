/**
 * Primitives d'interface partagées entre fenêtres — le standard visuel AXIOM.
 *
 * Chaque primitive consacre le pattern DOMINANT relevé par l'audit d'uniformité
 * (2026-07-09) et remplace des copies locales (tuile de stat ×2, trio
 * Chargement/Indisponible/SansCle de FundWindow, badges ×3, onglets ×N…).
 * Uniquement du MARKUP : aucune logique, aucun état — les comportements restent
 * dans les fenêtres (testables sans DOM, contrat vitest node du repo).
 *
 * Couleurs exclusivement via les tokens sémantiques (bg-bg, text-text-dim,
 * border-down/40…) : tout suit le thème courant sans travail supplémentaire.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useMobileLayout } from "../hooks/useMobileLayout";
import "../mobile-surfaces.css";
import {
  LABEL_NIVEAU,
  type MetaFiabilite,
  type NiveauFiabilite,
} from "../lib/fiabilite";
import { formatAge, VALEUR_ABSENTE } from "../lib/format";
import {
  type Referentiel,
  texteRef,
  estExtreme,
} from "../lib/referentiel";

/** Les menus quittent les barres défilantes sur téléphone. Le viewport visuel
 * garde les contrôles accessibles quand le clavier logiciel occupe l'écran. */
export function PortailMobile({ children, fermer, actif = true, retourFocus, focusInitial, portailPermanent = false }: { children: ReactNode; fermer: () => void; actif?: boolean; retourFocus?: React.RefObject<HTMLElement>; focusInitial?: React.RefObject<HTMLElement>; portailPermanent?: boolean }) {
  const modeMobile = useMobileLayout();
  const mobile = modeMobile && actif;
  const ref = useRef<HTMLDivElement>(null);
  const actifRef = useRef(actif);
  actifRef.current = actif;
  const fermerRef = useRef(fermer);
  fermerRef.current = fermer;
  useEffect(() => {
    if (!mobile) return;
    const conteneur = ref.current;
    const precedent = retourFocus?.current ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const viewport = window.visualViewport;
    const ajuster = () => {
      if (!conteneur) return;
      conteneur.style.top = `${viewport?.offsetTop ?? 0}px`;
      conteneur.style.left = `${viewport?.offsetLeft ?? 0}px`;
      conteneur.style.width = `${viewport?.width ?? window.innerWidth}px`;
      conteneur.style.height = `${viewport?.height ?? window.innerHeight}px`;
    };
    ajuster();
    viewport?.addEventListener("resize", ajuster);
    viewport?.addEventListener("scroll", ajuster);
    window.addEventListener("resize", ajuster);
    const touches = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        fermerRef.current();
      }
      if (event.key !== "Tab") return;
      const controles = Array.from(conteneur?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]') ?? [])
        .filter((element) => element.getClientRects().length > 0);
      const premier = controles[0], dernier = controles.at(-1);
      if (!premier || !dernier) return;
      if (event.shiftKey && (document.activeElement === premier || !conteneur?.contains(document.activeElement))) {
        event.preventDefault(); dernier.focus();
      } else if (!event.shiftKey && (document.activeElement === dernier || !conteneur?.contains(document.activeElement))) {
        event.preventDefault(); premier.focus();
      }
    };
    conteneur?.addEventListener("keydown", touches);
    // Seule une recherche explicitement ouverte demande le clavier. Les menus
    // ordinaires focalisent leur fermeture, y compris au remontage d'effet StrictMode.
    if (focusInitial?.current) focusInitial.current.focus();
    else if (!conteneur?.contains(document.activeElement)) conteneur?.querySelector<HTMLButtonElement>(".axiom-fermer-mobile button")?.focus();
    return () => {
      viewport?.removeEventListener("resize", ajuster);
      viewport?.removeEventListener("scroll", ajuster);
      window.removeEventListener("resize", ajuster);
      conteneur?.removeEventListener("keydown", touches);
      if (portailPermanent) {
        for (const propriete of ["top", "left", "width", "height"]) conteneur?.style.removeProperty(propriete);
      }
      // Un changement de largeur ne ferme pas les Réglages : le champ en cours
      // conserve son focus, en plus de son brouillon et de son parent React.
      const toujoursOuvert = portailPermanent && actifRef.current && conteneur?.isConnected;
      if (!toujoursOuvert && (document.activeElement === document.body || conteneur?.contains(document.activeElement))) precedent?.focus();
    };
  }, [mobile, retourFocus, focusInitial, portailPermanent]);
  // Fermer un panneau permanent (Réglages) ne change pas son parent React : les
  // brouillons restent en mémoire, y compris en passant du téléphone au bureau.
  return (modeMobile || portailPermanent) && typeof document !== "undefined" ? createPortal(<div ref={ref} hidden={modeMobile && !actif} className={modeMobile ? "axiom-mobile axiom-mobile-menu-root" : undefined}>
    {modeMobile && <div className="absolute inset-0 bg-black/60" onClick={fermer} aria-hidden="true" />}
    {children}
  </div>, document.body) : <>{children}</>;
}

export function EnteteMenuMobile({ titre, fermer }: { titre: string; fermer: () => void }) {
  return <div className="axiom-fermer-mobile items-center justify-between gap-2 border-b border-border px-3 py-2">
    <span className="text-sm font-semibold text-text">{titre}</span>
    <button type="button" onClick={fermer} aria-label={`Fermer ${titre}`} className="rounded border border-border px-3 py-2 text-sm text-text">Fermer</button>
  </div>;
}

/** Classes du bouton secondaire standard (recalculer, exporter, choisir…). */
export const BTN_SECONDAIRE =
  "rounded border border-border bg-bg px-2 py-1 text-[11px] text-text-dim transition hover:text-text";

/**
 * Largeur de la colonne MNÉMONIQUE, partagée par les trois surfaces qui l'affichent :
 * menu Fonctions, en-tête de fenêtre et palette de commandes. Elles utilisaient trois
 * largeurs différentes (`w-12` / `w-14` / `w-24`) pour le même token, et 48 px
 * tronquaient les mnémoniques de six caractères — CBPREM, NETLIQ, REPLAY.
 */
export const LARGEUR_MNEMONIQUE = "w-16";

/**
 * Classes de champ standard (Input/Select) — UNE seule apparence, UN seul focus
 * (l'audit 2026-07-29 relevait 5 traitements de focus, 2 rayons, 3 tailles).
 */
export const CLASSES_CHAMP =
  "min-w-0 max-w-full rounded-md border border-border bg-bg px-2 py-1 text-[11px] text-text placeholder:text-text-dim " +
  "focus:border-accent/60 focus:outline-none focus:ring-1 focus:ring-accent " +
  "disabled:cursor-not-allowed disabled:opacity-50";

/** Champ texte/nombre standard. `className` s'AJOUTE (largeur, flex…) sans remplacer. */
export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${CLASSES_CHAMP} ${className ?? ""}`} />;
}

/** Liste déroulante native standard — même gabarit que Input. */
export function Select({ className, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${CLASSES_CHAMP} ${className ?? ""}`} />;
}

/** Variantes de bouton standard — l'audit relevait 3 langages d'action primaire. */
export type VarianteBouton = "primaire" | "secondaire" | "danger";

export const CLASSES_BOUTON: Record<VarianteBouton, string> = {
  /** Action principale d'une fenêtre (lancer un run, construire…) — standard CAP. */
  primaire:
    "rounded border border-accent/60 bg-accent/10 px-3 py-1.5 text-[11px] font-medium text-accent " +
    "transition hover:bg-accent/20 disabled:cursor-not-allowed disabled:opacity-40",
  /** Action secondaire (recalculer, exporter, choisir…) — reprend BTN_SECONDAIRE. */
  secondaire: BTN_SECONDAIRE,
  /** Action d'interruption/suppression (annuler un run, retirer…). */
  danger:
    "rounded border border-border bg-bg px-2 py-1 text-[11px] text-text-dim transition hover:text-down " +
    "disabled:cursor-not-allowed disabled:opacity-40",
};

/** Bouton standard. `variante` par défaut : secondaire. `type` par défaut : button. */
export function Bouton({
  variante = "secondaire",
  className,
  type = "button",
  ...props
}: { variante?: VarianteBouton } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...props} type={type} className={`${CLASSES_BOUTON[variante]} ${className ?? ""}`} />;
}

/**
 * Bouton-bascule standard (état ON/OFF) : actif = bordure/texte accent + « ● »
 * (langage LIQ, consacré — remplace ON/OFF textuel et opacity-60).
 */
export function BoutonBascule({
  actif,
  className,
  children,
  ...props
}: { actif: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      type="button"
      aria-pressed={actif}
      className={`rounded border px-2 py-1 text-[11px] font-medium transition ${
        actif ? "border-accent bg-bg text-accent" : "border-border bg-bg text-text-dim hover:text-text"
      } ${className ?? ""}`}
    >
      {actif ? "● " : ""}
      {children}
    </button>
  );
}

/** Action « rafraîchir » standard : glyphe ↻, TOUJOURS dans le slot actions de l'en-tête. */
export function BoutonRafraichir({
  onClick,
  libelle = "Rafraîchir",
  disabled,
  title,
}: {
  onClick: () => void;
  libelle?: string;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <Bouton onClick={onClick} disabled={disabled} title={title ?? libelle}>
      ↻ {libelle}
    </Bouton>
  );
}

/**
 * Calcule l'index de l'élément à focaliser lors d'une navigation clavier « roving »
 * dans un menu de `nb` éléments, depuis l'index `courant` (-1 = aucun focus).
 * ↑/↓ bouclent aux extrémités ; Home/End sautent aux bords. Fonction PURE (le
 * MenuDeroulant est ainsi testable sans DOM — convention vitest node du repo).
 */
export function indexRoving(
  nb: number,
  courant: number,
  touche: "ArrowDown" | "ArrowUp" | "Home" | "End",
): number {
  if (nb <= 0) return -1;
  switch (touche) {
    case "ArrowDown":
      return courant < 0 ? 0 : (courant + 1) % nb;
    case "ArrowUp":
      return courant < 0 ? nb - 1 : (courant - 1 + nb) % nb;
    case "Home":
      return 0;
    case "End":
      return nb - 1;
  }
}

/** Classes du panneau de MenuDeroulant (pure — testable sans DOM). */
export function classesPanneauMenu(align: "left" | "right", direction: "bas" | "haut"): string {
  const h = align === "right" ? "right-0" : "left-0";
  const v = direction === "haut" ? "bottom-full mb-1" : "mt-1";
  return `absolute ${h} z-50 ${v} max-h-[70vh] overflow-y-auto rounded border border-border bg-surface p-1 shadow-xl`;
}

/**
 * Menu déroulant contrôlé et unifié de la Toolbar (remplace les copies locales
 * divergentes relevées par l'audit). Comportements standard : ouverture au clic,
 * fermeture sur Échap, clic extérieur (mousedown document) et sélection (via
 * `fermer`), navigation clavier ↑/↓/Home/End en focus roving sur les
 * [role=menuitem], panneau borné `max-h-[70vh]` scrollable (corrige le
 * débordement du menu Fonctions hors écran sur laptop). AUCUNE dépendance :
 * positionnement absolu simple sous le déclencheur, comme les menus d'origine.
 *
 * Le déclencheur (bouton + chevron ▾) est rendu par la primitive pour un rendu
 * uniforme ; `declencheur` en fournit uniquement le libellé. Le contenu métier
 * passe par un render-prop recevant `fermer`, à appeler après une sélection.
 */
export function MenuDeroulant({
  controle,
  declencheur,
  titre,
  ariaLabel,
  align = "left",
  classePanneau = "w-60",
  declencheurClasse = "flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-xs text-text hover:border-text-dim",
  chevron = true,
  direction = "bas",
  children,
}: {
  /** Facultatif quand la palette pilote aussi ce menu. */
  controle?: [boolean, (ouvert: boolean) => void];
  /** Contenu du bouton déclencheur (libellé) — le chevron ▾ est ajouté par la primitive. */
  declencheur: ReactNode;
  /** Infobulle (attribut `title`) du bouton déclencheur. */
  titre?: string;
  /** Nom accessible du déclencheur — requis quand `declencheur` est une icône seule (⚙). */
  ariaLabel?: string;
  /** Bord d'alignement du panneau sous le déclencheur. */
  align?: "left" | "right";
  /** Classe de largeur du panneau (défaut `w-60`). */
  classePanneau?: string;
  /** Classes du bouton déclencheur (défaut : bouton bordé standard). */
  declencheurClasse?: string;
  /** Affiche le chevron ▾ (désactivable pour un déclencheur-icône). */
  chevron?: boolean;
  /** Bord vertical d'ouverture du panneau — "haut" pour un déclencheur en bas de fenêtre. */
  direction?: "bas" | "haut";
  children: (fermer: () => void) => ReactNode;
}) {
  const local = useState(false);
  const [ouvert, setOuvert] = controle ?? local;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const declencheurRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const fermer = () => setOuvert(false);

  // Fermeture globale (quel que soit le focus) : clic extérieur (mousedown document)
  // et touche Échap — Échap rend le focus au déclencheur. À l'ouverture, le focus entre dans
  // le panneau (Safari/Firefox ne le donnent pas au bouton cliqué) ; une flèche reçue quand le
  // focus n'est nulle part (body) y ramène — jamais volée à un champ ou à un autre bouton.
  useEffect(() => {
    if (!ouvert) return;
    const actifs = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? []);
    // Respecter la recherche déjà focalisée, y compris à la réouverture d'un menu chargé à la demande.
    if (!menuRef.current?.contains(document.activeElement)) (actifs()[0] ?? menuRef.current)?.focus();
    const surClicExterieur = (e: MouseEvent) => {
      if (!wrapperRef.current?.contains(e.target as Node) && !menuRef.current?.contains(e.target as Node)) setOuvert(false);
    };
    const surEchap = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault(); // traitée ici : le raccourci global ne réduit pas la fenêtre focalisée
        setOuvert(false);
        declencheurRef.current?.focus();
      } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.defaultPrevented
        && (document.activeElement === null || document.activeElement === document.body)) {
        e.preventDefault();
        const items = actifs();
        (e.key === "ArrowDown" ? items[0] : items.at(-1))?.focus();
      }
    };
    document.addEventListener("pointerdown", surClicExterieur);
    document.addEventListener("keydown", surEchap);
    return () => {
      document.removeEventListener("pointerdown", surClicExterieur);
      document.removeEventListener("keydown", surEchap);
    };
  }, [ouvert]);

  // Navigation clavier ↑/↓/Home/End en focus roving sur les [role=menuitem] du panneau.
  const surTouche = (e: React.KeyboardEvent) => {
    if (!ouvert) return;
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const menu = menuRef.current;
    if (!menu) return;
    if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'));
    // Certains panneaux contiennent des contrôles natifs. Les flèches doivent y
    // déplacer le focus, pas changer le marché derrière le menu.
    if (items.length === 0) items.push(...menu.querySelectorAll<HTMLElement>("button:enabled, select:enabled"));
    if (items.length === 0) return;
    e.preventDefault();
    const courant = items.findIndex((el) => el === document.activeElement);
    items[indexRoving(items.length, courant, e.key)]?.focus();
  };

  return (
    <div
      className="relative"
      ref={wrapperRef}
      onKeyDown={surTouche}
      onBlur={(e) => {
        // Focus parti vers un autre élément (Tab, « / ») : le menu se ferme, et ↓ retrouve son
        // sens global sans menu fantôme. Focus perdu vers nulle part (clic Safari) : il reste.
        if (ouvert && e.relatedTarget !== null && !wrapperRef.current?.contains(e.relatedTarget as Node) && !menuRef.current?.contains(e.relatedTarget as Node)) setOuvert(false);
      }}
    >
      <button
        type="button"
        ref={declencheurRef}
        onClick={() => setOuvert(!ouvert)}
        aria-haspopup="menu"
        aria-expanded={ouvert}
        aria-label={ariaLabel}
        title={titre}
        className={declencheurClasse}
      >
        {declencheur}
        {chevron && <span aria-hidden className="text-[9px] text-text-dim">▾</span>}
      </button>

      {ouvert && (
        <PortailMobile fermer={fermer}>
        <div
          role="menu"
          tabIndex={-1}
          ref={menuRef}
          className={`axiom-menu-mobile ${classesPanneauMenu(align, direction)} ${classePanneau}`}
        >
          <EnteteMenuMobile titre={ariaLabel ?? titre ?? "Menu"} fermer={fermer} />
          {children(fermer)}
        </div>
        </PortailMobile>
      )}
    </div>
  );
}

/**
 * En-tête interne standard d'une fenêtre flottante : titre en capitales
 * espacées + sous-titre discret, actions éventuelles à droite (7/7 fenêtres
 * du groupe marché suivaient déjà exactement ce markup).
 */
export function EnTeteFenetre({
  titre,
  sousTitre,
  actions,
  mnemo,
}: {
  titre: string;
  sousTitre?: ReactNode;
  actions?: ReactNode;
  /** Mnémonique ⌘K de la fenêtre — affiché « MNEMO · Titre » (convention terminal, revue v2). */
  mnemo?: string;
}) {
  return (
    <header className="axiom-entete-fenetre flex shrink-0 items-start justify-between gap-3 border-b border-border px-4 py-3">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-text">
          {mnemo !== undefined && (
            <>
              <span className="text-accent">{mnemo}</span>
              <span className="text-text-dim"> · </span>
            </>
          )}
          {titre}
        </h2>
        {sousTitre !== undefined && <p className="mt-0.5 text-[11px] text-text-dim">{sousTitre}</p>}
      </div>
      {actions !== undefined && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}

/** État de chargement standard : textuel, centré, discret (pas de spinner). */
export function Chargement({ libelle = "Chargement…" }: { libelle?: string }) {
  return <div className="px-1 py-6 text-center text-[11px] text-text-dim">{libelle}</div>;
}

/** Bloc d'erreur standard : bordure « down » adoucie, texte compact, sans retry. */
export function ErreurBloc({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-md border border-down/40 px-3 py-2 text-[11px] text-down">
      {children}
    </div>
  );
}

/** État vide/indisponible explicite (« convention d'honnêteté » : jamais de panneau muet). */
export function Vide({ children }: { children: ReactNode }) {
  return (
    <div className="rounded border border-border bg-bg px-3 py-4 text-center text-[11px] text-text-dim">
      {children}
    </div>
  );
}

export function Unusable({ raison }: { raison: ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded border border-down/40 bg-bg px-3 py-2 text-[11px]">
      <span className="shrink-0 font-semibold tracking-wide text-down">UNUSABLE</span>
      <span className="min-w-0 text-text-dim">{raison}</span>
    </div>
  );
}

/**
 * Section dépendant d'une clé API non configurée : message + lien vers les
 * Réglages (généralisation d'IndisponibleSansCle de FundWindow).
 */
export function SansCle({
  message,
  onOuvrirReglages,
}: {
  message: string;
  onOuvrirReglages: () => void;
}) {
  return (
    <div className="rounded border border-border bg-bg px-3 py-4 text-center text-[11px] text-text-dim">
      <p>{message}</p>
      <button type="button" onClick={onOuvrirReglages} className="mt-2 text-accent hover:underline">
        Ouvrir les réglages ⚙
      </button>
    </div>
  );
}

/**
 * Tuile de statistique STANDARD — fusionne les 4 variantes locales relevées par
 * l'audit (tuile de stat partagée, StatCard/StatMC de BT, Widget de CHAIN).
 */
export function TuileStat({
  label,
  valeur,
  disposition = "empilee",
  ton,
  couleur,
  title,
  badge,
  extra,
  pied,
}: {
  label: string;
  valeur: string;
  disposition?: "inline" | "empilee";
  ton?: "up" | "down";
  couleur?: string;
  title?: string;
  badge?: ReactNode;
  extra?: ReactNode;
  pied?: ReactNode;
}) {
  const classeTon = ton === "up" ? "text-up" : ton === "down" ? "text-down" : "text-text";
  const styleCouleur = couleur !== undefined ? { color: couleur } : undefined;
  if (disposition === "inline") {
    return (
      <div
        title={title}
        className="axiom-tuile-stat flex items-baseline justify-between gap-3 rounded-md border border-border bg-bg px-3 py-2"
      >
        {/* min-w-0 + flex-wrap : un libellé long accompagné d'un badge se replie au
            lieu de pousser la valeur hors de la tuile (backlog lot A). */}
        <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-text-dim">
          {label}
          {badge}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {extra}
          <span className={`tabular-nums text-sm font-medium ${classeTon}`} style={styleCouleur}>
            {valeur}
          </span>
        </span>
      </div>
    );
  }
  return (
    <div title={title} className="axiom-tuile-stat flex flex-col gap-1 rounded-md border border-border bg-bg px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[10px] uppercase tracking-wider text-text-dim">{label}</span>
        {badge !== undefined && <span className="flex shrink-0 items-center gap-1">{badge}</span>}
      </div>
      <div className="flex items-end justify-between gap-2">
        <span className={`tabular-nums text-sm font-medium ${classeTon}`} style={styleCouleur}>
          {valeur}
        </span>
        {extra}
      </div>
      {pied !== undefined && (
        <div className="flex items-center justify-between gap-2 text-[10px] text-text-dim">{pied}</div>
      )}
    </div>
  );
}

/** Tons disponibles pour la pastille Badge (tokens sémantiques uniquement). */
export type TonBadge = "neutre" | "up" | "down" | "accent" | "warn";

const TONS_BADGE: Record<TonBadge, string> = {
  neutre: "border-border text-text-dim",
  up: "border-up text-up",
  down: "border-down text-down",
  accent: "border-accent text-accent",
  warn: "border-warn text-warn",
};

/** Pastille d'état standard (ex-StatusBadge des Réglages, généralisée). */
export function Badge({
  children,
  ton = "neutre",
  title,
}: {
  children: ReactNode;
  ton?: TonBadge;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={`axiom-badge shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${TONS_BADGE[ton]}`}
    >
      {children}
    </span>
  );
}

/** Orientation d'un référentiel : quelle queue de distribution est « chaude » (warn). */
export type SensRef = "hausse-chaud" | "hausse-froid";

/** Ton du RefBadge — pur, testé. Les DEUX queues sont signalées : celle que `sens`
 * désigne en `warn` (tension), l'autre en `accent` (compression) — jamais en neutre. */
export function tonRef(refe: Referentiel, sens?: SensRef): TonBadge {
  if (!estExtreme(refe)) return "neutre";
  // Les DEUX queues sont signalées, avec des tons DIFFÉRENTS. Auparavant les six
  // usages passaient `hausse-chaud` et la branche basse était du code mort : un DVOL
  // au 3e percentile — la compression de volatilité, configuration parmi les plus
  // actionnables — s'affichait dans le même gris qu'un p40 (revue § 6.4).
  //   haut = tension (warn) ; bas = compression/apathie (accent).
  const haut = refe.percentile >= 90;
  if (sens === "hausse-chaud") return haut ? "warn" : "accent";
  if (sens === "hausse-froid") return haut ? "accent" : "warn";
  return haut ? "warn" : "accent";
}

/**
 * Badge de référentiel : « p97 · 90 j » (warn si extrême), ou « réf. en construction »
 * quand l'historique est trop court/absent. `referentiel` (PAS `ref` : prop React réservé).
 */
export function RefBadge({
  referentiel: refe,
  sens,
}: {
  referentiel: Referentiel | null;
  sens?: SensRef;
}) {
  if (refe === null) {
    return (
      <Badge ton="neutre" title="Référentiel indisponible : historique trop court (moins de 5 jours) ou source en échec.">
        réf. en construction
      </Badge>
    );
  }
  const titre = `${Math.round(refe.percentile)}e percentile sur ${Math.round(refe.profondeurJours)} j de données (${refe.n} points)`;
  return (
    <Badge ton={tonRef(refe, sens)} title={titre}>
      {texteRef(refe)}
    </Badge>
  );
}

/**
 * Rangée d'onglets standard : actif `bg-bg text-text` (le corps des fenêtres
 * flottantes est en bg-surface — un pill bg-surface y serait invisible),
 * inactif estompé. Les fenêtres gardent leur état d'onglet local.
 */
export function Onglets<T extends string>({
  options,
  actif,
  onChange,
}: {
  options: ReadonlyArray<{ id: T; label: string }>;
  actif: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="axiom-onglets flex gap-1 border-b border-border px-3 py-2">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          className={`rounded px-2.5 py-1 text-[11px] transition ${
            actif === o.id ? "bg-bg text-text" : "text-text-dim hover:text-text"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Groupe segmenté standard (bascule exclusive) : conteneur bordé arrondi,
 * segment actif `bg-bg text-text` (standard §2 — jamais bg-surface, invisible
 * sur le corps bg-surface des fenêtres). Consacre le pattern d'OptionsWindow.
 */
export function Segmente<T extends string | number>({
  options,
  actif,
  onChange,
}: {
  options: ReadonlyArray<{ id: T; label: string; title?: string }>;
  actif: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="axiom-segmente flex overflow-hidden rounded-md border border-border text-[11px]">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          title={o.title}
          aria-pressed={actif === o.id}
          className={`flex-1 px-3 py-1.5 transition ${
            actif === o.id ? "bg-bg text-text" : "text-text-dim hover:text-text"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Conteneur du segmenté COMPACT (variante en-tête/réglages, consacrée depuis LIQ). */
export const CLASSES_SEGMENT_CONTENEUR = "axiom-segmente flex items-center gap-0.5 rounded border border-border p-0.5";

/** Classes d'un item de segmenté compact (pure — réutilisable pour les groupes multi). */
export function classesSegmentItem(actif: boolean): string {
  return `rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
    actif ? "bg-bg text-text" : "text-text-dim hover:text-text"
  }`;
}

/**
 * Segmenté compact standard (bascule EXCLUSIVE, plus dense que `Segmente`) —
 * réglages de fenêtre, sélecteurs d'en-tête. Pour un groupe multi-sélection,
 * réutiliser CLASSES_SEGMENT_CONTENEUR + classesSegmentItem (cf. leviers LIQ).
 */
export function SegmenteCompact<T extends string | number>({
  options,
  actif,
  onChange,
  ariaLabel,
}: {
  options: ReadonlyArray<{ id: T; label: string; title?: string }>;
  actif: T;
  onChange: (id: T) => void;
  ariaLabel: string;
}) {
  return (
    <div role="group" aria-label={ariaLabel} className={CLASSES_SEGMENT_CONTENEUR}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          aria-pressed={actif === o.id}
          title={o.title}
          className={classesSegmentItem(actif === o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Pastille supprimable standard (extras CORR, dominances CAP, presets EQS/BT). */
export function Chip({
  children,
  onRetirer,
  retirerLabel,
  title,
}: {
  children: ReactNode;
  onRetirer?: () => void;
  /** Nom accessible de la croix — REQUIS si `onRetirer` est fourni. */
  retirerLabel?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className="flex items-center gap-1 rounded border border-border bg-bg px-1.5 py-0.5 text-[10px] text-text-dim"
    >
      {children}
      {onRetirer !== undefined && (
        <button
          type="button"
          onClick={onRetirer}
          aria-label={retirerLabel}
          className="leading-none text-text-dim transition hover:text-down"
        >
          ✕
        </button>
      )}
    </span>
  );
}

/** Barre de progression standard : piste bg-bg, remplissage accent, pleine largeur. */
export function BarreProgression({ fraction, ariaLabel }: { fraction: number; ariaLabel?: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-1 w-full overflow-hidden rounded bg-bg"
    >
      <div className="h-full bg-accent transition-all" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Titre de section interne standard — un seul gabarit (l'audit relevait 4 variantes h3/span/div). */
export function TitreSection({ children, extra }: { children: ReactNode; extra?: ReactNode }) {
  return (
    <h3 className="mb-1 flex items-baseline justify-between gap-2 text-[10px] uppercase tracking-wide text-text-dim">
      <span>{children}</span>
      {extra !== undefined && <span className="normal-case tracking-normal">{extra}</span>}
    </h3>
  );
}

/** Note de bas de section : source + cadence (« Données Deribit, ~1 min. »). */
export function NoteSource({ children }: { children: ReactNode }) {
  return <p className="axiom-note-source text-[10px] leading-snug text-text-dim">{children}</p>;
}

/**
 * Classes de bordure/texte du badge de fiabilité (tokens sémantiques uniquement —
 * jamais de hex). Aligné doctrine doc 02 : 🟢 up / 🟡 ambre / 🔴 dim|down.
 */
const TONS_FIABILITE: Record<NiveauFiabilite, string> = {
  fiable: "border-up/50 text-up",
  partiel: "border-warn/50 text-warn",
  estimation: "border-border text-text-dim",
  indisponible: "border-down/50 text-down",
};

/**
 * Pastille de fiabilité centralisée (Lot A0).
 * Accepte soit un `MetaFiabilite` (label catalogue), soit un `niveau` + `label`
 * libre. `title` = tooltip long (detail).
 */
export function BadgeFiabilite({
  meta,
  niveau,
  label,
  title,
}: {
  /** Résultat de `metaSource(id)` — prioritaire si fourni. */
  meta?: MetaFiabilite;
  niveau?: NiveauFiabilite;
  /** Court label ; défaut = libellé FR du niveau. */
  label?: string;
  title?: string;
}) {
  const n = meta?.niveau ?? niveau ?? "indisponible";
  const texte = meta?.label ?? label ?? LABEL_NIVEAU[n];
  const tip = title ?? meta?.detail;
  return (
    <span
      title={tip}
      className={`axiom-badge shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide ${TONS_FIABILITE[n]}`}
    >
      {texte}
    </span>
  );
}

/** Texte de fraîcheur standard (pur, testé) — forme canonique de la revue v2 (H11). */
export function texteFraicheur(
  loading: boolean,
  majTs: number | null,
  now: number,
  cadence?: string,
): string {
  if (loading) return "maj…";
  if (majTs !== null && Number.isFinite(majTs)) return `maj ${formatAge(majTs, now)}`;
  return cadence !== undefined ? `maj ~${cadence}` : VALEUR_ABSENTE;
}

/**
 * Fraîcheur d'une donnée par rapport à sa cadence de rafraîchissement. PURE.
 *
 * « maj il y a 3 s » et « maj il y a 14 min » avaient rigoureusement la même apparence,
 * alors que l'un est vivant et l'autre périmé : la primitive n'avait ni seuil, ni prop de
 * cadence, ni token de péremption (revue du 2026-08-01 § 6.4).
 *
 * Le seuil est RELATIF à la cadence annoncée : une source qui se rafraîchit toutes les
 * 15 min n'est pas en retard à 5 min, une source temps réel si.
 */
export function etatFraicheur(
  majTs: number | null,
  now: number,
  cadenceMs?: number
): "frais" | "attardé" | "périmé" | "inconnu" {
  if (majTs === null || !Number.isFinite(majTs)) return "inconnu";
  const age = now - majTs;
  if (age < 0) return "frais"; // horloge locale en avance : ne pas alarmer
  const cadence = cadenceMs !== undefined && cadenceMs > 0 ? cadenceMs : 60_000;
  if (age <= cadence * 1.5) return "frais";
  if (age <= cadence * 4) return "attardé";
  return "périmé";
}

/** Classe de couleur d'un état de fraîcheur (le retard doit SE VOIR, pas se déduire). */
const CLASSE_FRAICHEUR: Record<ReturnType<typeof etatFraicheur>, string> = {
  frais: "",
  attardé: "text-warn",
  périmé: "text-down",
  inconnu: "",
};

/** Ligne de fraîcheur standard — remplace les 4 variantes divergentes des fenêtres. */
export function Fraicheur({
  loading,
  majTs,
  cadence,
  cadenceMs,
}: {
  loading: boolean;
  majTs?: number | null;
  cadence?: string;
  /** Cadence attendue en ms — active la coloration du retard. */
  cadenceMs?: number;
}) {
  const now = Date.now();
  const etat = loading ? "inconnu" : etatFraicheur(majTs ?? null, now, cadenceMs);
  const titre =
    etat === "attardé"
      ? "Donnée en retard sur sa cadence de rafraîchissement"
      : etat === "périmé"
        ? "Donnée périmée : le rafraîchissement ne suit plus"
        : undefined;
  return (
    <span className={`tabular-nums whitespace-nowrap ${CLASSE_FRAICHEUR[etat]}`} title={titre}>
      {texteFraicheur(loading, majTs ?? null, now, cadence)}
    </span>
  );
}

// ─────────────────────────── Graphes : périodes & infobulle ───────────────────────────

/** Préréglages de plage temporelle communs aux graphes canvas (STBL, CHAIN, VOL, BT). */
export const PERIODES_STANDARD: ReadonlyArray<{ id: string; jours: number | null; label: string }> = [
  { id: "30j", jours: 30, label: "30 j" },
  { id: "90j", jours: 90, label: "90 j" },
  { id: "1a", jours: 365, label: "1 a" },
  { id: "tout", jours: null, label: "Tout" },
];

/**
 * Boutons de période uniformes. `actif = null` → aucun bouton allumé (l'utilisateur a
 * zoomé/panné manuellement : plage personnalisée).
 */
export function BarrePeriodes({
  actif,
  onChange,
}: {
  actif: string | null;
  onChange: (p: { id: string; jours: number | null }) => void;
}) {
  return (
    <Onglets
      options={PERIODES_STANDARD.map((p) => ({ id: p.id, label: p.label }))}
      actif={actif ?? ""}
      onChange={(id) => {
        const p = PERIODES_STANDARD.find((x) => x.id === id);
        if (p) onChange(p);
      }}
    />
  );
}

export interface LigneInfobulle {
  label: string;
  valeur: string;
  couleur?: string;
}

/**
 * Curseur de graphe : trait vertical + infobulle overlay. À rendre dans un parent
 * `relative` qui contient le canvas. `xPix` en pixels CSS relatifs au graphe ;
 * l'infobulle bascule à gauche du trait près du bord droit.
 */
export function InfobulleGraphe({
  xPix,
  largeurGraphe,
  titre,
  lignes,
}: {
  xPix: number;
  largeurGraphe: number;
  titre: string;
  lignes: LigneInfobulle[];
}) {
  return (
    <>
      <div
        className="pointer-events-none absolute inset-y-0 w-px bg-text-dim/60"
        style={{ left: xPix }}
      />
      <div
        className="pointer-events-none absolute z-10 whitespace-nowrap rounded border border-border bg-surface px-2 py-1 text-[11px] tabular-nums text-text shadow-lg"
        style={{ left: Math.min(xPix + 10, Math.max(0, largeurGraphe - 150)), top: 6 }}
      >
        <div className="text-text-dim">{titre}</div>
        {lignes.map((l, i) => (
          <div key={i} style={l.couleur !== undefined ? { color: l.couleur } : undefined}>
            {l.label} : {l.valeur}
          </div>
        ))}
      </div>
    </>
  );
}
