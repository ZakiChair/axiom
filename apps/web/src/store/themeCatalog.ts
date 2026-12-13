/** Les clés stables servent aux sauvegardes, aux commandes et aux messages entre fenêtres.
 * L'ordre correspond au sélecteur et au raccourci T. Aucune dépendance au DOM. */
export const THEME_LABEL = {
  dark: "Sombre",
  bloomberg: "Bloomberg",
  matrix: "Matrix",
  cute: "Cute",
  aurora: "Aurora",
  brume: "Brume",
  ocean: "Océan",
  ambre: "Ambre",
  mocha: "Mocha",
  latte: "Latte",
  espresso: "Espresso",
  sauge: "Sauge",
  sable: "Sable",
  papertrade: "PaperTrade",
  contraste: "Contraste",
} as const;

export type ThemeId = keyof typeof THEME_LABEL;
export const THEMES = Object.freeze(Object.keys(THEME_LABEL) as ThemeId[]);

/** Conserver le contraste même si le fond CSS n'est pas encore disponible. */
export function themeClair(theme: string): boolean {
  return theme === "cute" || theme === "brume" || theme === "latte" || theme === "sable" || theme === "papertrade";
}
