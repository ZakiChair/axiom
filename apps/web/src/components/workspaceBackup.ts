import { exporterSauvegarde, importerSauvegarde } from "../store/persist";
import { pousserToast } from "../store/toasts";

/** Valide le fichier et demande confirmation avant de remplacer la session. */
export function declencherImportSauvegarde(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "application/json,.json";
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const texte = typeof reader.result === "string" ? reader.result : "";
      if (
        !window.confirm(
          "Remplacer TOUT l'état du terminal par cette sauvegarde ? La page sera rechargée."
        )
      ) {
        return;
      }
      if (importerSauvegarde(texte)) {
        // localStorage vient d'être réécrit : continuer sans recharger laisserait
        // l'état en mémoire incohérent. On recharge (toast visible ~1,2 s avant).
        pousserToast("Sauvegarde importée — rechargement…");
        setTimeout(() => window.location.reload(), 1200);
      } else {
        pousserToast("Sauvegarde invalide : aucun changement effectué.");
      }
    };
    reader.readAsText(file);
  };
  input.click();
}

/** Exporte directement les données du terminal, sans credential, puis confirme par toast. */
export function exporterSauvegardeAvecFeedback(): void {
  exporterSauvegarde();
  pousserToast("Sauvegarde exportée · clés API exclues");
}
