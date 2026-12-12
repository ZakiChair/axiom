/** Le lien de dépannage doit pouvoir afficher le prix même si la session normale
 * restaure des fenêtres, des indicateurs ou des marchés qui ne répondent plus. */
export const vueCourbe = typeof location !== "undefined" && new URLSearchParams(location.search).get("vue") === "courbe";
