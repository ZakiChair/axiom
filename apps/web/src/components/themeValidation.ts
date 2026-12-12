import { parseHexRgb } from "../lib/canvasTokens";
import { COULEURS, type Couleur, type Palette } from "../store/themePalette";

export const LIBELLES = { accent: "Accent", up: "Hausse", down: "Baisse", bg: "Fond" };
const SERIES = Array.from({ length: 6 }, (_, i) => "serie-" + (i + 1));
const TEXTES = ["text", "text-dim", "n-500", "n-600", "ui-emerald", "ui-emerald-hover", "ui-cyan", "ui-amber", ...SERIES];

/** Le nuancier possède ses propres variables CSS, indépendantes des surcharges de la racine. */
export function original(lire: (cle: string) => string) {
  const couleurs = { accent: lire("accent"), up: lire("candle-up"), down: lire("candle-down"), bg: lire("bg") };
  const autres = Object.fromEntries([
    "surface", "accent-ink", "up", "down", ...TEXTES,
  ].map(cle => [cle, lire(cle)]));
  return { couleurs, autres };
}

export type Original = ReturnType<typeof original>;

function luminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex)!.map(canal => {
    const c = canal / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contraste(a: string, b: string) {
  const x = luminance(a) + 0.05;
  const y = luminance(b) + 0.05;
  return Math.max(x, y) / Math.min(x, y);
}

export function normaliser(hex: string) {
  const brut = hex.trim().replace(/^#/, "");
  return /^[\da-f]{6}$/i.test(brut) ? "#" + brut.toLowerCase() : "";
}

export interface ErreurPalette {
  cle: Couleur;
  message: string;
}

/** Les couleurs modifiées doivent rester lisibles en texte et sur le graphe.
 * Si un ancien thème (notamment Cute) est déjà sous 4,5:1, conserver au moins son contraste. */
export function verifierPalette(base: Original, champs: Palette): ErreurPalette | Partial<Palette> {
  const { couleurs, autres } = base;
  const modifs: Partial<Palette> = {};
  for (const cle of COULEURS) {
    const valeur = normaliser(champs[cle]);
    if (!valeur) return { cle, message: LIBELLES[cle] + " · Saisissez six chiffres hexadécimaux, par exemple #12ABCD." };
    if (valeur !== couleurs[cle]) modifs[cle] = valeur;
  }
  const p = { ...couleurs, ...modifs };
  for (const cle of ["accent", "up", "down"] as const) {
    if (!modifs[cle]) continue;
    const fonds = [p.bg, autres.surface!];
    if (cle === "accent") fonds.push(autres["accent-ink"]!);
    if (fonds.some(fond => contraste(p[cle], fond) < 4.5)) {
      return { cle, message: LIBELLES[cle] + " · Contraste insuffisant. " +
        (luminance(p.bg) > 0.5 ? "Essayez une teinte plus foncée." : "Essayez une teinte plus claire.") };
    }
    if (SERIES.some(serie => p[cle] === autres[serie])) {
      return { cle, message: LIBELLES[cle] + " · Cette couleur désigne déjà une série du graphique." };
    }
  }
  if (modifs.up || modifs.down) {
    // Écarter aussi les quasi-doublons, indiscernables sur une mèche de bougie.
    const baisse = parseHexRgb(p.down)!;
    if (parseHexRgb(p.up)!.every((canal, i) => Math.abs(canal - baisse[i]!) < 40)) {
      return { cle: modifs.down ? "down" : "up", message: "Choisissez des couleurs plus distinctes pour la hausse et la baisse." };
    }
  }
  if (modifs.bg) {
    const fixes = TEXTES.map(cle => autres[cle]!);
    if (!modifs.accent) fixes.push(p.accent);
    if (!modifs.up) fixes.push(p.up, autres.up!);
    if (!modifs.down) fixes.push(p.down, autres.down!);
    if (fixes.some(hex => contraste(hex, p.bg) < Math.min(4.5, contraste(hex, couleurs.bg)))) {
      return { cle: "bg", message: "Contraste du fond insuffisant pour le texte ou les tracés. Rapprochez-le du fond d’origine." };
    }
  }
  return modifs;
}
