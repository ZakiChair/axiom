import { pousserToast } from "../store/toasts";

/** Le lien de dépannage doit pouvoir afficher le prix même si la session normale
 * restaure des fenêtres, des indicateurs ou des marchés qui ne répondent plus. */
const vue = typeof location !== "undefined" ? new URLSearchParams(location.search).get("vue") : null;
export const vueAxis = vue === "axis";
export const vuePrixHl = vue === "prix-hl";
export const vueHistoriqueHl = vue === "historique-hl" || vuePrixHl;
export const vueCourbe = vue === "courbe" || vueAxis || vueHistoriqueHl;

export function voirSignalAxis(id?: string, fermer?: () => void) {
  void import("../chart/focusAxis").then(m => m.retrouverSignal(id, fermer))
    .catch(() => pousserToast("Le signal AXIS est indisponible. Réessayez après chargement du graphique."));
}
