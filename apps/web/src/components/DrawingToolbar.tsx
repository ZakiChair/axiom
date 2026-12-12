/**
 * DrawingToolbar — barre d'outils de dessin VERTICALE, à gauche du graphe.
 *
 * Boutons : Curseur (aucun overlay) puis les outils d'analyse (droites, canaux,
 * rectangle, Fibonacci, Fibonacci selon tendance), un bouton « Réglages Fibo » et
 * « Effacer tout ». L'outil actif est mis en surbrillance (lu depuis `drawingStore`).
 * Les clics délèguent à `selectTool` / `clearAllOverlays`, qui pilotent l'instance
 * KLineChart de façon impérative (aucune donnée du moteur ne transite par React).
 *
 * INFOBULLE thémée : au survol d'un outil, un libellé précise sa fonction. Elle est
 * positionnée en `fixed` (et non en absolute) pour échapper au `overflow` de la
 * barre — sinon elle serait rognée dès que la liste défile.
 */
import { useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import {
  drawingStore,
  selectTool,
  clearAllOverlays,
  deleteSelectedDrawing,
  type DrawingToolId,
} from "../chart/drawing";
import {
  fibStore,
  COMMON_LEVELS,
  COMMON_EXTENSIONS,
} from "../chart/fibonacci";
import { marketStore } from "../store/market";
import { useMobileLayout } from "../hooks/useMobileLayout";
import { TerminalIcon } from "./TerminalIcon";
import "./drawing-toolbar.css";

/** Props communes aux icônes (trait fin, hérite la couleur du bouton). */
const ICON_PROPS = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  width: 20,
  height: 20,
  "aria-hidden": true,
};

/** Curseur (flèche de sélection). */
function CursorIcon() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M4 4l6 16 2.6-7.4L20 10zM13 13l7 7" />
    </svg>
  );
}

/** Règle de mesure (barre à graduations). */
function RulerIcon() {
  return (
    <svg {...ICON_PROPS}>
      <g transform="rotate(-45 12 12)">
        <rect x="2" y="8" width="20" height="8" rx="1.5" />
        <path d="M6 8v3m4-3v2m4-2v3m4-3v2" />
      </g>
    </svg>
  );
}

/** Droite de tendance (segment diagonal à deux poignées). */
function TrendLineIcon() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M5.5 18.5l13-13" />
      <circle cx="4" cy="20" r="2" />
      <circle cx="20" cy="4" r="2" />
    </svg>
  );
}

/** Ligne horizontale. */
function HorizontalLineIcon() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M2 12h7m6 0h7" />
      <circle cx="12" cy="12" r="2.5" />
    </svg>
  );
}

/** Rectangle. */
function RectIcon() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M4 6v13h14M6 4h14v13" />
      <rect x="2" y="2" width="4" height="4" />
      <rect x="18" y="17" width="4" height="4" />
    </svg>
  );
}

/** Retracement de Fibonacci (niveaux horizontaux empilés). */
function FibIcon() {
  return (
    <svg {...ICON_PROPS}>
      <line x1="4" y1="5" x2="20" y2="5" />
      <line x1="4" y1="10" x2="20" y2="10" />
      <line x1="4" y1="15" x2="20" y2="15" />
      <line x1="4" y1="20" x2="20" y2="20" />
    </svg>
  );
}

/** Fibonacci selon tendance (niveaux + flèche directionnelle). */
function FibTrendIcon() {
  return (
    <svg {...ICON_PROPS}>
      <line x1="3" y1="6" x2="14" y2="6" />
      <line x1="3" y1="11" x2="14" y2="11" />
      <line x1="3" y1="16" x2="14" y2="16" />
      <path d="M15 19l5-13" />
      <path d="M20 6l-3 1 1 3" />
    </svg>
  );
}

/** Profil de volume à plage fixe (barres horizontales ancrées à droite). */
function VolumeRangeIcon() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M20 5H10v3h10zm0 6H4v3h16zm0 6h-7v3h7z" />
    </svg>
  );
}

/** Ancrage VWAP (ancre — pose une AVWAP au clic sur une bougie). */
function AnchorIcon() {
  return (
    <svg {...ICON_PROPS}>
      <circle cx="12" cy="5" r="2" />
      <line x1="12" y1="7" x2="12" y2="21" />
      <line x1="8" y1="10" x2="16" y2="10" />
      <path d="M4 13a8 8 0 0 0 16 0" />
    </svg>
  );
}

/** Rayon (demi-droite depuis une origine). */
function RayIcon() {
  return (
    <svg {...ICON_PROPS}>
      <circle cx="4" cy="20" r="2" />
      <line x1="4" y1="20" x2="21" y2="3" />
    </svg>
  );
}

/** Droite étendue (infinie dans les deux sens). */
function ExtendedIcon() {
  return (
    <svg {...ICON_PROPS}>
      <line x1="2" y1="22" x2="22" y2="2" />
    </svg>
  );
}

/** Rayon horizontal (support/résistance directionnel). */
function HorizontalRayIcon() {
  return (
    <svg {...ICON_PROPS}>
      <circle cx="4" cy="12" r="2" />
      <line x1="4" y1="12" x2="21" y2="12" />
    </svg>
  );
}

/** Ligne verticale (marqueur temporel). */
function VerticalLineIcon() {
  return (
    <svg {...ICON_PROPS}>
      <line x1="12" y1="3" x2="12" y2="21" />
    </svg>
  );
}

/** Ligne de prix annotée. */
function PriceLineIcon() {
  return (
    <svg {...ICON_PROPS}>
      <line x1="3" y1="12" x2="15" y2="12" strokeDasharray="3 2" />
      <rect x="16" y="9" width="6" height="6" rx="1" />
    </svg>
  );
}

/** Position : zone de gain au-dessus, zone de risque en dessous, entrée au milieu. */
function PositionIcon() {
  return (
    <svg {...ICON_PROPS}>
      <rect x="4" y="5" width="16" height="7" rx="1" />
      <rect x="4" y="12" width="16" height="5" rx="1" />
      <line x1="2" y1="12" x2="22" y2="12" strokeDasharray="3 2" />
    </svg>
  );
}

/** Canal parallèle. */
function ParallelChannelIcon() {
  return (
    <svg {...ICON_PROPS}>
      <line x1="4" y1="18" x2="20" y2="6" />
      <line x1="4" y1="22" x2="20" y2="10" />
    </svg>
  );
}

/** Canal de prix (horizontal). */
function PriceChannelIcon() {
  return (
    <svg {...ICON_PROPS}>
      <line x1="3" y1="8" x2="21" y2="8" />
      <line x1="3" y1="16" x2="21" y2="16" />
    </svg>
  );
}

/** Corbeille (« Effacer tout »). */
function TrashIcon() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M4 7h16m-10 4v5m4-5v5" />
      <path d="M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2" />
      <path d="M6 7l1 13a1 1 0 001 1h8a1 1 0 001-1l1-13" />
    </svg>
  );
}

interface ToolDef {
  id: DrawingToolId;
  label: string;
  hint: string;
  Icon: () => JSX.Element;
}

// Sur le bureau les variantes partagent un bouton. Sur téléphone, les outils
// restent tous accessibles dans la liste, sans dépendre du survol.
const TOOLS: ToolDef[] = [
  { id: "cursor", label: "Curseur", hint: "Sélectionnez un dessin pour le modifier", Icon: CursorIcon },
  { id: "trendLine", label: "Droite de tendance", hint: "Placez deux points", Icon: TrendLineIcon },
  { id: "horizontalLine", label: "Ligne horizontale", hint: "Choisissez un niveau de prix", Icon: HorizontalLineIcon },
  { id: "rect", label: "Rectangle", hint: "Placez deux coins opposés", Icon: RectIcon },
  { id: "measure", label: "Règle de mesure", hint: "Cliquez et glissez · Maj + glisser avec tout outil", Icon: RulerIcon },
  { id: "fib", label: "Retracement de Fibonacci", hint: "Reliez deux extrêmes", Icon: FibIcon },
  { id: "position", label: "Position (entrée, stop, cible)", hint: "Placez l’entrée, le stop puis la cible", Icon: PositionIcon },
  { id: "volumeRange", label: "Profil de volume (plage)", hint: "Délimitez la plage en deux points", Icon: VolumeRangeIcon },
  { id: "avwapAnchor", label: "Ancrage VWAP", hint: "Sélectionnez la bougie de départ", Icon: AnchorIcon },
];

const VARIANTS: ToolDef[] = [
  { id: "ray", label: "Rayon", hint: "Placez l’origine puis la direction", Icon: RayIcon },
  { id: "extended", label: "Droite étendue", hint: "Placez deux points", Icon: ExtendedIcon },
  { id: "horizontalRay", label: "Rayon horizontal", hint: "Placez l’origine puis la direction", Icon: HorizontalRayIcon },
  { id: "verticalLine", label: "Ligne verticale", hint: "Choisissez un instant", Icon: VerticalLineIcon },
  { id: "priceLine", label: "Ligne de prix", hint: "Choisissez un niveau à annoter", Icon: PriceLineIcon },
  { id: "parallelChannel", label: "Canal parallèle", hint: "Tracez l’axe puis fixez la largeur", Icon: ParallelChannelIcon },
  { id: "priceChannel", label: "Canal de prix", hint: "Tracez l’axe puis fixez la largeur", Icon: PriceChannelIcon },
  { id: "fibTrend", label: "Fibonacci selon tendance", hint: "Reliez deux extrêmes", Icon: FibTrendIcon },
];

/** Panneau de réglages Fibonacci (niveaux à cocher, zones, ajout libre, reset). */
function FibSettingsPanel({ onClose }: { onClose: () => void }) {
  const levels = useStore(fibStore, (s) => s.levels);
  const extensions = useStore(fibStore, (s) => s.extensions);
  const showZones = useStore(fibStore, (s) => s.showZones);
  const toggleRatio = useStore(fibStore, (s) => s.toggleRatio);
  const addRatio = useStore(fibStore, (s) => s.addRatio);
  const setShowZones = useStore(fibStore, (s) => s.setShowZones);
  const reset = useStore(fibStore, (s) => s.reset);

  const [draft, setDraft] = useState("");

  const submitAdd = () => {
    const v = Number.parseFloat(draft.replace(",", "."));
    if (Number.isFinite(v)) addRatio(v);
    setDraft("");
  };

  const Chip = ({ r, active }: { r: number; active: boolean }) => (
    <button
      type="button"
      onClick={() => toggleRatio(r)}
      className={`rounded px-1.5 py-0.5 text-[11px] tabular-nums transition ${
        active
          ? "bg-accent text-accent-ink"
          : "border border-border text-text-dim hover:text-text"
      }`}
    >
      {String(r)}
    </button>
  );

  return (
    <>
      {/* Fond cliquable : ferme le panneau. */}
      <div onClick={onClose} className="fixed inset-0 z-40" aria-hidden />
      <div
        role="dialog"
        aria-label="Réglages Fibonacci"
        className="axiom-fib-settings fixed bottom-3 left-[60px] z-50 max-h-[80vh] w-60 overflow-y-auto rounded-md border border-border bg-surface p-3 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-dim">
            Fibonacci
          </span>
          {/* Réinitialiser + fermeture par icône ✕ (uniformisé avec les autres panneaux flottants). */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={reset}
              className="text-[10px] text-text-dim transition hover:text-text"
              title="Réinitialiser les niveaux par défaut"
            >
              Réinitialiser
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="rounded px-1 text-xs leading-none text-text-dim transition hover:bg-bg hover:text-text"
            >
              ✕
            </button>
          </div>
        </div>

        <label className="mt-3 flex items-center gap-2 text-[11px] text-text-dim">
          <input
            type="checkbox"
            checked={showZones}
            onChange={(e) => setShowZones(e.target.checked)}
            className="h-3 w-3 accent-[var(--accent)]"
          />
          <span>Zones colorées entre niveaux</span>
        </label>

        <p className="mt-3 text-[10px] font-semibold uppercase tracking-wide text-text-dim">
          Niveaux de retracement
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1">
          {COMMON_LEVELS.map((r) => (
            <Chip key={r} r={r} active={levels.includes(r)} />
          ))}
        </div>

        <p className="mt-3 text-[10px] font-semibold uppercase tracking-wide text-text-dim">
          Projection (selon tendance)
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1">
          {COMMON_EXTENSIONS.map((r) => (
            <Chip key={r} r={r} active={extensions.includes(r)} />
          ))}
        </div>

        <div className="mt-3 flex gap-1.5">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitAdd();
            }}
            placeholder="ex. 0.666"
            inputMode="decimal"
            spellCheck={false}
            className="w-full rounded border border-border bg-bg px-2 py-1 text-[11px] text-text outline-none placeholder:text-text-dim focus:border-accent"
          />
          <button
            type="button"
            onClick={submitAdd}
            className="shrink-0 rounded bg-accent px-2 py-1 text-[11px] font-medium text-accent-ink transition hover:opacity-90"
          >
            +
          </button>
        </div>

        <p className="mt-2 text-[10px] leading-snug text-text-dim">
          Les niveaux ≤ 1 s'appliquent au retracement ; &gt; 1 à la projection « selon
          tendance ». Couleurs synchronisées avec le thème.
        </p>
      </div>
    </>
  );
}

export function DrawingToolbar({ mobileOpen = false, onClose }: { mobileOpen?: boolean; onClose?: () => void }) {
  const mobile = useMobileLayout();
  const tool = useStore(drawingStore, (s) => s.tool);
  // Le VPFR n'a pas de sens sur une série synthétique (volume composé = 0).
  const exchange = useStore(marketStore, (s) => s.exchange);
  const variants = useRef<HTMLDialogElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const [hover, setHover] = useState<{ label: string; hint?: string; y: number } | null>(null);
  const [fibPanelOpen, setFibPanelOpen] = useState(false);
  const variant = VARIANTS.find(({ id }) => id === tool);
  const VariantIcon = variant?.Icon;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ||
          (el instanceof HTMLElement && el.isContentEditable)) return;
      if (deleteSelectedDrawing()) e.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const hideTip = () => setHover(null);
  const tip = (label: string, hint?: string) => {
    const show = (e: { currentTarget: HTMLElement }) => {
      const r = e.currentTarget.getBoundingClientRect();
      setHover({ label, hint, y: r.top + r.height / 2 });
    };
    return { onMouseEnter: show, onFocus: show, onMouseLeave: hideTip, onBlur: hideTip };
  };

  function toolButton({ id, label, Icon, hint }: ToolDef, compact: boolean) {
    const disabled = id === "volumeRange" && exchange === "synthetic";
    const help = disabled ? "Indisponible sur une série synthétique"
      : mobile && id === "measure" ? "Glissez avec la souris" : hint;
    return (
      <button
        key={id}
        type="button"
        className="drawing-action"
        data-tool={id}
        disabled={disabled}
        aria-label={disabled ? `${label} — ${help}` : label}
        aria-description={help}
        aria-pressed={tool === id}
        {...(compact ? tip(label, help) : {})}
        onClick={() => {
          variants.current?.close();
          hideTip();
          selectTool(id);
          if (mobile) onClose?.();
        }}
      >
        <Icon />
        {!compact && <span>{label}<small>{help}</small></span>}
      </button>
    );
  }

  return (
    <>
      <nav
        id="outils-dessin"
        className={mobile ? `axiom-mobile-drawings drawing-list ${mobileOpen ? "" : "hidden"}` : "drawing-rail"}
        aria-label="Outils de dessin"
        onScroll={hideTip}
      >
        {mobile && (
          <div className="sticky top-0 flex items-center justify-between bg-surface px-2">
            <strong className="text-sm">Dessins</strong>
            <button type="button" className="w-11" aria-label="Fermer les dessins" onClick={onClose}>✕</button>
          </div>
        )}
        {TOOLS.map((item) => toolButton(item, !mobile))}
        {mobile ? VARIANTS.map((item) => toolButton(item, false)) : (
          <button
            type="button"
            className="drawing-action"
            aria-label={variant ? `Autres outils de dessin · ${variant.label}` : "Autres outils de dessin"}
            aria-pressed={!!variant}
            aria-haspopup="dialog"
            {...tip(variant?.label ?? "Autres outils de dessin", variant?.hint ?? "Lignes, canaux et Fibonacci selon tendance")}
            onClick={() => { hideTip(); variants.current?.showModal(); }}
          >
            {VariantIcon ? <VariantIcon /> : <TerminalIcon name="more" size={20} />}
          </button>
        )}

        <button
          type="button"
          className="drawing-action drawing-settings"
          aria-pressed={fibPanelOpen}
          aria-label="Réglages Fibonacci"
          aria-haspopup="dialog"
          {...tip("Réglages Fibonacci")}
          onClick={() => { hideTip(); setFibPanelOpen((o) => !o); }}
        >
          <TerminalIcon name="settings" size={20} />
          {mobile && <span>Réglages Fibonacci</span>}
        </button>

        {mobile && (
          <button type="button" onClick={() => { deleteSelectedDrawing(); onClose?.(); }}
            className="drawing-action">
            <TrashIcon /><span>Supprimer le dessin sélectionné</span>
          </button>
        )}

        <button
          type="button"
          className="drawing-action drawing-clear"
          aria-label="Effacer tout"
          aria-haspopup="dialog"
          {...tip("Effacer tout", "Tous les dessins du graphique actif")}
          onClick={() => { hideTip(); confirmation.current?.showModal(); }}
        >
          <TrashIcon />
          {mobile && <span>Effacer tous les dessins</span>}
        </button>
      </nav>

      {hover && !mobile && (
        <div role="tooltip" style={{ top: hover.y }} className="drawing-tip">
          {hover.label}
          {hover.hint && <small>{hover.hint}</small>}
        </div>
      )}

      {!mobile && (
        <dialog
          ref={variants}
          aria-label="Autres outils de dessin"
          className="drawing-dialog drawing-list"
          onKeyDown={(e) => e.stopPropagation()}
          onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
        >
          <div className="flex items-center justify-between px-2">
            <strong className="text-sm">Autres outils de dessin</strong>
            <button type="button" className="h-8 w-8" aria-label="Fermer" onClick={() => variants.current?.close()}>✕</button>
          </div>
          {VARIANTS.map((item) => toolButton(item, false))}
        </dialog>
      )}

      {/* Le dialogue modal natif confine le focus, gère Échap et restitue le focus
          à la corbeille. Les raccourcis du terminal restent suspendus pendant le choix. */}
      <dialog
        ref={confirmation}
        role="alertdialog"
        className="drawing-dialog drawing-confirm"
        aria-labelledby="drawing-confirm-title"
        aria-describedby="drawing-confirm-detail"
        onKeyDown={(e) => e.stopPropagation()}
      >
        <h2 id="drawing-confirm-title" className="text-base font-semibold">Effacer tous les dessins ?</h2>
        <p id="drawing-confirm-detail" className="mt-2 text-sm text-text-dim">
          Les dessins du graphique actif seront supprimés définitivement.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="border border-border" onClick={() => confirmation.current?.close()}>
            Annuler
          </button>
          <button type="button" className="bg-down/10 text-down" onClick={() => {
            confirmation.current?.close();
            clearAllOverlays();
            if (mobile) onClose?.();
          }}>
            Effacer tout
          </button>
        </div>
      </dialog>

      {fibPanelOpen && <FibSettingsPanel onClose={() => setFibPanelOpen(false)} />}
    </>
  );
}
