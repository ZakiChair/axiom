/** Journal EXPY. Une seule sélection alimente les résultats et l’historique. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";
import { expyStore, expyUiStore, type SaisieExpyEnAttente } from "../store/expy";
import { datesTradeValides, rMultiple, type TradeJournal } from "../data/expy";
import { marketStore } from "../store/market";
import { navigateTo } from "../lib/navigation";
import { pousserToast } from "../store/toasts";
import { Bouton, EnTeteFenetre } from "./ui";
import { DecisionDossiers } from "./DecisionDossiers";
import { decisionDossiersStore } from "../store/decisionDossiers";
import { ContexteResultats } from "./expy/ContexteResultats";
import { ExpyPerformance, FiltresJournal } from "./ExpyPerformance";
import { ExpySaisie } from "./ExpySaisie";
import { couleurR, dateTrade, filtrer, filtresVides, fmtR, nombre } from "./expyJournal";
import "./expy.css";

function NoteTrade({ trade }: { trade: TradeJournal }) {
  const [edition, editer] = useState<string | null>(null);
  if (edition === null) return <>
    {trade.note && <p className="expy-note">{trade.note}</p>}
    <button type="button" onClick={() => editer(trade.note ?? "")}>{trade.note ? "Modifier la note" : "Ajouter une note"}</button>
  </>;
  return <form className="expy-annotation" onSubmit={e => {
    e.preventDefault();
    expyStore.getState().modifier(trade.id, { note: edition.trim() || undefined });
    editer(null);
  }}>
    <textarea autoFocus rows={3} aria-label="Note du trade" value={edition} onChange={e => editer(e.target.value)} />
    <div className="expy-actions">
      <button type="button" onClick={() => editer(null)}>Annuler</button>
      <button type="submit">Enregistrer la note</button>
    </div>
  </form>;
}

/** État du formulaire d'ajout (champs texte + direction). */
type FormEtat = SaisieExpyEnAttente["form"];

const FORM_VIDE: FormEtat = {
  symbol: "",
  direction: "long",
  entree: "",
  stop: "",
  taille: "",
  sortie: "",
  tags: "",
  note: "",
};

export function ExpyWindow() {
  const saisieRetenue = expyUiStore.getState().saisieEnAttente;
  const trades = useStore(expyStore, (s) => s.trades);
  const dossiers = useStore(decisionDossiersStore, (s) => s.dossiers);
  const erreurSauvegarde = useStore(expyStore, (s) => s.erreurSauvegarde);
  const activeSymbol = useStore(marketStore, (s) => s.symbol);

  const [formOuvert, setFormOuvert] = useState(saisieRetenue !== null);
  const [form, setForm] = useState<FormEtat>(saisieRetenue?.form ?? FORM_VIDE);
  const [pendingId, setPendingId] = useState<string | null>(saisieRetenue?.id ?? null);
  const [erreurForm, setErreurForm] = useState<string | null>(null);
  const [closing, setClosing] = useState<{ id: string; prix: string } | null>(null);
  // Suppression armée (pattern PortfolioWindow / SettingsPanel.restaurer).
  const [confirmSuppr, setConfirmSuppr] = useState<string | null>(null);
  const contenu = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [filtres, modifier] = useState(filtresVides);
  const [instant, actualiser] = useState(Date.now);
  useEffect(() => {
    if (!filtres.jours) return;
    const timer = window.setInterval(() => actualiser(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, [filtres.jours]);
  const selection = useMemo(() => filtrer(trades, filtres, Date.now()), [trades, filtres, instant]);
  const changerFiltres = (nouveaux: typeof filtresVides) => {
    modifier(nouveaux);
    setConfirmSuppr(null);
  };

  // Tri d'affichage : fermeTs desc puis ouvertTs desc. Les trades OUVERTS (fermeTs null)
  // remontent en tête (activité la plus récente) — fermeTs null traité comme +Infinity.
  const tri = useMemo(
    () =>
      [...selection].sort((a, b) => {
        const fa = a.fermeTs ?? Infinity;
        const fb = b.fermeTs ?? Infinity;
        if (fb !== fa) return fb - fa;
        return b.ouvertTs - a.ouvertTs;
      }),
    [selection],
  );

  useEffect(() => {
    if (pendingId) expyUiStore.getState().retenirSaisieEnAttente({ id: pendingId, form });
  }, [pendingId, form]);

  /** Ouvre / ferme le formulaire ; à l'ouverture, préremplit le symbole du chart si vide. */
  const basculerForm = (): void => {
    // Effets HORS de l'updater d'état (updater pur → StrictMode-safe).
    if (!formOuvert) {
      contenu.current?.scrollTo(0, 0);
      setForm((f) => (f.symbol.trim() ? f : { ...f, symbol: activeSymbol }));
      setErreurForm(null);
    }
    setFormOuvert((ouvert) => !ouvert);
  };

  const submitAdd = (): void => {
    const creationEnAttente = pendingId
      ? expyStore.getState().trades.find((t) => t.id === pendingId)
      : undefined;
    const symbol = form.symbol.trim();
    const entree = nombre(form.entree);
    const stop = nombre(form.stop);
    const taille = nombre(form.taille);
    if (!symbol) {
      setErreurForm("Symbole requis.");
      return;
    }
    if (![entree, stop, taille].every((v) => Number.isFinite(v) && v > 0)) {
      setErreurForm("Entrée, stop et taille (> 0) requis.");
      return;
    }
    if (entree === stop) {
      setErreurForm("Le stop doit différer de l'entrée.");
      return;
    }
    const maintenant = Date.now();
    const ouvertTs = form.ouverture ? Date.parse(form.ouverture) : creationEnAttente?.ouvertTs ?? maintenant;
    if (!Number.isFinite(ouvertTs) || ouvertTs > maintenant) {
      setErreurForm("Choisissez une ouverture valide, dans le passé.");
      return;
    }
    if (form.cloture && !form.sortie.trim()) {
      setErreurForm("Une date de clôture nécessite un prix de sortie.");
      return;
    }
    let sortie: number | null = null;
    let fermeTs: number | null = null;
    if (form.sortie.trim()) {
      const s = nombre(form.sortie);
      if (!Number.isFinite(s) || s <= 0) {
        setErreurForm("Sortie invalide (> 0).");
        return;
      }
      sortie = s;
      fermeTs = form.cloture ? Date.parse(form.cloture) : creationEnAttente?.fermeTs ?? maintenant;
      if (!Number.isFinite(fermeTs) || fermeTs > maintenant || fermeTs < ouvertTs) {
        setErreurForm("La clôture doit se situer entre l’ouverture et maintenant. Vérifiez les deux dates.");
        return;
      }
    }
    const tags = form.tags
      .split(",")
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    const nouveau = {
      symbol,
      direction: form.direction,
      entree,
      stopInitial: stop,
      taille,
      sortie,
      ouvertTs,
      fermeTs,
      note: form.note.trim() || undefined,
      tags: [...new Set(tags)],
    };
    if (pendingId && expyStore.getState().trades.some((t) => t.id === pendingId)) {
      expyStore.getState().modifier(pendingId, nouveau);
    } else {
      const resultat = expyStore.getState().ajouter(nouveau);
      if (!resultat.enregistre) {
        setPendingId(resultat.id);
        expyUiStore.getState().retenirSaisieEnAttente({ id: resultat.id, form });
      }
    }
    if (expyStore.getState().erreurSauvegarde !== null) return;
    if (!filtrer([{ ...nouveau, id: "" }], filtres, maintenant).length) changerFiltres(filtresVides);
    setPendingId(null);
    expyUiStore.getState().retenirSaisieEnAttente(null);
    setForm(FORM_VIDE);
    setErreurForm(null);
    setFormOuvert(false);
  };

  /** Ouvre l'éditeur de clôture : sortie préremplie au dernier prix du chart si même symbole. */
  const demanderCloture = (t: TradeJournal): void => {
    const marche = marketStore.getState();
    const px = t.symbol === activeSymbol && (!t.source || t.source === marche.exchange)
      ? marche.candles.at(-1)?.close : undefined;
    setClosing({ id: t.id, prix: px !== undefined ? String(px) : "" });
  };

  const confirmerCloture = (t: TradeJournal): void => {
    const sortie = nombre(closing?.prix ?? "");
    if (!Number.isFinite(sortie) || sortie <= 0) return;
    expyStore.getState().cloturer(t.id, sortie, t.fermeTs ?? Date.now());
    // La clôture est déjà en mémoire avec son horodatage, même en cas de quota.
    setClosing(null);
  };

  const reessayer = (): void => {
    if (pendingId) {
      // Le brouillon peut avoir été masqué : le réessai doit soumettre ses champs
      // courants, et le rouvrir si une validation échoue.
      if (!formOuvert) setFormOuvert(true);
      submitAdd();
      return;
    }
    // Une clôture en édition peut concerner un tout autre trade. Seul OK la valide.
    expyStore.getState().reessayerSauvegarde();
  };

  /** Export du journal (Blob JSON téléchargé `axiom-journal.json`). */
  const exporter = (): void => {
    const json = expyStore.getState().exporter();
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "axiom-journal.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  /** Lit le fichier importé et fusionne dans le store (retour {ajoutes, ignores} → toast). */
  const onFichier = (file: File | undefined): void => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const txt = typeof reader.result === "string" ? reader.result : "";
      const { ajoutes, ignores } = expyStore.getState().importer(txt);
      if (expyStore.getState().erreurSauvegarde === null) {
        pousserToast(`Import : ${ajoutes} ajouté(s), ${ignores} ignoré(s)`);
      }
    };
    reader.readAsText(file);
    // Reset pour permettre de re-sélectionner le même fichier.
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  return (
    <>
      {/* Input fichier hors flux (déclenché programmatiquement). */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => onFichier(e.target.files?.[0])}
      />

      {erreurSauvegarde && (
        <div role="alert" className="flex items-center justify-between gap-2 border-b border-down/40 px-4 py-2 text-[11px] text-down">
          <span>{erreurSauvegarde} Le journal reste disponible ici tant que cette page est ouverte.</span>
          <button type="button" onClick={reessayer} className="shrink-0 rounded border border-down/40 px-2 py-1">Réessayer</button>
        </div>
      )}

      <EnTeteFenetre
        mnemo="EXPY"
        titre="Journal de trading"
        sousTitre="Résultats bruts en R · Manuel et PAPER"
        actions={
          <div className="expy-actions">
            <button
              type="button"
              onClick={basculerForm}
              aria-pressed={formOuvert}
              className="expy-principal"
            >
              + Trade
            </button>
            <Bouton onClick={exporter} disabled={trades.length === 0} title="Exporter le journal en JSON">
              Export
            </Bouton>
            <Bouton
              onClick={() => fileInputRef.current?.click()}
              title="Importer un journal JSON (fusion par id)"
            >
              Import
            </Bouton>
          </div>
        }
      />

      <div className="expy-journal" ref={contenu}>
        {formOuvert && <ExpySaisie form={form} modifier={setForm} erreur={erreurForm}
          valider={submitAdd} fermer={basculerForm} enAttente={pendingId !== null} />}
        {trades.length === 0 ? (!formOuvert &&
          <div className="expy-vide">
            <svg width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="var(--accent)" strokeWidth="1.7" aria-hidden>
              <rect x="6" y="4" width="28" height="32" rx="5" />
              <path d="M12 26h16M12 30h9M12 20l5-5 4 3 7-8" />
            </svg>
            <strong>Commencez votre journal</strong>
            <p>Ajoutez un trade ouvert ou clôturé. Les clôtures PAPER arrivent automatiquement ici.
              Un stop initial est nécessaire pour calculer la performance en R.</p>
            <button type="button" className="expy-principal" onClick={basculerForm}>Saisir mon premier trade</button>
          </div>) : <>
          <FiltresJournal trades={trades} filtres={filtres} modifier={changerFiltres} />
          {selection.length === 0 ? <div className="expy-vide">
            <strong>Aucun trade pour ces filtres</strong>
            <button type="button" onClick={() => changerFiltres(filtresVides)}>Afficher tout le journal</button>
          </div> : <>
            <ExpyPerformance trades={selection} />
            <section className="expy-historique" aria-label="Historique des trades">
              <div className="expy-ligne"><strong>Historique</strong><span>{tri.length} sur {trades.length}</span></div>
              {tri.map(t => {
                const r = rMultiple(t);
                const ouvert = t.fermeTs === null;
                const valide = closing && nombre(closing.prix) > 0 && Number.isFinite(nombre(closing.prix));
                return <article key={t.id}>
                  <div className="expy-ligne">
                    <button type="button" className="expy-instrument" title="Voir sur le chart"
                      onClick={() => navigateTo({ symbol: t.symbol, exchange: t.source ?? "binance", source: "expy" })}>
                      <strong>{t.symbol}</strong>
                      <span>{t.direction === "long" ? "Long" : "Short"}</span>
                    </button>
                    <b style={{ color: couleurR(r) }}>{ouvert ? "Ouvert" : r === null ? "R indisponible" : fmtR(r)}</b>
                  </div>
                  <p className="expy-dates">{datesTradeValides(t)
                    ? `${ouvert ? "Ouverture" : "Clôture"} · ${dateTrade(t.fermeTs ?? t.ouvertTs)}`
                    : "Date invalide · résultat exclu"}
                    {t.source && ` · ${t.source}`}{[...new Set(t.tags)].map(tag => <span key={tag}>{tag === "paper" ? "PAPER" : tag}</span>)}
                  </p>
                  <div className="expy-prix">
                    <span>Entrée <b>{t.entree}</b></span>
                    <span>Stop <b>{t.stopInitial === t.entree ? "Inconnu" : t.stopInitial}</b></span>
                    <span>Taille <b>{t.taille}</b></span>
                    {t.sortie !== null && <span>Sortie <b>{t.sortie}</b></span>}
                  </div>
                  {t.decisionIds && t.decisionIds.length > 0 && <p className="expy-dates">
                    Dossiers · {t.decisionIds.map(id => dossiers.some(d => d.id === id) ? id : `${id} (supprimé/inconnu)`).join(", ")}
                  </p>}
                  <div className="expy-actions">
                    {/* Un seul brouillon pour une création en attente. Son formulaire
                        détient la note et la sortie jusqu'à validation ou suppression. */}
                    {pendingId === t.id ? <button type="button" onClick={() => {
                      setFormOuvert(true);
                      contenu.current?.scrollTo(0, 0);
                    }}>Modifier la saisie en attente</button> : <>
                      <NoteTrade trade={t} />
                      {ouvert && closing?.id !== t.id && <button type="button" onClick={() => demanderCloture(t)}>Clôturer</button>}
                    </>}
                    <button type="button" className="expy-supprimer"
                      onClick={() => {
                        if (confirmSuppr !== t.id) return setConfirmSuppr(t.id);
                        setConfirmSuppr(null);
                        if (closing?.id === t.id) setClosing(null);
                        if (pendingId === t.id) {
                          setPendingId(null);
                          setForm(FORM_VIDE);
                          setFormOuvert(false);
                          expyUiStore.getState().retenirSaisieEnAttente(null);
                        }
                        expyStore.getState().supprimer(t.id);
                      }}
                      onBlur={() => setConfirmSuppr(null)}
                      aria-label={confirmSuppr === t.id ? `Confirmer la suppression du trade ${t.symbol}` : `Supprimer le trade ${t.symbol}`}>
                      {confirmSuppr === t.id ? "Confirmer ?" : "Supprimer"}
                    </button>
                  </div>
                  {closing?.id === t.id && <form className="expy-actions" onSubmit={event => {
                    event.preventDefault();
                    confirmerCloture(t);
                  }}>
                    <input autoFocus aria-label="Prix de sortie" placeholder="Prix de sortie" value={closing.prix}
                      onChange={e => setClosing({ id: t.id, prix: e.target.value })}
                      onKeyDown={e => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          setClosing(null);
                        }
                      }} inputMode="decimal" />
                    <button type="submit" disabled={!valide}>OK</button>
                    <button type="button" onClick={() => setClosing(null)}>Annuler</button>
                  </form>}
                </article>;
              })}
            </section>
          </>}
        </>}
        {!!dossiers.length || trades.some(t => t.decisionIds?.length) ? <>
          <ContexteResultats trades={selection} dossiers={dossiers} />
          <DecisionDossiers />
        </> : <details className="expy-detail">
          <summary>Dossiers de décision et contexte archivé</summary>
          <ContexteResultats trades={selection} dossiers={dossiers} />
          <DecisionDossiers />
        </details>}
      </div>
    </>
  );
}
