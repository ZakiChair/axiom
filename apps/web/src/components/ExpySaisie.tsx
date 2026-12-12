import type { SaisieExpyEnAttente } from "../store/expy";
import { rMultiple } from "../data/expy";
import { fmtR, nombre } from "./expyJournal";

type Formulaire = SaisieExpyEnAttente["form"];

export function ExpySaisie({ form, modifier, erreur, valider, fermer, enAttente }: {
  form: Formulaire; modifier: (form: Formulaire) => void; erreur: string | null;
  valider: () => void; fermer: () => void; enAttente: boolean;
}) {
  const champ = (cle: keyof Formulaire) => ({
    value: form[cle] ?? "",
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      modifier({ ...form, [cle]: cle === "symbol" ? event.target.value.toUpperCase() : event.target.value }),
  });
  const entree = nombre(form.entree), stopInitial = nombre(form.stop);
  const sortie = nombre(form.sortie), taille = nombre(form.taille);
  const exemple = [entree, stopInitial, sortie, taille].every(n => n > 0)
    ? rMultiple({ id: "", symbol: form.symbol, direction: form.direction, entree, stopInitial, sortie, taille,
      tags: [], ouvertTs: 0, fermeTs: 0 }) : null;

  return <form className="expy-saisie" aria-label="Saisir un trade" onSubmit={e => { e.preventDefault(); valider(); }}>
    <label className="expy-double">Instrument
      <input placeholder="Symbole" {...champ("symbol")} spellCheck={false} />
    </label>
    <div className="expy-double">Sens
      <div role="group" aria-label="Sens du trade">
        {(["long", "short"] as const).map(direction =>
          <button key={direction} type="button" aria-pressed={form.direction === direction}
            onClick={() => modifier({ ...form, direction })}>{direction === "long" ? "Long" : "Short"}</button>)}
      </div>
    </div>
    <label>Prix d’entrée<input placeholder="Entrée" inputMode="decimal" {...champ("entree")} /></label>
    <label>Stop initial<input placeholder="Stop" inputMode="decimal" {...champ("stop")} /></label>
    <label>Quantité<input placeholder="Taille" inputMode="decimal" {...champ("taille")} /></label>
    <label>Prix de sortie<input placeholder="Sortie (opt.)" inputMode="decimal" {...champ("sortie")} /></label>
    <details className="expy-plein" open={!!(form.ouverture || form.cloture) || undefined}>
      <summary>Dates du trade · heure locale</summary>
      <label>Ouverture<input type="datetime-local" {...champ("ouverture")} /></label>
      <label>Clôture<input type="datetime-local" {...champ("cloture")} /></label>
      <small>Les dates vides prennent l’heure actuelle. Sans prix de sortie, le trade reste ouvert.</small>
    </details>
    <label className="expy-plein">Tags<input placeholder="Tags (séparés par virgules)" {...champ("tags")} /></label>
    <label className="expy-plein">Note<textarea rows={2} placeholder="Note (optionnel)" {...champ("note")} /></label>
    {erreur && <p className="expy-plein text-down" role="status">{erreur}</p>}
    <div className="expy-plein expy-ligne">
      <span>{exemple !== null ? `Résultat brut ${fmtR(exemple)}` : form.sortie ? "Clôturé" : "Sans sortie · trade ouvert"}</span>
      <div className="expy-actions">
        <button type="button" onClick={fermer}>Masquer</button>
        <button type="submit" className="expy-principal">{enAttente ? "Mettre à jour et réessayer" : "Ajouter"}</button>
      </div>
    </div>
  </form>;
}
