import { useEffect, useState } from "react";

type Lecture<T> = (signal: AbortSignal) => Promise<T>;
export type EtatLecture<T> = { charger: Lecture<T>; revision: number; date: number; valeur?: T; erreur?: string };

/** Une réponse tardive ne doit jamais se retrouver sous un autre actif ou une autre adresse. */
export function useLecture<T>(charger: Lecture<T> | null, revision: number, message?: string) {
  const [etat, definir] = useState<EtatLecture<T>>();
  useEffect(() => {
    if (!charger) return;
    const controle = new AbortController();
    const { signal } = controle;
    // Évite les requêtes doublées en mode strict et lors du parcours du sélecteur au clavier.
    const attente = setTimeout(async () => {
      try {
        const valeur = await charger(signal);
        if (!signal.aborted) definir({ charger, revision, valeur, date: Date.now() });
      } catch (e) {
        const erreur = message ?? (e instanceof Error && e.message.startsWith("Hyperliquid")
          ? e.message : "Hyperliquid est inaccessible. Réessayez dans un instant.");
        if (!signal.aborted) definir({ charger, revision, erreur, date: Date.now() });
      }
    }, 120);
    return () => { clearTimeout(attente); controle.abort(); };
  }, [charger, revision, message]);
  return etat?.charger === charger ? etat : undefined;
}
