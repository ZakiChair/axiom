/**
 * Fenêtre « Backtest (BT) » — dockable à droite, NON MODALE (pas d'overlay).
 *
 * Comme ScreenerWindow / DerivativesWindow, ce panneau ne capture pas les clics : le
 * graphe reste interactif. Ouverture via la commande BT (toggle). Il expose un builder de
 * stratégie (règles composables réutilisant le vocabulaire du screener), le choix
 * symbole/TF/plage, frais/slippage/capital, un bouton de run avec progression, puis les
 * résultats : statistiques en grille, equity curve (+ drawdown) sur canvas, et table des
 * trades triable.
 *
 * Étiquette d'honnêteté affichée en permanence : « bougies clôturées, exécution open+1,
 * pas d'intrabar » — la variante intrabar (case à cocher, défaut OFF) est nommée dans le
 * sous-titre et dans la note (cf. le contrat du moteur @axiom/backtest/engine.ts).
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";
import type {
  Comparateur,
  Condition,
  Direction,
  Operande,
  PartageMoities,
  PointEquity,
  ResultatBacktest,
  ResultatMonteCarlo,
  SensCroisement,
  StatsMoitie,
  TradeResultat,
} from "@axiom/backtest";
import { monteCarloTrades, mulberry32, partagerResultatMoities } from "@axiom/backtest";
import {
  backtestStore,
  BACKTEST_TIMEFRAMES,
  BUILTIN_STRATEGIES,
  CATALOGUE_OPERANDES,
  decrireOperande,
  importerDepuisChart,
  MIN_BOUGIES,
  PLAGES,
  SEUIL_PROFONDEUR_BT,
  specParId,
  configCourante,
  type PhaseBacktest,
} from "../store/backtest";
import { runPerime, resumeRun } from "../store/backtestSignature";
import { btMarksStore } from "../chart/btMarkers";
import { MAX_MARQUEURS_BT, tradesTronques } from "../chart/btMarkers.calc";
import { navigateTo } from "../lib/navigation";
import type { Timeframe } from "@axiom/types";
import { supportsIndicatorTimeframe } from "@axiom/indicators";
import {
  formatDateComplete,
  formatDateCourte,
  formatDateHeure,
  formatDec,
  formatPct,
  formatPourcentage,
  formatPrice,
  formatUsd,
} from "../lib/format";
import { lireTokenCanvas, rgbaTokenCanvas, POLICE_CANVAS } from "../lib/canvasTokens";
import {
  domainePourPreset,
  indicesVisibles,
  pixelVersValeur,
  valeurVersPixel,
  type Domaine,
} from "../lib/domaineAxe";
import { useDomaineZoom } from "../hooks/useDomaineZoom";
import {
  BarreProgression,
  BarrePeriodes,
  Bouton,
  BoutonBascule,
  BTN_SECONDAIRE,
  Chip,
  EnTeteFenetre,
  ErreurBloc,
  Input,
  InfobulleGraphe,
  NoteSource,
  PERIODES_STANDARD,
  Select,
  TitreSection,
  TuileStat,
} from "./ui";
import { TableTriable, trierLignes, type ColonneTable, type TriTable } from "./TableTriable";
import { StrategyLab } from "./StrategyLab";
import { RAISON_LABEL, TradeAnalytics } from "./TradeAnalytics";
import { risqueStore } from "../store/risque";
import { backtestHistoryStore } from "../store/backtestHistory";

const BacktestHistory = lazy(() => import("./BacktestHistory").then((m) => ({ default: m.BacktestHistory })));

const COMPARATEURS: Comparateur[] = [">", ">=", "<", "<="];

/** Opérande neutre par défaut (utilisé aux bascules de type). */
function operandeDefaut(): Operande {
  return { type: "prix", champ: "close" };
}

// ─────────────────────────── Formatage ───────────────────────────

/**
 * Facteur de profit : « ∞ » quand il n'y a aucune perte (sémantique métier),
 * sinon 2 décimales via le formateur partagé.
 */
function formatPF(n: number): string {
  if (!Number.isFinite(n)) return "∞";
  return formatDec(n);
}

function phaseLabel(phase: PhaseBacktest): string {
  switch (phase) {
    case "idle":
      return "Prêt";
    case "chargement":
      return "Chargement de l'historique…";
    case "calcul":
      return "Calcul du backtest…";
    case "done":
      return "Terminé";
    case "error":
      return "Erreur";
  }
}

// ─────────────────────────── Sélecteur d'opérande ───────────────────────────

/** Menu déroulant d'opérande (catalogue curé) + éventuel paramètre `length`. */
function OperandeSelect({
  op,
  onChange,
  aria,
}: {
  op: Operande;
  onChange: (o: Operande) => void;
  aria: string;
}) {
  const { specId, param } = decrireOperande(op);
  const tf = useStore(backtestStore, s => s.tf);
  const spec = specParId(specId);
  return (
    <span className="axiom-operande flex items-center gap-1">
      <Select
        value={specId}
        onChange={(e) => {
          const s = specParId(e.target.value);
          if (s) onChange(s.make(s.defaultParam));
        }}
        aria-label={aria}
      >
        {CATALOGUE_OPERANDES.map((s) => {
          const op = s.make(s.defaultParam);
          const compatible = op.type !== "indicateur" || supportsIndicatorTimeframe(op.indicateurId, tf);
          return <option key={s.id} value={s.id} disabled={!compatible}>{s.label}{compatible ? "" : " · 1h requis"}</option>;
        })}
      </Select>
      {spec?.paramKey !== undefined && (
        <Input
          type="number"
          value={param ?? spec.defaultParam ?? 0}
          onChange={(e) => onChange(spec.make(Number(e.target.value)))}
          className="w-12 tabular-nums"
          aria-label={spec.paramKey}
          title={spec.paramKey}
        />
      )}
    </span>
  );
}

/** Bascule une condition entre comparaison et croisement en conservant l'opérande gauche. */
function basculerType(cond: Condition, type: "comparaison" | "croisement"): Condition {
  if (type === cond.type) return cond;
  if (type === "croisement") {
    const a = cond.type === "comparaison" ? cond.gauche : operandeDefaut();
    const b =
      cond.type === "comparaison" && cond.droite.type !== "constante"
        ? cond.droite
        : operandeDefaut();
    return { type: "croisement", a, b, sens: "hausse" };
  }
  const gauche = cond.type === "croisement" ? cond.a : operandeDefaut();
  return { type: "comparaison", gauche, comparateur: ">", droite: { type: "constante", valeur: 0 } };
}

/** Ligne d'édition d'une condition (comparaison ou croisement d'opérandes). */
function ConditionRow({
  cond,
  onChange,
  onRemove,
}: {
  cond: Condition;
  onChange: (c: Condition) => void;
  onRemove: () => void;
}) {
  return (
    <div className="space-y-1 rounded border border-border/60 bg-bg px-2 py-1.5">
      <div className="flex items-center justify-between gap-1.5">
        <Select
          value={cond.type}
          onChange={(e) => onChange(basculerType(cond, e.target.value as "comparaison" | "croisement"))}
          aria-label="Type de condition"
        >
          <option value="comparaison">comparaison</option>
          <option value="croisement">croisement</option>
        </Select>
        <button
          type="button"
          onClick={onRemove}
          aria-label="Retirer la condition"
          className="rounded px-1 text-text-dim transition hover:text-down"
        >
          ✕
        </button>
      </div>

      {cond.type === "comparaison" ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <OperandeSelect op={cond.gauche} onChange={(g) => onChange({ ...cond, gauche: g })} aria="Opérande gauche" />
          <Select
            value={cond.comparateur}
            onChange={(e) => onChange({ ...cond, comparateur: e.target.value as Comparateur })}
            aria-label="Comparateur"
          >
            {COMPARATEURS.map((op) => (
              <option key={op} value={op}>
                {op}
              </option>
            ))}
          </Select>
          <Select
            value={cond.droite.type === "constante" ? "constante" : "operande"}
            onChange={(e) =>
              onChange({
                ...cond,
                droite: e.target.value === "constante" ? { type: "constante", valeur: 0 } : operandeDefaut(),
              })
            }
            aria-label="Type du terme droit"
          >
            <option value="constante">valeur</option>
            <option value="operande">opérande</option>
          </Select>
          {cond.droite.type === "constante" ? (
            <Input
              type="number"
              value={cond.droite.valeur}
              onChange={(e) => onChange({ ...cond, droite: { type: "constante", valeur: Number(e.target.value) } })}
              className="w-20 tabular-nums"
              aria-label="Valeur"
            />
          ) : (
            <OperandeSelect op={cond.droite} onChange={(d) => onChange({ ...cond, droite: d })} aria="Opérande droit" />
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <OperandeSelect op={cond.a} onChange={(a) => onChange({ ...cond, a })} aria="Opérande A" />
          <Select
            value={cond.sens}
            onChange={(e) => onChange({ ...cond, sens: e.target.value as SensCroisement })}
            aria-label="Sens du croisement"
          >
            <option value="hausse">croise ↑</option>
            <option value="baisse">croise ↓</option>
          </Select>
          <OperandeSelect op={cond.b} onChange={(b) => onChange({ ...cond, b })} aria="Opérande B" />
        </div>
      )}
    </div>
  );
}

/** Section d'un jeu de règles (entrée ou sortie). */
function RulesSection({
  titre,
  conditions,
  onAdd,
  onUpdate,
  onRemove,
  videLabel,
}: {
  titre: string;
  conditions: Condition[];
  onAdd: () => void;
  onUpdate: (i: number, c: Condition) => void;
  onRemove: (i: number) => void;
  videLabel: string;
}) {
  return (
    <section className="space-y-1.5 rounded-md border border-border bg-bg px-3 py-2.5">
      <TitreSection
        extra={
          <button type="button" onClick={onAdd} className="text-[11px] text-text-dim hover:text-text">
            + ajouter
          </button>
        }
      >
        {titre}
      </TitreSection>
      {conditions.length === 0 ? (
        <p className="text-[11px] text-text-dim">{videLabel}</p>
      ) : (
        conditions.map((c, i) => (
          <ConditionRow key={i} cond={c} onChange={(nc) => onUpdate(i, nc)} onRemove={() => onRemove(i)} />
        ))
      )}
    </section>
  );
}

// ─────────────────────────── Equity curve (canvas) ───────────────────────────

/** Marge horizontale de tracé (gauche/droite) — partagée entre `dessinerEquity` (xAt)
 * et le curseur de survol pour que le trait tombe exactement sur la courbe. */
const PAD_X = 6;

/** Dessine l'equity curve (haut) + le drawdown (bas) sur le canvas, fenêtrés sur `domaine`. */
function dessinerEquity(
  canvas: HTMLCanvasElement,
  resultat: ResultatBacktest,
  domaine: Domaine,
  frontiere: number | null,
): void {
  const ctx = canvas.getContext("2d");
  if (ctx === null) return;
  const dpr = window.devicePixelRatio || 1;
  const largeur = canvas.clientWidth;
  const hauteur = canvas.clientHeight;
  if (largeur === 0 || hauteur === 0) return;
  canvas.width = Math.round(largeur * dpr);
  canvas.height = Math.round(hauteur * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, largeur, hauteur);

  const points = resultat.equity;
  const colUp = lireTokenCanvas("--up", "#2dc08e");
  const colDown = lireTokenCanvas("--down", "#f92855");
  const colDim = lireTokenCanvas("--text-dim", "#9ca3af");
  const colBorder = lireTokenCanvas("--border", "#262626");

  if (points.length < 2) {
    ctx.fillStyle = colDim;
    ctx.font = "11px sans-serif";
    ctx.fillText("Equity : trop peu de bougies.", 8, hauteur / 2);
    return;
  }

  const { debut, fin } = indicesVisibles(points, (p) => p.temps, domaine);
  const visibles = points.slice(debut, fin + 1);
  if (visibles.length < 2) {
    ctx.fillStyle = colDim;
    ctx.font = "11px sans-serif";
    ctx.fillText("Equity : trop peu de bougies visibles.", 8, hauteur / 2);
    return;
  }

  const pad = PAD_X;
  const padB = 14; // marge basse réservée aux labels de dates (pattern STBL/CHAIN)
  const plotH = hauteur - padB;
  const hEquity = Math.round(plotH * 0.72);
  const hDd = plotH - hEquity;
  const n = visibles.length;
  const xAt = (t: number): number => pad + valeurVersPixel(domaine, t, largeur - 2 * pad);

  // — Equity (haut) — auto-scale sur les points VISIBLES.
  let minE = Infinity;
  let maxE = -Infinity;
  for (const p of visibles) {
    if (p.equity < minE) minE = p.equity;
    if (p.equity > maxE) maxE = p.equity;
  }
  const spanE = maxE - minE || 1;
  const yEquity = (v: number): number => pad + (1 - (v - minE) / spanE) * (hEquity - 2 * pad);

  // Ligne de capital initial (référence) — points[0] GLOBAL : le capital de départ ne
  // bouge pas avec le zoom, contrairement à l'auto-scale equity/drawdown. Clampée dans
  // la zone equity (jamais dans la zone drawdown) si le zoom cadre une fenêtre qui ne
  // recroise pas le capital initial.
  const capital = points[0]?.equity ?? minE;
  const yCapital = Math.min(Math.max(yEquity(capital), pad), hEquity - pad);
  ctx.strokeStyle = colBorder;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(pad, yCapital);
  ctx.lineTo(largeur - pad, yCapital);
  ctx.stroke();
  ctx.setLineDash([]);

  // Couleur de l'équité conditionnée au RÉSULTAT du run. Elle était toujours verte :
  // un backtest à −20 % traçait une ligne verte descendante au-dessus d'une aire rouge
  // de drawdown, en contradiction avec la tuile PnL juste au-dessus — le token de statut
  // « bon » recyclé en couleur de série (revue du 2026-08-01 § 6.3).
  // `capital` (points[0]) est déjà le capital de départ du run, calculé plus haut.
  const dernier = points.at(-1)?.equity ?? capital;
  ctx.strokeStyle = dernier >= capital ? colUp : colDown;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  visibles.forEach((p, i) => {
    const x = xAt(p.temps);
    const y = yEquity(p.equity);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // — Drawdown (bas, aire rouge, 0 en haut de la zone) — auto-scale sur les VISIBLES.
  let maxDd = 0;
  for (const p of visibles) if (p.drawdownPct > maxDd) maxDd = p.drawdownPct;
  const spanDd = maxDd || 1;
  const yDd = (dd: number): number => hEquity + (dd / spanDd) * (hDd - pad);
  ctx.save();
  ctx.globalAlpha = 0.2; // aire semi-transparente
  ctx.fillStyle = colDown;
  ctx.beginPath();
  ctx.moveTo(xAt(visibles[0]!.temps), hEquity);
  visibles.forEach((p) => ctx.lineTo(xAt(p.temps), yDd(p.drawdownPct)));
  ctx.lineTo(xAt(visibles[n - 1]!.temps), hEquity);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = colDown;
  ctx.lineWidth = 1;
  ctx.beginPath();
  visibles.forEach((p, i) => {
    const x = xAt(p.temps);
    const y = yDd(p.drawdownPct);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Séparateur des deux zones.
  ctx.strokeStyle = colBorder;
  ctx.beginPath();
  ctx.moveTo(0, hEquity);
  ctx.lineTo(largeur, hEquity);
  ctx.stroke();

  // Frontière walk-forward (bougie médiane) : même repère que la section « Tenue par
  // moitié », pour lire sur la courbe où la 2e moitié commence.
  if (frontiere !== null && frontiere >= domaine.min && frontiere <= domaine.max) {
    const xFrontiere = xAt(frontiere);
    ctx.strokeStyle = colDim;
    ctx.setLineDash([2, 4]);
    ctx.beginPath();
    ctx.moveTo(xFrontiere, pad);
    ctx.lineTo(xFrontiere, plotH);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Labels dates domaine.min/max en bas — dans la marge padB, sans chevaucher le drawdown.
  ctx.fillStyle = colDim;
  ctx.font = POLICE_CANVAS;
  const yLabel = hauteur - 3;
  ctx.fillText(formatDateCourte(domaine.min), 2, yLabel);
  const texteFin = formatDateCourte(domaine.max);
  ctx.fillText(texteFin, largeur - 2 - ctx.measureText(texteFin).width, yLabel);
}

/** Infos du point de l'equity curve survolé par le curseur (tooltip). */
interface SurvolEquity {
  xPix: number;
  largeur: number;
  point: PointEquity;
}

/** Canvas de l'equity curve : zoom/pan/périodes/curseur via le kit domaineAxe. */
function EquityCanvas({ resultat, frontiere }: { resultat: ResultatBacktest; frontiere: number | null }) {
  const points = resultat.equity;
  const bornes = useMemo<Domaine | null>(
    () =>
      points.length >= 2 ? { min: points[0]!.temps, max: points[points.length - 1]!.temps } : null,
    [points],
  );
  // "tout" par défaut : un backtest peut être court, un préréglage plus étroit
  // laisserait souvent trop peu de points visibles.
  const [presetId, setPresetId] = useState<string | null>("tout");
  // Déclaré avant useDomaineZoom : son setter est référencé par l'onGeste qui vide le
  // survol après un zoom/pan/double-clic (sinon le trait reste figé sur l'ancien point).
  const [survol, setSurvol] = useState<SurvolEquity | null>(null);
  const { refCanvas, domaine, setDomaine } = useDomaineZoom(bornes, () => {
    setPresetId(null);
    setSurvol(null);
  }, { gauche: PAD_X, droite: PAD_X });

  // (Ré)applique le préréglage actif à chaque nouveau run (bornes changent) — le hook
  // vient de réinitialiser le domaine au tout, on le resserre sur le preset courant.
  useEffect(() => {
    if (bornes === null || presetId === null) return;
    const jours = PERIODES_STANDARD.find((p) => p.id === presetId)?.jours ?? null;
    setDomaine(domainePourPreset(bornes, jours));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bornes?.min, bornes?.max]);

  useEffect(() => {
    const canvas = refCanvas.current;
    if (canvas === null) return;
    // Moins de 2 points (aucune bougie) → bornes/domaine restent null, mais dessinerEquity doit
    // quand même tourner pour afficher son message « trop peu de bougies » (le domaine de
    // repli n'est jamais lu : le early-return de la fonction survient avant tout usage).
    const d = domaine ?? { min: 0, max: 1 };
    const redraw = (): void => dessinerEquity(canvas, resultat, d, frontiere);
    redraw();
    const ro = new ResizeObserver(redraw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [resultat, domaine, frontiere]);

  const onSurvol = (e: React.MouseEvent<HTMLCanvasElement>): void => {
    if (domaine === null || points.length < 2) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const largeurTrace = Math.max(1, rect.width - 2 * PAD_X);
    const t = pixelVersValeur(domaine, e.clientX - rect.left - PAD_X, largeurTrace);
    let point = points[0]!;
    for (const p of points) if (Math.abs(p.temps - t) < Math.abs(point.temps - t)) point = p;
    setSurvol({
      xPix: PAD_X + valeurVersPixel(domaine, point.temps, largeurTrace),
      largeur: rect.width,
      point,
    });
  };

  return (
    <div className="space-y-1.5">
      <BarrePeriodes
        actif={presetId}
        onChange={(p) => {
          setPresetId(p.id);
          setSurvol(null);
          if (bornes) setDomaine(domainePourPreset(bornes, p.jours));
        }}
      />
      <div className="relative">
        <canvas
          ref={refCanvas}
          className="h-40 w-full rounded-md border border-border bg-bg"
          role="img"
          aria-label="Courbe d'équité et drawdown"
          onPointerDown={onSurvol}
              onPointerMove={onSurvol}
          onPointerLeave={(event) => { if (event.pointerType !== "touch") setSurvol(null); }}
        />
        {survol && (
          <InfobulleGraphe
            xPix={survol.xPix}
            largeurGraphe={survol.largeur}
            titre={formatDateComplete(survol.point.temps)}
            lignes={[
              { label: "Equity", valeur: formatUsd(survol.point.equity) },
              {
                label: "Drawdown",
                valeur: formatPct(-survol.point.drawdownPct),
                couleur: survol.point.drawdownPct > 0 ? lireTokenCanvas("--down", "#f92855") : undefined,
              },
            ]}
          />
        )}
      </div>
    </div>
  );
}

// ─────────────────────────── Section Monte-Carlo ───────────────────────────

/** Seed fixe du RNG : à seed constant, un même backtest donne un cône reproductible. */
const MC_SEED = 42;
/** Nombre de chemins bootstrap simulés (décision contrôleur). */
const MC_CHEMINS = 500;
/** Minimum de trades exigé par `monteCarloTrades` (renvoie null en deçà). */
const MC_MIN_TRADES = 10;
/** Marge horizontale du tracé du cône (aligne avec le patron de l'equity). */
const PAD_CONE = 6;

/**
 * Dessine le cône de percentiles Monte-Carlo : bande p5–p95 translucide + ligne p50,
 * indexé par NUMÉRO DE TRADE (pas par temps → pane dédié, distinct de l'equity temporelle).
 * Le capital initial est préfixé au pas 0 pour ancrer le cône au point de départ.
 */
function dessinerCone(canvas: HTMLCanvasElement, mc: ResultatMonteCarlo, capital: number): void {
  const ctx = canvas.getContext("2d");
  if (ctx === null) return;
  const dpr = window.devicePixelRatio || 1;
  const largeur = canvas.clientWidth;
  const hauteur = canvas.clientHeight;
  if (largeur === 0 || hauteur === 0) return;
  canvas.width = Math.round(largeur * dpr);
  canvas.height = Math.round(hauteur * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, largeur, hauteur);

  // Capital préfixé au pas 0 → le cône démarre au capital initial (largeur = nb trades + 1).
  const p5 = [capital, ...mc.cheminsPercentiles.p5];
  const p50 = [capital, ...mc.cheminsPercentiles.p50];
  const p95 = [capital, ...mc.cheminsPercentiles.p95];
  const n = p5.length;

  const colAccent = lireTokenCanvas("--accent", "#38bdf8");
  const colBande = rgbaTokenCanvas("--accent", 0.15, "#38bdf8");
  const colDim = lireTokenCanvas("--text-dim", "#9ca3af");
  const colBorder = lireTokenCanvas("--border", "#262626");

  const pad = PAD_CONE;
  const padB = 14; // marge basse réservée aux labels d'index de trade
  const plotH = hauteur - padB;

  // Échelle Y auto sur les enveloppes p5 (bas) / p95 (haut), capital inclus.
  let minY = Infinity;
  let maxY = -Infinity;
  for (const v of p5) if (v < minY) minY = v;
  for (const v of p95) if (v > maxY) maxY = v;
  if (capital < minY) minY = capital;
  if (capital > maxY) maxY = capital;
  const spanY = maxY - minY || 1;
  const xAt = (i: number): number => pad + (i / (n - 1)) * (largeur - 2 * pad);
  const yAt = (v: number): number => pad + (1 - (v - minY) / spanY) * (plotH - 2 * pad);

  // Ligne de capital initial (référence).
  const yCap = Math.min(Math.max(yAt(capital), pad), plotH - pad);
  ctx.strokeStyle = colBorder;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(pad, yCap);
  ctx.lineTo(largeur - pad, yCap);
  ctx.stroke();
  ctx.setLineDash([]);

  // Bande p5–p95 (aller sur p95, retour sur p5).
  ctx.fillStyle = colBande;
  ctx.beginPath();
  p95.forEach((v, i) => {
    const x = xAt(i);
    const y = yAt(v);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  for (let i = n - 1; i >= 0; i--) ctx.lineTo(xAt(i), yAt(p5[i]!));
  ctx.closePath();
  ctx.fill();

  // Ligne médiane p50.
  ctx.strokeStyle = colAccent;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  p50.forEach((v, i) => {
    const x = xAt(i);
    const y = yAt(v);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Labels d'index de trade (extrémités).
  ctx.fillStyle = colDim;
  ctx.font = POLICE_CANVAS;
  const yLabel = hauteur - 3;
  ctx.fillText("0", 2, yLabel);
  const texteFin = `${n - 1} trades`;
  ctx.fillText(texteFin, largeur - 2 - ctx.measureText(texteFin).width, yLabel);
}

/** Canvas du cône Monte-Carlo (DPR + ResizeObserver, patron `dessinerEquity`). */
function ConeCanvas({ mc, capital }: { mc: ResultatMonteCarlo; capital: number }) {
  const refCanvas = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = refCanvas.current;
    if (canvas === null) return;
    const redraw = (): void => dessinerCone(canvas, mc, capital);
    redraw();
    const ro = new ResizeObserver(redraw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [mc, capital]);
  return (
    <canvas
      ref={refCanvas}
      className="h-40 w-full rounded-md border border-border bg-bg"
      role="img"
      aria-label="Cône Monte-Carlo des percentiles d'équité par numéro de trade"
    />
  );
}

/**
 * Section Monte-Carlo sous l'equity : bouton de run (synchrone au clic — mesuré ~25 ms
 * pour 500 trades × 500 chemins, donc pas de Segmente/worker), cône p5/p50/p95 et
 * tableau de stats de risque. État LOCAL (convention de la fenêtre) ; l'invalidation à
 * chaque nouveau run est automatique : le bloc résultats est démonté (resultat → null),
 * ce qui détruit l'état MC local, puis remonté à neuf sur le run suivant.
 */
function MonteCarloSection({ resultat, busy }: { resultat: ResultatBacktest; busy: boolean }) {
  const [mc, setMc] = useState<ResultatMonteCarlo | null>(null);
  const [mode, setMode] = useState<"iid" | "blocs">("blocs");
  const [tailleBloc, setTailleBloc] = useState(5);
  const trades = resultat.trades;
  // Capital effectif du run (equity[0]) — pas le champ store, éditable après coup.
  const capital = resultat.equity[0]?.equity ?? 0;
  const assezDeTrades = trades.length >= MC_MIN_TRADES;
  const desactive = !assezDeTrades || busy;

  const lancer = (): void => {
    const pnls = trades.map((t) => t.pnl);
    setMc(monteCarloTrades(pnls, MC_CHEMINS, mulberry32(MC_SEED), capital, {
      mode,
      tailleBloc: mode === "blocs" ? Math.max(1, Math.min(trades.length, Math.floor(tailleBloc))) : 1,
    }));
  };

  return (
    <section className="space-y-2 rounded-md border border-border bg-bg px-3 py-2.5">
      <TitreSection
        extra={
          <button
            type="button"
            onClick={lancer}
            disabled={desactive}
            title={
              assezDeTrades
                ? `Simule ${MC_CHEMINS} réordonnancements des ${trades.length} trades (seed ${MC_SEED})`
                : `Au moins ${MC_MIN_TRADES} trades requis (${trades.length} disponibles)`
            }
            className={`${BTN_SECONDAIRE} disabled:opacity-40`}
          >
            {assezDeTrades ? `Monte-Carlo (${MC_CHEMINS})` : `Monte-Carlo (≥ ${MC_MIN_TRADES} trades)`}
          </button>
        }
      >
        Monte-Carlo · rééchantillonnage des PnL
      </TitreSection>

      <div className="flex flex-wrap items-center gap-2 text-[10px] text-text-dim">
        <label className="flex items-center gap-1">
          Bootstrap
          <Select value={mode} onChange={(e) => setMode(e.target.value as "iid" | "blocs")} aria-label="Mode Monte-Carlo">
            <option value="blocs">blocs contigus</option>
            <option value="iid">iid</option>
          </Select>
        </label>
        {mode === "blocs" && (
          <label className="flex items-center gap-1">
            Longueur
            <Input type="number" min={1} max={Math.max(1, trades.length)} value={tailleBloc} onChange={(e) => setTailleBloc(Number(e.target.value))} className="w-14 tabular-nums" aria-label="Longueur des blocs Monte-Carlo" />
          </label>
        )}
        <span>seed {MC_SEED} · DD en fraction du capital initial</span>
      </div>

      {mc !== null && (
        <div className="space-y-2">
          <ConeCanvas mc={mc} capital={capital} />
          <div className="grid grid-cols-3 gap-1.5">
            <TuileStat
              label="Equity p5"
              valeur={formatUsd(mc.equityFinale.p5)}
              ton={mc.equityFinale.p5 >= capital ? "up" : "down"}
              title="5e percentile de l'equity finale (scénario défavorable)"
            />
            <TuileStat
              label="Equity p50"
              valeur={formatUsd(mc.equityFinale.p50)}
              ton={mc.equityFinale.p50 >= capital ? "up" : "down"}
              title="Médiane de l'equity finale sur tous les chemins"
            />
            <TuileStat
              label="Equity p95"
              valeur={formatUsd(mc.equityFinale.p95)}
              ton={mc.equityFinale.p95 >= capital ? "up" : "down"}
              title="95e percentile de l'equity finale (scénario favorable)"
            />
            <TuileStat
              label="Max DD p95"
              valeur={formatPourcentage(mc.maxDrawdown.p95 * 100, 1)}
              ton="down"
              title="95e percentile du drawdown maximal, en % du capital initial"
            />
            <TuileStat
              label="P(chemin ≤ 0)"
              valeur={formatPourcentage(mc.probRuine * 100, 1)}
              ton={mc.probRuine > 0 ? "down" : undefined}
              title="Part des chemins ayant atteint une equity nulle ou négative au moins une fois"
            />
            <TuileStat
              label="P(final < 0)"
              valeur={formatPourcentage(mc.probFinaleNegative * 100, 1)}
              ton={mc.probFinaleNegative > 0 ? "down" : undefined}
              title="Part des chemins dont l'equity terminale est strictement négative"
            />
          </div>
        </div>
      )}
    </section>
  );
}

// ─────────────────────────── Table des trades ───────────────────────────

function ExcursionPct({ valeur, sens, partielle }: { valeur: number; sens: "mae" | "mfe"; partielle: boolean }) {
  return <span
    className={`text-right tabular-nums ${sens === "mae" ? "text-down" : "text-up"}`}
    title={partielle ? "Sortie intrabar : ordre des extrêmes inconnu. Borne confirmée sur les barres entièrement détenues, l'ouverture et le prix exécuté." : undefined}
  >{partielle ? (sens === "mae" ? "≤ " : "≥ ") : ""}{formatPct(valeur)}</span>;
}

const COLONNES_TRADES: ColonneTable<TradeResultat>[] = [
  {
    id: "funding",
    label: "Funding",
    align: "right",
    largeur: "0.8fr",
    triable: true,
    valeurTri: (tr) => tr.funding ?? 0,
    rendu: (tr) => <span className="text-right tabular-nums text-text-dim">{tr.funding === undefined ? "—" : formatDec(tr.funding)}</span>,
  },
  {
    id: "sens",
    label: "Sens",
    align: "left",
    largeur: "0.6fr",
    rendu: (tr) => (
      <span className={tr.sens === "long" ? "text-up" : "text-down"}>{tr.sens === "long" ? "L" : "S"}</span>
    ),
  },
  {
    id: "tempsEntree",
    label: "Entrée",
    align: "right",
    triable: true,
    valeurTri: (tr) => tr.tempsEntree,
    rendu: (tr) => (
      <span className="text-right tabular-nums text-text-dim">
        {formatDateHeure(tr.tempsEntree)}
        <span className="ml-1 text-text">{formatPrice(tr.prixEntree)}</span>
      </span>
    ),
  },
  {
    id: "sortie",
    label: "Sortie",
    align: "right",
    rendu: (tr) => (
      <span className="text-right tabular-nums text-text-dim">
        {formatDateHeure(tr.instantSortieEffectif ?? tr.tempsSortie)}
        <span className="ml-1 text-text">{formatPrice(tr.prixSortie)}</span>
        <span className="ml-1 text-[9px] uppercase">{RAISON_LABEL[tr.raison]}</span>
      </span>
    ),
  },
  {
    id: "dureeBarres",
    label: "Durée",
    align: "right",
    largeur: "0.7fr",
    triable: true,
    valeurTri: (tr) => tr.dureeBarres,
    rendu: (tr) => <span className="text-right tabular-nums text-text-dim">{tr.dureeBarres}</span>,
  },
  {
    id: "pnl",
    label: "PnL",
    align: "right",
    largeur: "0.9fr",
    triable: true,
    valeurTri: (tr) => tr.pnl,
    rendu: (tr) => (
      <span className={`text-right tabular-nums ${tr.pnl >= 0 ? "text-up" : "text-down"}`}>
        {formatDec(tr.pnl)}
      </span>
    ),
  },
  {
    id: "pnlPct",
    label: "PnL%",
    align: "right",
    largeur: "0.7fr",
    triable: true,
    valeurTri: (tr) => tr.pnlPct,
    rendu: (tr) => (
      <span className={`text-right tabular-nums ${tr.pnlPct >= 0 ? "text-up" : "text-down"}`}>
        {formatPct(tr.pnlPct)}
      </span>
    ),
  },
  {
    id: "maePct",
    label: "MAE",
    align: "right",
    largeur: "0.7fr",
    triable: true,
    valeurTri: (tr) => tr.maePct,
    rendu: (tr) => <ExcursionPct valeur={tr.maePct} sens="mae" partielle={tr.excursionsPartielles === true} />,
  },
  {
    id: "mfePct",
    label: "MFE",
    align: "right",
    largeur: "0.7fr",
    triable: true,
    valeurTri: (tr) => tr.mfePct,
    rendu: (tr) => <ExcursionPct valeur={tr.mfePct} sens="mfe" partielle={tr.excursionsPartielles === true} />,
  },
  {
    id: "r",
    label: "R",
    align: "right",
    largeur: "0.6fr",
    triable: true,
    valeurTri: (tr) => tr.r ?? Number.NEGATIVE_INFINITY,
    rendu: (tr) => (
      <span className={`text-right tabular-nums ${tr.r === null ? "text-text-dim" : tr.r >= 0 ? "text-up" : "text-down"}`}>
        {tr.r === null ? "—" : formatDec(tr.r)}
      </span>
    ),
  },
];

function TradesTable({ trades, symbol, tf }: { trades: TradeResultat[]; symbol: string; tf: Timeframe }) {
  const [tri, setTri] = useState<TriTable>({ colonne: "tempsEntree", dir: 1 });
  const triees = useMemo(() => trierLignes(trades, COLONNES_TRADES, tri), [trades, tri]);
  return (
    <TableTriable
      colonnes={COLONNES_TRADES}
      lignes={triees}
      tri={tri}
      onTri={setTri}
      cle={(tr) => `${tr.tempsEntree}-${tr.tempsSortie}-${tr.pnl}`}
      maxHauteur="34vh"
      vide="Aucun trade."
      // Clic sur une ligne → le chart se cale sur l'actif du run et centre l'entrée.
      // La primitive supportait déjà ce geste (le BRIEF s'en sert) ; la table du
      // backtest, elle, ne le fournissait pas — les trades restaient une liste morte.
      surClicLigne={(tr) =>
        navigateTo({ symbol, exchange: "binance", timeframe: tf, markTime: tr.tempsEntree, source: "Backtest" })
      }
    />
  );
}

// ─────────────────────────── Grille de statistiques ───────────────────────────

/**
 * En-tête des résultats : ce que le run décrit, et s'il décrit encore la configuration
 * affichée. Aucun setter du builder n'effaçait le résultat — on pouvait changer symbole,
 * pas de temps, règles et frais pendant que les neuf tuiles continuaient d'afficher le
 * run précédent, sans aucune marque. La seule trace était une note de 10 px qui ne
 * couvrait ni les règles ni les frais (revue du 2026-08-01 § 6.3).
 *
 * Deux boutons y vivent aussi : rejouer, et projeter les trades sur le graphe.
 */
function EnTeteResultat({ resultat }: { resultat: ResultatBacktest }) {
  const signature = useStore(backtestStore, (s) => s.signatureRun);
  const etat = useStore(backtestStore, (s) => s);
  const configRun = etat.configRunResultat ?? configCourante(etat);
  const perime = runPerime(signature, configCourante(etat));
  const marquesActives = useStore(btMarksStore, (s) => s.actif);
  const libellePlage = PLAGES.find((p) => p.id === configRun.plage)?.label ?? configRun.plage;
  const tronques = tradesTronques(resultat.trades.length);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <TitreSection>{resumeRun(configRun, resultat.trades.length, libellePlage)}</TitreSection>
        <div className="ml-auto flex items-center gap-1.5">
          <BoutonBascule
            actif={marquesActives}
            onClick={() => btMarksStore.getState().basculer()}
            title={
              marquesActives
                ? "Retirer les trades du graphe"
                : "Poser les trades de ce run sur le graphe (triangles creux)"
            }
          >
            Trades sur le chart
          </BoutonBascule>
        </div>
      </div>
      {perime && (
        <div className="rounded border border-warn/40 bg-warn/10 px-2 py-1 text-[11px] text-warn">
          La configuration a changé depuis ce run — ces chiffres décrivent la précédente.
          Relancer pour les mettre à jour.
        </div>
      )}
      {tronques > 0 && marquesActives && (
        <p className="text-[10px] text-text-dim">
          Sur le graphe, seuls les {MAX_MARQUEURS_BT} trades les plus récents de ce run sont
          posés — {tronques} de plus dans ce run.
        </p>
      )}
    </div>
  );
}

/**
 * Trois niveaux de lecture au lieu d'une nappe uniforme de neuf tuiles identiques : le
 * VERDICT (PnL net, pleine largeur), le RISQUE, puis le détail. Le chiffre-clé était en
 * quatrième position, sans emphase — le scan « chiffre-clé d'abord » n'existait pas
 * (revue du 2026-08-01 § 6.3).
 */
function StatsGrid({ resultat }: { resultat: ResultatBacktest }) {
  const s = resultat.stats;
  return (
    <section className="space-y-1.5">
      <TuileStat
        label="PnL net"
        valeur={`${formatDec(s.pnlTotal)} (${formatPct(s.pnlTotalPct)})`}
        ton={s.pnlTotal >= 0 ? "up" : "down"}
        disposition="inline"
      />
      <div className="grid grid-cols-3 gap-1.5">
        <TuileStat label="Drawdown max" valeur={formatPourcentage(s.maxDrawdownPct, 1)} ton="down" title="Plus forte baisse de l'équité aux clôtures, pertes latentes et frais inclus ; hors variations intrabar." />
        <TuileStat label="Facteur de profit" valeur={formatPF(s.profitFactor)} />
        <TuileStat label="Sharpe (annualisé)" valeur={formatDec(s.sharpe)} />
      </div>
      {resultat.fundingTotal !== undefined && (
        <p className="text-[10px] text-text-dim">
          Funding signé séparé des commissions : {formatDec(resultat.fundingTotal)} (positif = débit, négatif = crédit).
        </p>
      )}
      <div className="grid grid-cols-3 gap-1.5">
        <TuileStat label="Trades" valeur={String(s.nbTrades)} />
        <TuileStat label="Taux de réussite" valeur={formatPourcentage(s.winRatePct, 1)} />
        <TuileStat label="Exposition" valeur={formatPourcentage(s.expositionPct, 0)} />
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        <TuileStat label="Gain moyen" valeur={formatPct(s.gainMoyenPct)} ton="up" />
        <TuileStat label="Perte moyenne" valeur={formatPct(s.perteMoyennePct)} ton="down" />
        <TuileStat
          label="Expectancy R"
          valeur={s.expectancyR === null ? "—" : formatDec(s.expectancyR)}
          ton={s.expectancyR !== null && s.expectancyR < 0 ? "down" : s.expectancyR !== null ? "up" : undefined}
        />
      </div>
      <p
        className="text-[10px] text-text-dim"
        title="Excursions pendant la détention, en % du prix d'entrée. Les sorties intrabar ne retiennent que les excursions confirmées."
      >
        MAE moyenne <ExcursionPct valeur={s.maeMoyenPct} sens="mae" partielle={(s.nbExcursionsPartielles ?? 0) > 0} /> · MFE moyenne{" "}
        <ExcursionPct valeur={s.mfeMoyenPct} sens="mfe" partielle={(s.nbExcursionsPartielles ?? 0) > 0} /> — pire creux / meilleur pic pendant la détention,
        en % de l'entrée.
        {(s.nbExcursionsPartielles ?? 0) > 0 && <> {s.nbExcursionsPartielles} {s.nbExcursionsPartielles === 1 ? "trade à excursions partielles" : "trades à excursions partielles"} : moyennes bornées.</>}
      </p>
      {s.expectancyR !== null && (
        <p className="text-[10px] text-text-dim">
          R net (frais + slippage), risque initial = distance au stop à l'entrée · n={s.nbTradesR} · ΣR={formatDec(s.sommeR)}
        </p>
      )}
    </section>
  );
}

// ─────────────────────────── Section walk-forward ───────────────────────────

/** Colonne d'une moitié : bornes de dates, puis les mêmes lectures que la grille globale. */
function ColonneMoitie({ titre, m }: { titre: string; m: StatsMoitie }) {
  const peuDeTrades = m.nbTrades < MC_MIN_TRADES;
  return (
    <div
      className={`space-y-1 ${peuDeTrades ? "opacity-60" : ""}`}
      title={peuDeTrades ? `Moins de ${MC_MIN_TRADES} trades : lecture indicative` : undefined}
    >
      <p className="text-[10px] text-text-dim">
        {titre} · {formatDateCourte(m.debut)} → {formatDateCourte(m.fin)}
      </p>
      <TuileStat
        label="PnL net"
        valeur={`${formatDec(m.pnlTotal)} (${formatPct(m.pnlTotalPct)})`}
        ton={m.pnlTotal >= 0 ? "up" : "down"}
        disposition="inline"
      />
      <TuileStat label="Trades" valeur={String(m.nbTrades)} disposition="inline" />
      <TuileStat label="Taux de réussite" valeur={formatPourcentage(m.winRatePct, 1)} disposition="inline" />
      <TuileStat label="Facteur de profit" valeur={formatPF(m.profitFactor)} disposition="inline" />
      <TuileStat label="Drawdown max" valeur={formatPourcentage(m.maxDrawdownPct, 1)} ton="down" disposition="inline" />
      <TuileStat
        label="Expectancy R"
        valeur={m.expectancyR === null ? "—" : formatDec(m.expectancyR)}
        ton={m.expectancyR !== null && m.expectancyR < 0 ? "down" : m.expectancyR !== null ? "up" : undefined}
        disposition="inline"
      />
    </div>
  );
}

/**
 * Tenue par moitié temporelle : la frontière est la bougie médiane du run, chaque moitié
 * est agrégée séparément par `partagerResultatMoities` (@axiom/backtest, pur). Un edge
 * qui ne tient que sur une moitié est suspect d'ajustement à l'échantillon. Ce n'est PAS
 * une optimisation in/out-of-sample (aucun paramètre n'est réglé sur la 1re moitié) :
 * juste un découpage du run déjà exécuté, sans second calcul.
 */
function WalkForwardSection({ partage }: { partage: PartageMoities }) {
  return (
    <section className="space-y-2 rounded-md border border-border bg-bg px-3 py-2.5">
      <TitreSection>Tenue par moitié · walk-forward</TitreSection>
      <div className="grid grid-cols-2 gap-1.5">
        <ColonneMoitie titre="1re moitié" m={partage.m1} />
        <ColonneMoitie titre="2e moitié" m={partage.m2} />
      </div>
      <NoteSource>
        Frontière = bougie médiane du run ({formatDateHeure(partage.frontiere)}), tracée en pointillés sur
        l'équité. Un trade est rangé par sa date d'entrée ; le PnL est rapporté à l'équité au début de
        chaque moitié et le drawdown recalculé dans la moitié. Une moitié sous {MC_MIN_TRADES} trades est grisée.
      </NoteSource>
    </section>
  );
}

// ─────────────────────────── Panneau principal ───────────────────────────

export function BacktestWindow() {
  const symbol = useStore(backtestStore, (s) => s.symbol);
  const tf = useStore(backtestStore, (s) => s.tf);
  const plage = useStore(backtestStore, (s) => s.plage);
  const direction = useStore(backtestStore, (s) => s.direction);
  const tailleFixe = useStore(backtestStore, (s) => s.tailleFixe);
  const stopPct = useStore(backtestStore, (s) => s.stopPct);
  const targetPct = useStore(backtestStore, (s) => s.targetPct);
  const stopAtr = useStore(backtestStore, (s) => s.stopAtr);
  const risquePct = useStore(backtestStore, (s) => s.risquePct);
  const fraisPct = useStore(backtestStore, (s) => s.fraisPct);
  const slippagePct = useStore(backtestStore, (s) => s.slippagePct);
  const capitalInitial = useStore(backtestStore, (s) => s.capitalInitial);
  const modeFunding = useStore(backtestStore, (s) => s.modeFunding);
  const intrabar = useStore(backtestStore, (s) => s.intrabar);
  const couvertureFunding = useStore(backtestStore, (s) => s.couvertureFunding);
  const reglesEntree = useStore(backtestStore, (s) => s.reglesEntree);
  const reglesSortie = useStore(backtestStore, (s) => s.reglesSortie);

  const setSymbol = useStore(backtestStore, (s) => s.setSymbol);
  const setTf = useStore(backtestStore, (s) => s.setTf);
  const setPlage = useStore(backtestStore, (s) => s.setPlage);
  const setDirection = useStore(backtestStore, (s) => s.setDirection);
  const setTailleFixe = useStore(backtestStore, (s) => s.setTailleFixe);
  const setStopPct = useStore(backtestStore, (s) => s.setStopPct);
  const setTargetPct = useStore(backtestStore, (s) => s.setTargetPct);
  const setStopAtr = useStore(backtestStore, (s) => s.setStopAtr);
  const setRisquePct = useStore(backtestStore, (s) => s.setRisquePct);
  const setFraisPct = useStore(backtestStore, (s) => s.setFraisPct);
  const setSlippagePct = useStore(backtestStore, (s) => s.setSlippagePct);
  const setCapitalInitial = useStore(backtestStore, (s) => s.setCapitalInitial);
  const setModeFunding = useStore(backtestStore, (s) => s.setModeFunding);
  const setIntrabar = useStore(backtestStore, (s) => s.setIntrabar);
  const addEntree = useStore(backtestStore, (s) => s.addEntree);
  const updateEntree = useStore(backtestStore, (s) => s.updateEntree);
  const removeEntree = useStore(backtestStore, (s) => s.removeEntree);
  const addSortie = useStore(backtestStore, (s) => s.addSortie);
  const updateSortie = useStore(backtestStore, (s) => s.updateSortie);
  const removeSortie = useStore(backtestStore, (s) => s.removeSortie);

  const userPresets = useStore(backtestStore, (s) => s.userPresets);
  const loadPreset = useStore(backtestStore, (s) => s.loadPreset);
  const savePreset = useStore(backtestStore, (s) => s.savePreset);
  const deletePreset = useStore(backtestStore, (s) => s.deletePreset);

  const phase = useStore(backtestStore, (s) => s.phase);
  const progress = useStore(backtestStore, (s) => s.progress);
  const resultat = useStore(backtestStore, (s) => s.resultat);
  const configRunResultat = useStore(backtestStore, (s) => s.configRunResultat);
  const requeteLab = useStore(backtestStore, (s) => s.requeteLab);
  const perime = useStore(backtestStore, s => runPerime(s.signatureRun, configCourante(s)));
  const erreurHistorique = useStore(backtestHistoryStore, (s) => s.erreurSauvegarde);
  // Découpage walk-forward du run courant (pur, O(bougies + trades)) — partagé entre la
  // ligne de frontière de l'équité et la section « Tenue par moitié ».
  const partage = useMemo(() => (resultat === null ? null : partagerResultatMoities(resultat)), [resultat]);
  const error = useStore(backtestStore, (s) => s.error);
  const note = useStore(backtestStore, (s) => s.note);
  const nbBougiesChargees = useStore(backtestStore, (s) => s.nbBougiesChargees);
  const run = useStore(backtestStore, (s) => s.run);
  const charger2ans1d = useStore(backtestStore, (s) => s.charger2ans1d);
  const cancel = useStore(backtestStore, (s) => s.cancel);

  const [presetName, setPresetName] = useState("");
  const [historiqueOuvert, setHistoriqueOuvert] = useState(false);
  const busy = phase === "chargement" || phase === "calcul";
  const pctProgress =
    progress.cible > 0 ? Math.min(100, (progress.recuperees / progress.cible) * 100) : 0;
  /** Série trop courte pour un BT journalier fiable (seuil G100 C3). */
  const profondeurInsuffisante =
    nbBougiesChargees !== null && nbBougiesChargees < SEUIL_PROFONDEUR_BT;

  return (
    <>
      <EnTeteFenetre
        mnemo="BT"
        titre="Backtest"
        sousTitre={intrabar ? "Bougies clôturées · exécution open+1 · stop/objectif intrabar" : "Bougies clôturées · exécution open+1 · pas d'intrabar"}
      />

      <div className="axiom-backtest space-y-3 px-4 py-3">
        {/* Presets */}
        <section className="space-y-2">
          <TitreSection>Stratégies</TitreSection>
          <div className="flex flex-wrap gap-1.5">
            {BUILTIN_STRATEGIES.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => loadPreset(p.id)}
                className={BTN_SECONDAIRE}
              >
                {p.name}
              </button>
            ))}
            {userPresets.map((p) => (
              <Chip key={p.id} onRetirer={() => deletePreset(p.id)} retirerLabel={`Supprimer le preset ${p.name}`}>
                <button type="button" onClick={() => loadPreset(p.id)} className="transition hover:text-text">
                  {p.name}
                </button>
              </Chip>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <Input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Nom de la stratégie…"
              className="flex-1"
            />
            <button
              type="button"
              onClick={() => {
                savePreset(presetName);
                setPresetName("");
              }}
              disabled={presetName.trim().length === 0}
              className={`${BTN_SECONDAIRE} disabled:opacity-40`}
            >
              Enregistrer
            </button>
          </div>
        </section>

        {/* Marché & plage */}
        <section className="space-y-2 rounded-md border border-border bg-bg px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 text-[10px] text-text-dim">
              Symbole
              <Input
                type="text"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                className="w-28"
                aria-label="Symbole"
              />
            </label>
            <label className="flex items-center gap-1 text-[10px] text-text-dim">
              Funding
              <Select value={modeFunding} onChange={(e) => setModeFunding(e.target.value as "aucun" | "binance-reel")} aria-label="Modèle de funding">
                <option value="aucun">non appliqué (spot)</option>
                <option value="binance-reel">réel Binance perp</option>
              </Select>
            </label>
            <button
              type="button"
              onClick={importerDepuisChart}
              className="rounded border border-border px-2 py-1 text-[10px] text-text-dim transition hover:text-text"
              title="Reprendre le symbole et le TF du graphe"
            >
              ↧ du chart
            </button>
            <label className="flex items-center gap-1 text-[10px] text-text-dim">
              TF
              <Select
                value={tf}
                onChange={(e) => setTf(e.target.value as (typeof BACKTEST_TIMEFRAMES)[number])}
                aria-label="Timeframe"
              >
                {BACKTEST_TIMEFRAMES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </label>
            <label className="flex items-center gap-1 text-[10px] text-text-dim">
              Plage
              <Select
                value={plage}
                onChange={(e) => setPlage(e.target.value as (typeof PLAGES)[number]["id"])}
                aria-label="Plage historique"
              >
                {PLAGES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </label>
            <button
              type="button"
              onClick={charger2ans1d}
              disabled={busy}
              className={`${BTN_SECONDAIRE} disabled:opacity-40`}
              title="Précharge ~2 ans de bougies journalières (Binance → cache daemon)"
            >
              Charger 2 ans 1d
            </button>
          </div>
          {modeFunding === "binance-reel" && (
            <p className="text-[10px] text-text-dim">
              Funding réglé USDⓈ-M avec mark fourni au règlement ; règlement avant fills à timestamp égal.
              {couvertureFunding === null
                ? " Le calcul s'arrête au dernier mois clos ; le run échoue si les archives ou un règlement REST ne concordent pas."
                : ` Couverture vérifiée sur ${couvertureFunding.moisArchives.join(", ")} : ${couvertureFunding.nombre} règlements entre ${formatDateHeure(couvertureFunding.debutMs)} et ${formatDateHeure(couvertureFunding.finMs)} (cadences archivées : ${couvertureFunding.intervallesHeures.length > 0 ? couvertureFunding.intervallesHeures.map((heures) => `${heures} h`).join(", ") : "aucune échéance"}).`}
            </p>
          )}
          {profondeurInsuffisante && (
            <p className="text-[11px] text-down" role="status">
              Historique insuffisant : {nbBougiesChargees} bougie
              {nbBougiesChargees === 1 ? "" : "s"} (minimum recommandé {SEUIL_PROFONDEUR_BT},
              run possible dès {MIN_BOUGIES}). Clique « Charger 2 ans 1d » pour précharger ~730
              barres journalières via Binance (cache daemon).
            </p>
          )}
        </section>

        {/* Règles */}
        <RulesSection
          titre="Règles d'entrée (toutes vraies)"
          conditions={reglesEntree}
          onAdd={addEntree}
          onUpdate={updateEntree}
          onRemove={removeEntree}
          videLabel="Aucune règle d'entrée → aucun trade."
        />
        <RulesSection
          titre={
            direction === "les-deux" ? "Règles de sortie / signal short (toutes vraies)" : "Règles de sortie (toutes vraies)"
          }
          conditions={reglesSortie}
          onAdd={addSortie}
          onUpdate={updateSortie}
          onRemove={removeSortie}
          videLabel="Aucune règle de sortie → clôture par stop/objectif/fin de données."
        />

        {/* Paramètres d'exécution */}
        <section className="space-y-2 rounded-md border border-border bg-bg px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <label className="flex items-center gap-1 text-[10px] text-text-dim">
              Direction
              <Select
                value={direction}
                onChange={(e) => setDirection(e.target.value as Direction)}
                aria-label="Direction"
              >
                <option value="long">Long</option>
                <option value="short">Short</option>
                <option value="les-deux">Les deux (retournement)</option>
              </Select>
            </label>
            <label className="flex items-center gap-1 text-[10px] text-text-dim">
              Taille
              <Input
                type="number"
                value={tailleFixe}
                onChange={(e) => setTailleFixe(Number(e.target.value))}
                className="w-20 tabular-nums"
                aria-label="Taille fixe (notionnel)"
              />
            </label>
            <label className="flex items-center gap-1 text-[10px] text-text-dim">
              Capital
              <Input
                type="number"
                value={capitalInitial}
                onChange={(e) => setCapitalInitial(Number(e.target.value))}
                className="w-24 tabular-nums"
                aria-label="Capital initial"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <label className="flex items-center gap-1 text-[10px] text-text-dim">
              Frais %
              <Input
                type="number"
                step="0.01"
                value={fraisPct}
                onChange={(e) => setFraisPct(Number(e.target.value))}
                className="w-16 tabular-nums"
                aria-label="Frais en pourcentage"
              />
            </label>
            <label className="flex items-center gap-1 text-[10px] text-text-dim">
              Slippage %
              <Input
                type="number"
                step="0.01"
                value={slippagePct}
                onChange={(e) => setSlippagePct(Number(e.target.value))}
                className="w-16 tabular-nums"
                aria-label="Slippage en pourcentage"
              />
            </label>
            <label
              className="flex items-center gap-1 text-[10px] text-text-dim"
              title="Stop et objectif jugés sur le high/low de chaque barre détenue (au niveau touché, ou à l'ouverture si la barre ouvre au-delà). Stop prioritaire si les deux sont touchés dans la même barre. Décoché : évaluation à la clôture, comme avant."
            >
              <input
                type="checkbox"
                checked={intrabar}
                onChange={(e) => setIntrabar(e.target.checked)}
                aria-label="Stops et objectifs intrabar (high/low)"
              />
              Intrabar
            </label>
            <label className="flex items-center gap-1 text-[10px] text-text-dim">
              Stop
              <Select
                value={stopAtr !== null ? "atr" : stopPct !== null ? "pct" : "aucun"}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "aucun") {
                    setStopPct(null);
                    setStopAtr(null);
                  } else if (v === "pct") {
                    setStopPct(5);
                  } else {
                    setStopAtr({ length: 14, mult: 2 });
                  }
                }}
                aria-label="Type de stop"
              >
                <option value="aucun">aucun</option>
                <option value="pct">%</option>
                <option value="atr">ATR</option>
              </Select>
              {stopPct !== null && (
                <Input
                  type="number"
                  step="0.1"
                  value={stopPct}
                  onChange={(e) => setStopPct(Number(e.target.value))}
                  className="w-14 tabular-nums"
                  aria-label="Stop en pourcentage"
                />
              )}
              {stopAtr !== null && (
                <>
                  <Input
                    type="number"
                    value={stopAtr.length}
                    onChange={(e) => setStopAtr({ ...stopAtr, length: Number(e.target.value) })}
                    className="w-12 tabular-nums"
                    aria-label="Longueur ATR"
                    title="Longueur ATR"
                  />
                  ×
                  <Input
                    type="number"
                    step="0.1"
                    value={stopAtr.mult}
                    onChange={(e) => setStopAtr({ ...stopAtr, mult: Number(e.target.value) })}
                    className="w-12 tabular-nums"
                    aria-label="Multiple ATR"
                    title="Multiple ATR"
                  />
                </>
              )}
            </label>
            <label className="flex items-center gap-1 text-[10px] text-text-dim" title={stopPct === null && stopAtr === null ? "Requiert un stop" : undefined}>
              Risque %
              <Input
                type="number"
                step="0.1"
                value={risquePct ?? 0}
                disabled={stopPct === null && stopAtr === null}
                onChange={(e) => setRisquePct(Number(e.target.value) || null)}
                className="w-14 tabular-nums"
                aria-label="Risque en pourcentage du capital"
              />
            </label>
            <button
              type="button"
              className={BTN_SECONDAIRE}
              title="Pré-remplit risque % et capital depuis l'outil POSITION (lecture seule)"
              onClick={() => {
                const r = risqueStore.getState();
                if (stopPct === null && stopAtr === null) setStopPct(5);
                setRisquePct(r.risquePct);
                if (r.capital !== null) setCapitalInitial(r.capital);
              }}
            >
              Reprendre RISQUE
            </button>
            <label className="flex items-center gap-1 text-[10px] text-text-dim">
              <input
                type="checkbox"
                checked={targetPct !== null}
                onChange={(e) => setTargetPct(e.target.checked ? 10 : null)}
                aria-label="Activer l'objectif"
              />
              Objectif %
              <Input
                type="number"
                step="0.1"
                value={targetPct ?? 0}
                disabled={targetPct === null}
                onChange={(e) => setTargetPct(Number(e.target.value))}
                className="w-14 tabular-nums"
                aria-label="Objectif en pourcentage"
              />
            </label>
          </div>
        </section>

        {/* Contrôle du run */}
        <section className="space-y-2">
          <div className="flex items-center gap-2">
            {busy ? (
              <Bouton variante="danger" onClick={cancel}>
                Annuler
              </Bouton>
            ) : (
              <Bouton variante="primaire" onClick={run}>
                Lancer le backtest
              </Bouton>
            )}
            <span className="text-[11px] text-text-dim">{phaseLabel(phase)}</span>
            {phase === "chargement" && progress.cible > 0 && (
              <span className="tabular-nums text-[11px] text-text-dim">
                {progress.recuperees}/{progress.cible} bougies
              </span>
            )}
          </div>

          {phase === "chargement" && progress.cible > 0 && (
            <BarreProgression fraction={pctProgress / 100} ariaLabel="Chargement de l'historique" />
          )}

          {note !== null && <p className="text-[10px] text-text-dim">{note}</p>}
          {error !== null && <ErreurBloc>{error}</ErreurBloc>}
          <NoteSource>
            Honnêteté : signaux sur bougies CLÔTURÉES, exécution à l'OPEN de la bougie suivante,{" "}
            {intrabar
              ? "stop/objectif sur le high/low des barres détenues (au niveau touché, stop prioritaire dans la même barre)."
              : "stop/objectif évalués à la clôture puis exécutés à l'open suivant (pas d'intrabar)."}{" "}
            Frais et slippage appliqués aux deux côtés. Simulation sur des données passées : une mesure, pas une promesse.
          </NoteSource>
        </section>

        {/* Résultats */}
        {resultat !== null && phase === "done" && (
          <div className="space-y-3">
            <EnTeteResultat resultat={resultat} />
            <StatsGrid resultat={resultat} />
            <EquityCanvas resultat={resultat} frontiere={partage?.frontiere ?? null} />
            {partage !== null && <WalkForwardSection partage={partage} />}
            {requeteLab && <StrategyLab key={requeteLab.runId} base={requeteLab} reference={resultat.stats} perime={perime} />}
            <MonteCarloSection resultat={resultat} busy={busy} />
            <TradeAnalytics trades={resultat.trades} />
            <TradesTable trades={resultat.trades} symbol={configRunResultat?.symbol ?? symbol} tf={configRunResultat?.tf ?? tf} />
          </div>
        )}
        <section className="space-y-2">
          <button type="button" className={BTN_SECONDAIRE} aria-expanded={historiqueOuvert} onClick={() => setHistoriqueOuvert((v) => !v)}>
            {historiqueOuvert ? "Fermer versions et historique" : "Ouvrir versions et historique"}
          </button>
          {erreurHistorique !== null && !historiqueOuvert && <div role="alert"><ErreurBloc>{erreurHistorique}</ErreurBloc></div>}
          {historiqueOuvert && <Suspense fallback={<p className="text-xs text-text-dim">Chargement de l'historique…</p>}><BacktestHistory /></Suspense>}
        </section>
      </div>
    </>
  );
}
