import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useStore } from "zustand";
import { formatSyntheticLabel, parseSyntheticSymbol } from "../data/synthetic";
import { chartLayoutStore, type ChartLayoutMode } from "../store/chart-layout";
import { chartStyleStore, type ChartMode } from "../store/chartStyle";
import { marketStore } from "../store/market";
import { pousserToast } from "../store/toasts";
import {
  appliquerPresetMetier,
  DEFAULT_WORKSPACE_ID,
  PRESETS_METIERS_WORKSPACES,
  workspacesStore,
  type Workspace,
  type PresetMetierWorkspace,
} from "../store/workspaces";
import { ChartActions } from "./ChartActions";
import { TerminalIcon } from "./TerminalIcon";
import { declencherImportSauvegarde, exporterSauvegardeAvecFeedback } from "./workspaceBackup";
import "./WorkspacePanel.css";

const GRILLES = {
  "1": "Solo",
  "2h": "Côte à côte",
  "2v": "Empilés",
  "2x2": "Grille 2×2",
} as const;
const TRACES: Record<ChartMode, string> = { candles: "Bougies", line: "Courbe" };

type Edition =
  | { action: "Créer" }
  | { action: "Renommer" | "Supprimer" | "Actualiser" | "Rétablir"; espace: Workspace }
  | { action: "Remplacer"; espace: Workspace; preset: PresetMetierWorkspace };

function Miniature({ grille }: { grille: ChartLayoutMode }) {
  const colonnes = grille === "2h" || grille === "2x2";
  const lignes = grille === "2v" || grille === "2x2";
  const largeur = colonnes ? 21 : 45;
  const hauteur = lignes ? 13 : 29;
  return (
    <svg aria-hidden="true" width="46" height="30" viewBox="0 0 46 30" stroke="currentColor">
      <rect x=".5" y=".5" width={largeur} height={hauteur} rx="2" fill="currentColor" fillOpacity=".24" />
      {colonnes && <rect x="24.5" y=".5" width={largeur} height={hauteur} rx="2" fill="none" />}
      {lignes && <rect x=".5" y="16.5" width={largeur} height={hauteur} rx="2" fill="none" />}
      {colonnes && lignes && <rect x="24.5" y="16.5" width={largeur} height={hauteur} rx="2" fill="none" />}
    </svg>
  );
}

function marche(symbol: string, timeframe: string) {
  const ratio = parseSyntheticSymbol(symbol);
  return `${ratio ? formatSyntheticLabel(ratio) : symbol} · ${timeframe}`;
}

/** Les flèches horizontales parcourent une rangée sans décaler le graphe derrière. */
function parcourir(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  if (!(event.target instanceof HTMLButtonElement)) return;
  event.preventDefault();
  event.stopPropagation();
  const voisin = event.key === "ArrowLeft" ? event.target.previousElementSibling : event.target.nextElementSibling;
  if (voisin instanceof HTMLButtonElement) voisin.focus();
}

const STOCKAGE_BLOQUE = "Stockage local indisponible. Les modifications de vos espaces seront perdues au rechargement.";

/** Si le panneau reste ouvert, son alerte visible remplace le toast de réussite. */
function confirmer(message?: string, fermeture = false) {
  if (workspacesStore.getState().erreurStockage) {
    if (fermeture) pousserToast(STOCKAGE_BLOQUE, undefined, 6000);
  } else if (message) pousserToast(message);
}

function chargerPreset(preset: PresetMetierWorkspace, fermer: () => void) {
  appliquerPresetMetier(preset.id);
  confirmer(`Preset « ${preset.nom} » appliqué`, true);
  fermer();
}

function EditionEspace({ edition, terminer, fermer }: { edition: Edition; terminer: () => void; fermer: () => void }) {
  const { workspaces, saveAs, rename, remove, updateCurrent, apply } = useStore(workspacesStore);
  const { action } = edition;
  const cible = edition.action === "Créer" ? null : edition.espace;
  const saisie = action === "Créer" || action === "Renommer";
  const [nom, setNom] = useState(cible?.name ?? "");
  const [erreur, setErreur] = useState("");
  const erreurId = useId();
  const champ = useRef<HTMLInputElement>(null);

  function valider() {
    const texte = nom.trim();
    if (saisie) {
      if (!texte) setErreur("Saisissez un nom pour cet espace.");
      else if (workspaces.some(w => w.id !== cible?.id && w.name.trim().localeCompare(texte, "fr", { sensitivity: "base" }) === 0)) {
        setErreur("Ce nom est déjà utilisé. Choisissez-en un autre.");
      } else {
        if (cible) rename(cible.id, texte);
        else saveAs(texte);
        confirmer(`Espace « ${texte} » ${cible ? "renommé" : "enregistré"}`);
        terminer();
        return;
      }
      champ.current?.focus();
      return;
    }
    if (!cible) return;
    if (edition.action === "Remplacer") return chargerPreset(edition.preset, fermer);
    if (action === "Rétablir") {
      apply(cible.id, true);
      confirmer(`Espace « ${cible.name} » rétabli`, true);
      fermer();
      return;
    }
    if (action === "Supprimer") remove(cible.id);
    else updateCurrent();
    confirmer(`Espace « ${cible.name} » ${action === "Supprimer" ? "supprimé" : "actualisé"}`);
    terminer();
  }

  return (
    <form className="ws-edit" onSubmit={event => { event.preventDefault(); valider(); }}
      onKeyDownCapture={event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        terminer();
      }}>
      {saisie ? (
        <label>{cible ? "Nouveau nom" : "Nom de l’espace"}
          <input autoFocus ref={champ} value={nom} placeholder="Ex. Suivi des marchés"
            onFocus={event => event.target.select()}
            onChange={event => { setNom(event.target.value); setErreur(""); }}
            aria-invalid={!!erreur} aria-describedby={erreur ? erreurId : undefined} />
        </label>
      ) : (
        <p>
          {action === "Rétablir" && <>Rétablir « {cible?.name} » ? Les modifications non enregistrées seront perdues.</>}
          {action === "Remplacer" && <>Remplacer l’espace « {cible?.name} » par le preset métier du même nom ?</>}
          {action === "Supprimer" && <>Supprimer définitivement « {cible?.name} » ?</>}
          {action === "Actualiser" && <>Remplacer la sauvegarde de « {cible?.name} » par la vue actuelle ?</>}
        </p>
      )}
      {erreur && <p id={erreurId} role="alert">{erreur}</p>}
      <div>
        <button type="button" autoFocus={!saisie} onClick={terminer}>Annuler</button>
        <button type="submit" className={action === "Supprimer" ? "ws-danger" : "ws-primary"}>{action}</button>
      </div>
    </form>
  );
}

interface WorkspacePanelProps {
  fermer: () => void;
  creation?: boolean;
}

export default function WorkspacePanel({ fermer, creation }: WorkspacePanelProps) {
  const { workspaces, currentId, apply, erreurStockage } = useStore(workspacesStore);
  const { layout, setLayout } = useStore(chartLayoutStore);
  const mode = useStore(chartStyleStore, s => s.mode);
  const symbole = useStore(marketStore, s => s.symbol);
  const unite = useStore(marketStore, s => s.timeframe);
  const actuel = marche(symbole, unite);
  const [edition, editer] = useState<Edition | null>(creation ? { action: "Créer" } : null);
  const [presets, afficherPresets] = useState(false);
  const liste = useRef<HTMLDivElement>(null);
  const retour = useRef(false);

  useLayoutEffect(() => {
    if (!edition && retour.current) {
      liste.current?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus();
      retour.current = false;
    }
  }, [edition]);

  return (
    <div className="ws-panel">
      <div className="ws-header">
        <strong>Disposition</strong>
        <span title={actuel}>{actuel}</span>
      </div>
      <div onKeyDown={parcourir}>
        <div className="ws-layouts" role="group" aria-label="Disposition des graphiques">
          {(Object.keys(GRILLES) as ChartLayoutMode[]).map(grille =>
            <button key={grille} type="button" aria-pressed={layout === grille} onClick={() => setLayout(grille)}>
              <Miniature grille={grille} />
              <span>{GRILLES[grille]}</span>
            </button>
          )}
        </div>
        <ChartActions />
      </div>

      {erreurStockage && <p role="alert" className="ws-warning">{STOCKAGE_BLOQUE}</p>}
      {edition ? (
        <EditionEspace edition={edition} fermer={fermer} terminer={() => { retour.current = true; editer(null); }} />
      ) : (
        <>
          <div className="ws-header ws-heading">
            <strong>Mes espaces</strong>
            <button type="button" role="menuitem" onClick={() => editer({ action: "Créer" })}>
              <span aria-hidden="true">+</span> Enregistrer sous…
            </button>
          </div>
          <div className="ws-list" ref={liste}>
            {workspaces.map(espace => {
              const { id, name, content } = espace;
              const actif = currentId === id;
              const libre = id === DEFAULT_WORKSPACE_ID;
              const enDirect = actif && libre;
              const grille = enDirect ? layout : content.chartLayout?.layout;
              const trace = enDirect ? mode : content.chartMode;
              const resume = [
                enDirect ? actuel : marche(content.symbol, content.timeframe),
                grille && GRILLES[grille], trace && TRACES[trace],
              ].filter(Boolean).join(" · ");
              return (
                <div key={id} className="ws-row">
                  <button type="button" role="menuitem" aria-current={actif} aria-label={name}
                    title={actif && !libre ? `Rétablir « ${name} » · ${resume}` : `${name} · ${resume}`}
                    onClick={() => {
                      if (actif && !libre) return editer({ action: "Rétablir", espace });
                      if (!actif) apply(id);
                      confirmer(actif ? "Défaut conserve automatiquement votre vue quand vous changez d’espace." : undefined, true);
                      fermer();
                    }}>
                    {grille ? <Miniature grille={grille} /> : <TerminalIcon name="layers" />}
                    <span>
                      <strong>{name}</strong>
                      <small>{resume}</small>
                    </span>
                  </button>
                  {!libre && <>
                    <button type="button" title="Renommer" aria-label={`Renommer ${name}`}
                      onClick={() => editer({ action: "Renommer", espace })}>
                      <TerminalIcon name="pencil" size={16} />
                    </button>
                    <button type="button" title="Supprimer" aria-label={`Supprimer ${name}`}
                      onClick={() => editer({ action: "Supprimer", espace })}>
                      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none"
                        stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7">
                        <path d="M3 6h18M9 6V3h6v3M5 6l1 14q0 1 1 1h10q1 0 1-1l1-14M10 10v7m4-7v7" />
                      </svg>
                    </button>
                    {actif && <button type="button" className="ws-update" role="menuitem"
                      onClick={() => editer({ action: "Actualiser", espace })}>Actualiser avec la vue actuelle</button>}
                  </>}
                </div>
              );
            })}
          </div>

          <div className="ws-presets">
            <button type="button" role="menuitem" aria-expanded={presets} onClick={() => afficherPresets(!presets)}>
              <TerminalIcon name="layers" size={16} /> Presets métiers (groupes liés) <TerminalIcon name="down" size={16} />
            </button>
            {presets && PRESETS_METIERS_WORKSPACES.map(p => (
              <button key={p.id} type="button" role="menuitem" title={p.description} onClick={() => {
                const espace = workspaces.find(w => w.name === p.nom);
                if (espace) editer({ action: "Remplacer", espace, preset: p });
                else chargerPreset(p, fermer);
              }}>
                <strong>{p.nom}</strong><small>{p.description}</small>
              </button>
            ))}
          </div>
          <div className="ws-backup">
            <button type="button" role="menuitem" onClick={() => { exporterSauvegardeAvecFeedback(); fermer(); }}>
              <TerminalIcon name="export" size={16} /> Exporter la sauvegarde…
            </button>
            <button type="button" role="menuitem" onClick={() => { declencherImportSauvegarde(); fermer(); }}>
              <TerminalIcon name="export" size={16} /> Importer une sauvegarde…
            </button>
          </div>
        </>
      )}
    </div>
  );
}
