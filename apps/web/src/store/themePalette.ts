import { parseHexRgb } from "../lib/canvasTokens";
import type { ThemeId } from "./themeCatalog";

/** Seuls les écarts avec le thème de base sont conservés, hors des espaces de travail. */
export const COULEURS = ["accent", "up", "down", "bg"] as const;
export type Couleur = (typeof COULEURS)[number];
export type Palette = Record<Couleur, string>;
export const clePalette = (theme: ThemeId) => "axiom:palette:" + theme;

export function lirePalette(theme: ThemeId): Partial<Palette> {
  const resultat: Partial<Palette> = {};
  try {
    const valeurs = JSON.parse(localStorage.getItem(clePalette(theme)) ?? "{}");
    for (const cle of COULEURS) {
      const valeur = valeurs[cle];
      if (typeof valeur === "string" && /^#[\da-f]{6}$/i.test(valeur)) resultat[cle] = valeur;
    }
  } catch {
    // Stockage bloqué ou contenu illisible : le CSS d'origine reste actif.
  }
  return resultat;
}

/** Les entrées vides retirent la surcharge précédente. Les jumeaux RVB alimentent Tailwind. */
export function variablesPalette(palette: Partial<Palette>) {
  const vars: Record<string, string> = {};
  for (const cle of COULEURS) {
    const hex = palette[cle] ?? "";
    vars["--" + cle] = hex;
    vars["--" + cle + "-rgb"] = parseHexRgb(hex)?.join(" ") ?? "";
    if (cle === "up" || cle === "down") vars["--candle-" + cle] = hex;
  }
  vars["--ring"] = palette.accent ?? "";
  return vars;
}

export function appliquerPalette(palette: Partial<Palette>) {
  for (const [nom, valeur] of Object.entries(variablesPalette(palette))) {
    document.documentElement.style.setProperty(nom, valeur);
  }
}
