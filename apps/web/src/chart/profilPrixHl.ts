import { ActionType, DomPosition, type Bounding, type Chart } from "klinecharts";
import { lireTokensCanvas } from "../lib/canvasTokens";
import { formatUsd } from "../lib/format";
import { marketStore } from "../store/market";
import { profilPrixHlStore, type ProjectionPrixHl } from "../store/profilPrixHl";
import { themeStore } from "../store/theme";
import { lignesVisiblesHl, periodePrixHl, preparerPrixHl, selectionnerPrixHl, type LignePrixHl } from "./profilPrixHlCalcul";

const PANE = "candle_pane";
const ACTIONS = [ActionType.OnDataReady, ActionType.OnScroll, ActionType.OnZoom,
  ActionType.OnPaneDrag, ActionType.OnVisibleRangeChange];
const prix = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 10 });
const intervalle = (min: number, max: number) =>
  "$" + prix.format(min) + (min !== max ? " – $" + prix.format(max) : "");

function texte(classe: string, contenu = "") {
  const el = document.createElement("div");
  el.className = classe;
  el.textContent = contenu;
  return el;
}

/** Vue figée du filtre FUT sur le pane principal. Aucun point n'est injecté
 * dans les bougies ni dans les bornes de l'axe. Seule la croix intercepte le pointeur. */
export class ProfilPrixHlController {
  private readonly groupes;
  private readonly calque = texte("absolute inset-0 pointer-events-none overflow-hidden");
  private readonly canvas = document.createElement("canvas");
  private readonly legende = texte("absolute rounded-lg border border-border bg-surface/95 px-2 py-1 text-[11px] leading-4 text-text tabular-nums shadow-sm");
  private readonly lecture = texte("mt-0.5 font-medium");
  private readonly montants = texte("flex flex-wrap gap-x-2 font-semibold");
  private readonly longs = texte("text-up");
  private readonly shorts = texte("text-down");
  private readonly observer: ResizeObserver;
  private readonly bandeau: HTMLElement | null;
  private readonly desabonner: (() => void)[];
  private frame = 0;
  private y?: number;
  private lignes: LignePrixHl[] = [];
  private index = -1;

  constructor(private readonly chart: Chart, private readonly container: HTMLElement, profil: ProjectionPrixHl) {
    this.groupes = preparerPrixHl(profil.niveaux);
    this.calque.dataset.profilPrixHl = profil.mode;
    this.canvas.style.zIndex = "4";
    this.legende.style.zIndex = "11";
    this.canvas.className = "absolute inset-0";
    this.canvas.setAttribute("aria-hidden", "true");
    const titre = profil.mode === "executions" ? "Liquidations exécutées" : "Seuils de liquidation";
    const sens = new Set(profil.niveaux.map(n => n.sens));
    const filtre = sens.size === 2 ? "" : sens.has("long") ? " · Longs" : " · Shorts";
    const fermer = document.createElement("button");
    fermer.type = "button";
    fermer.className = "pointer-events-auto absolute right-0 top-0 h-8 w-8 rounded-md text-base text-text-dim hover:bg-bg hover:text-text";
    fermer.setAttribute("aria-label", "Masquer le profil Hyperliquid");
    fermer.textContent = "×";
    fermer.onclick = () => profilPrixHlStore.getState().projeter(null);
    this.montants.append(this.longs, this.shorts);
    this.legende.append(
      texte("font-semibold pr-6", "HL · " + profil.coin + " · " + titre + filtre),
      texte("text-text-dim pr-6", (profil.mode === "executions" ? "Filtre · " : "")
        + periodePrixHl(profil.mode, profil.depuis, profil.jusqua) + (profil.parAdresse ? " · 1 compte" : "")),
      this.lecture, this.montants, fermer,
    );
    this.lecture.onkeydown = this.clavier;
    this.calque.append(this.canvas, this.legende);
    container.append(this.calque);
    this.observer = new ResizeObserver(this.onViewport);
    this.observer.observe(container);
    this.bandeau = container.querySelector("[data-chart-entete]");
    if (this.bandeau) this.observer.observe(this.bandeau);
    const pane = chart.getDom(PANE, DomPosition.Main);
    if (pane) this.observer.observe(pane);
    for (const action of ACTIONS) chart.subscribeAction(action, this.onViewport);
    this.desabonner = [
      themeStore.subscribe(this.onViewport),
      marketStore.subscribe((m, avant) => { if (m.dataLoad !== avant.dataLoad) this.onViewport(); }),
    ];
    container.addEventListener("pointermove", this.pointeur);
    container.addEventListener("pointerdown", this.pointeur);
    container.addEventListener("pointerleave", this.sortie);
    // Le moteur recadre aussi Y sans annoncer de changement sur l'axe du temps.
    container.addEventListener("pointerup", this.onViewport);
    container.addEventListener("dblclick", this.onViewport);
    this.onViewport();
  }

  dispose() {
    for (const action of ACTIONS) this.chart.unsubscribeAction(action, this.onViewport);
    this.desabonner.forEach(f => f());
    this.observer.disconnect();
    this.container.removeEventListener("pointermove", this.pointeur);
    this.container.removeEventListener("pointerdown", this.pointeur);
    this.container.removeEventListener("pointerleave", this.sortie);
    this.container.removeEventListener("pointerup", this.onViewport);
    this.container.removeEventListener("dblclick", this.onViewport);
    cancelAnimationFrame(this.frame);
    this.calque.remove();
  }

  readonly onViewport = () => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.actualiser(); });
  };

  private readonly pointeur = (ev: PointerEvent) => {
    if (this.legende.contains(ev.target as Node)) return;
    const rect = this.container.getBoundingClientRect();
    const pane = this.chart.getSize(PANE, DomPosition.Main);
    const y = ev.clientY - rect.top;
    this.y = pane && y >= pane.top && y < pane.top + pane.height ? y : undefined;
    if (ev.buttons || this.index !== selectionnerPrixHl(this.lignes, this.y)) this.onViewport();
  };

  private readonly sortie = (ev: PointerEvent) => {
    if (ev.pointerType !== "touch") { this.y = undefined; this.onViewport(); }
  };

  private readonly clavier = (ev: KeyboardEvent) => {
    const delta = ev.key === "ArrowDown" ? 1 : ev.key === "ArrowUp" ? -1 : 0;
    if (!delta || !this.lignes.length) return;
    ev.stopPropagation();
    ev.preventDefault();
    this.y = this.lignes[this.index + delta]?.y ?? this.y;
    this.onViewport();
  };

  private actualiser() {
    const main = this.chart.getSize(PANE, DomPosition.Main);
    const largeur = this.container.clientWidth, hauteur = this.container.clientHeight;
    const bas = main && main.height ? main.top + main.height : hauteur;
    this.legende.style.bottom = Math.max(5, hauteur - bas + 6) + "px";
    this.legende.style.left = (main?.left ?? 0) + 6 + "px";
    this.legende.style.maxWidth = Math.max(0, (main?.width || largeur) - 12) + "px";
    const pret = marketStore.getState().dataLoad.status === "ready" && this.chart.getDataList().length > 0;
    this.lignes = [];
    if (pret && main && main.height && main.width) {
      const points = this.chart.convertToPixel(this.groupes.map(n => ({ value: n.prix })), {
        paneId: PANE, absolute: true,
      });
      const pixels = (Array.isArray(points) ? points : [points]).map(p => p.y ?? NaN);
      // Sur téléphone le bandeau peut couvrir toute la largeur du graphe.
      // Éviter de sélectionner une tranche masquée sous les chiffres du cours.
      let haut = main.top;
      if (this.bandeau && this.bandeau.offsetLeft + this.bandeau.offsetWidth > main.left + main.width * 0.79) {
        haut = Math.max(haut, this.bandeau.offsetTop + this.bandeau.offsetHeight + 3);
      }
      this.lignes = lignesVisiblesHl(this.groupes, pixels, haut, main.top + main.height - haut);
    }
    this.index = selectionnerPrixHl(this.lignes, this.y);
    const selection = this.lignes[this.index];
    this.canvas.hidden = this.montants.hidden = !selection;
    this.lecture.tabIndex = selection ? 0 : -1;
    if (!main || !selection) {
      const min = Math.min(...this.groupes.map(p => p.min));
      const max = Math.max(...this.groupes.map(p => p.max));
      this.lecture.textContent = pret
        ? "Hors champ · " + intervalle(min, max) + " · élargissez la période."
        : "Bougies indisponibles";
      this.longs.textContent = this.shorts.textContent = "";
      return;
    }
    this.lecture.title = "Survolez le graphique ou utilisez les flèches haut et bas pour lire les niveaux.";
    this.lecture.textContent = intervalle(selection.min, selection.max);
    this.longs.textContent = selection.nbLong ? "Longs " + formatUsd(selection.long) : "";
    this.shorts.textContent = selection.nbShort ? "Shorts " + formatUsd(selection.short) : "";
    this.tracer(main, selection);
  }

  private tracer(main: Bounding, selection: LignePrixHl) {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    const { left, top, width, height } = main;
    const dpr = Math.max(1, window.devicePixelRatio);
    const w = Math.round(width * dpr), h = Math.round(height * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.canvas.style.width = width + "px";
      this.canvas.style.height = height + "px";
    }
    this.canvas.style.left = left + "px";
    this.canvas.style.top = top + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const couleurs = lireTokensCanvas(["--up", "--down", "--text-dim", "--surface", "--text"]);
    const max = Math.max(...this.lignes.map(n => n.long + n.short));
    const longueur = Math.min(175, width * 0.21);
    const x = width - 3;
    const y = Math.round(selection.y - top);
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = couleurs["--text-dim"]!;
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(x, y + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
    for (const ligne of this.lignes) {
      const actif = ligne === selection;
      ctx.globalAlpha = actif ? 1 : 0.76;
      const epaisseur = actif ? 6 : 4;
      const haut = Math.round(ligne.y - top) - epaisseur / 2;
      const l = ligne.long ? Math.max(2, ligne.long * longueur / max) : 0;
      const s = ligne.short ? Math.max(2, ligne.short * longueur / max) : 0;
      ctx.fillStyle = couleurs["--up"]!;
      ctx.fillRect(x - l - s, haut, l, epaisseur);
      ctx.fillStyle = couleurs["--down"]!;
      ctx.fillRect(x - s, haut, s, epaisseur);
    }
    ctx.globalAlpha = 1;
    if (width < 480 || y < 12 || y > height - 12) return;
    const label = intervalle(selection.min, selection.max);
    ctx.font = "600 11px system-ui, sans-serif";
    const taille = ctx.measureText(label).width + 12;
    const debut = x - longueur - taille - 10;
    ctx.fillStyle = couleurs["--surface"]!;
    ctx.beginPath();
    ctx.roundRect(debut, y - 10, taille, 20, 4);
    ctx.fill();
    ctx.fillStyle = couleurs["--text"]!;
    ctx.textBaseline = "middle";
    ctx.fillText(label, debut + 6, y);
  }
}
