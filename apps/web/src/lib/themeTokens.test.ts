/**
 * Garde-fou : chaque thème CSS (`:root[data-theme="…"]`) doit définir
 * l'INTÉGRALITÉ des tokens consommés par le canvas (lireTokensCanvas /
 * lireTokenCanvas dans ./canvasTokens.ts) et par le CSS/JSX inline. Un token
 * manquant dans UN thème échoue SILENCIEUSEMENT à l'exécution (chaîne vide
 * résolue par getComputedStyle, couleur invalide) — rien ne le détecte côté
 * build/TS puisque les tokens sont de simples chaînes CSS, jamais typées.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { THEMES } from "../store/themeCatalog";

// Lecture du CSS réel via fs (et non un import `?raw` de Vite) : Vitest
// STUBBE par défaut les imports `*.css` (même suffixés `?raw`) en module vide
// (option `test.css`, false par défaut) — un import `?raw` renverrait donc
// une chaîne vide ici, pas le contenu du fichier. `readFileSync` s'exécute
// en Node (contexte du test), lit le fichier tel qu'il est sur disque et
// type-check sans ajustement de tsconfig (résolution de `node:fs`/`node:url`
// déjà disponible en mode "Bundler", vérifié via `tsc --noEmit`).
const CHEMIN_CSS = fileURLToPath(new URL("../index.css", import.meta.url));
const cssIndex = readFileSync(CHEMIN_CSS, "utf-8");

/**
 * Extrait l'ensemble des noms de tokens CSS (`--xxx`) déclarés dans le(s)
 * bloc(s) dont la liste de sélecteurs (séparés par virgule) contient
 * EXACTEMENT `selecteur`. Ne gère pas les virgules à l'intérieur de
 * pseudo-classes fonctionnelles (`:is(...)`, `:where(...)`) — inutile ici,
 * les blocs de thème d'index.css sont de simples listes plates de
 * sélecteurs `:root[data-theme="…"]` (vérifié par lecture directe du fichier).
 */
export function extraireTokensDefinis(css: string, selecteur: string): Set<string> {
  const tokens = new Set<string>();
  // On retire les commentaires /* ... */ AVANT de parser : sinon un bloc de
  // thème précédé d'un commentaire décoratif (bandeau "────── */\n:root, …")
  // capture ce commentaire dans sa liste de sélecteurs et l'égalité stricte
  // avec `selecteur` échoue silencieusement (piège rencontré en écrivant ce
  // test contre le vrai index.css, qui ouvre chaque thème par un tel bandeau).
  const cssSansCommentaires = css.replace(/\/\*[\s\S]*?\*\//g, "");
  // Bloc "plat" : liste de sélecteurs (sans accolade) suivie de déclarations
  // sans accolade imbriquée — vrai pour tous les blocs :root de ce fichier
  // (aucune règle imbriquée à l'intérieur). Les blocs @media/@keyframes,
  // eux, contiennent des accolades internes et ne seront donc PAS capturés
  // tels quels par cette regex ; ça n'affecte pas ce garde-fou puisqu'aucun
  // sélecteur de thème ne s'y trouve.
  const blocRegex = /([^{}]+)\{([^{}]*)\}/g;
  let bloc: RegExpExecArray | null;
  while ((bloc = blocRegex.exec(cssSansCommentaires)) !== null) {
    const listeSelecteurs = bloc[1];
    const declarations = bloc[2];
    if (listeSelecteurs === undefined || declarations === undefined) continue;
    // Le texte capturé va du "}" (ou début de fichier) précédent jusqu'au "{"
    // courant : s'il contient une règle SANS accolade terminée par ";" (ex.
    // `@tailwind base;` en tête de fichier), cette règle atterrit dans la
    // même capture que le sélecteur suivant. On ne garde donc que le texte
    // APRÈS le dernier ";" — les sélecteurs CSS n'en contiennent jamais.
    const dernierPointVirgule = listeSelecteurs.lastIndexOf(";");
    const texteSelecteurs =
      dernierPointVirgule === -1 ? listeSelecteurs : listeSelecteurs.slice(dernierPointVirgule + 1);
    const selecteurs = texteSelecteurs.split(",").map((s) => s.trim());
    if (!selecteurs.includes(selecteur)) continue;
    const tokenRegex = /(--[a-zA-Z0-9-]+)\s*:/g;
    let jeton: RegExpExecArray | null;
    while ((jeton = tokenRegex.exec(declarations)) !== null) {
      const nom = jeton[1];
      if (nom !== undefined) tokens.add(nom);
    }
  }
  return tokens;
}

/**
 * Tokens consommés par le canvas (lireTokensCanvas/lireTokenCanvas) et par le
 * CSS/JSX inline — cf. en-tête de commentaire d'index.css (familles 1 et 4 :
 * sémantiques + couleurs de série). Chaque thème DOIT tous les définir.
 */
const TOKENS_REQUIS: readonly string[] = [
  "--bg",
  "--surface",
  "--border",
  "--text",
  "--text-dim",
  "--up",
  "--down",
  "--candle-up",
  "--candle-down",
  "--accent",
  "--accent-ink",
  "--grid",
  "--serie-1",
  "--serie-2",
  "--serie-3",
  "--serie-4",
  "--serie-5",
  "--serie-6",
];

describe("extraireTokensDefinis — fonction pure (fixtures)", () => {
  it("extrait les tokens d'un bloc à sélecteur unique", () => {
    const css = `:root[data-theme="x"] { --a: red; --b: blue; }`;
    expect(extraireTokensDefinis(css, ':root[data-theme="x"]')).toEqual(new Set(["--a", "--b"]));
  });

  it('gère une liste de sélecteurs séparés par virgule (cas réel `:root, :root[data-theme="dark"]`)', () => {
    const css = `:root,\n:root[data-theme="dark"] {\n  --a: red;\n}`;
    expect(extraireTokensDefinis(css, ":root")).toEqual(new Set(["--a"]));
    expect(extraireTokensDefinis(css, ':root[data-theme="dark"]')).toEqual(new Set(["--a"]));
  });

  it("renvoie un ensemble vide si le sélecteur est absent du CSS", () => {
    const css = `:root[data-theme="x"] { --a: red; }`;
    expect(extraireTokensDefinis(css, ':root[data-theme="y"]').size).toBe(0);
  });

  it("isole les blocs : un token d'un AUTRE sélecteur ne fuite pas dans le résultat", () => {
    const css = `
      :root[data-theme="x"] { --a: red; }
      :root[data-theme="y"] { --b: blue; }
    `;
    expect(extraireTokensDefinis(css, ':root[data-theme="x"]')).toEqual(new Set(["--a"]));
  });

  it("un bandeau de commentaire juste avant le sélecteur ne casse pas l'égalité stricte (cas réel d'index.css)", () => {
    const css = `/* ─────── bandeau décoratif ─────── */\n:root[data-theme="x"] {\n  --a: red;\n}`;
    expect(extraireTokensDefinis(css, ':root[data-theme="x"]')).toEqual(new Set(["--a"]));
  });

  it("une règle sans accolade terminée par ';' avant le bloc (cas réel `@tailwind base;`) ne pollue pas le sélecteur", () => {
    const css = `@tailwind base;\n@tailwind components;\n:root {\n  --a: red;\n}`;
    expect(extraireTokensDefinis(css, ":root")).toEqual(new Set(["--a"]));
  });

  it("un deux-points dans une VALEUR ne perturbe pas la détection du nom de token", () => {
    const css = `:root[data-theme="x"] { --a: "ratio 16:9"; --b: green; }`;
    expect(extraireTokensDefinis(css, ':root[data-theme="x"]')).toEqual(new Set(["--a", "--b"]));
  });
});

/**
 * Tokens consommés par tailwind.config.js en `rgb(var(--x-rgb) / <alpha-value>)` :
 * chaque thème doit définir le triplet jumeau, sinon les classes /NN retombent
 * silencieusement sur du CSS invalide (l'audit v2 a montré 15+ fichiers touchés).
 */
const TOKENS_RGB_REQUIS: readonly string[] = [
  "--bg-rgb",
  "--surface-rgb",
  "--border-rgb",
  "--text-rgb",
  "--text-dim-rgb",
  "--up-rgb",
  "--down-rgb",
  "--accent-rgb",
  "--accent-ink-rgb",
  "--grid-rgb",
  "--crosshair-rgb",
  "--serie-1-rgb",
  "--serie-2-rgb",
  "--serie-3-rgb",
  "--serie-4-rgb",
  "--serie-5-rgb",
  "--serie-6-rgb",
  "--n-100-rgb",
  "--n-200-rgb",
  "--n-300-rgb",
  "--n-400-rgb",
  "--n-500-rgb",
  "--n-600-rgb",
  "--n-700-rgb",
  "--n-800-rgb",
  "--n-900-rgb",
  "--n-950-rgb",
  "--ui-emerald-rgb",
  "--ui-emerald-hover-rgb",
  "--ui-cyan-rgb",
  "--ui-amber-rgb",
];

// Sélecteurs RÉELS du fichier (vérifiés par lecture directe d'index.css, cf. son
// commentaire d'en-tête : ":root sans attribut == thème dark"). Hissé au niveau
// module : réutilisé par le garde-fou de cohérence hex↔triplet ci-dessous.
const SELECTEURS_THEMES = [":root", ...THEMES.map((id) => `:root[data-theme="${id}"]`)];
describe("index.css — chaque thème définit l'intégralité des tokens consommés par le canvas", () => {
  it.each(SELECTEURS_THEMES)("le thème %s définit tous les tokens requis", (selecteur) => {
    const definis = extraireTokensDefinis(cssIndex, selecteur);
    const manquants = TOKENS_REQUIS.filter((t) => !definis.has(t));
    expect(manquants).toEqual([]);
  });

  it.each(SELECTEURS_THEMES)("le thème %s définit tous les triplets --*-rgb", (selecteur) => {
    const definis = extraireTokensDefinis(cssIndex, selecteur);
    const manquants = TOKENS_RGB_REQUIS.filter((t) => !definis.has(t));
    expect(manquants).toEqual([]);
  });
});

/**
 * Extrait la valeur brute déclarée pour `token` dans le(s) bloc(s) dont la liste de
 * sélecteurs contient EXACTEMENT `selecteur` — même mécanique de repérage de bloc
 * qu'`extraireTokensDefinis` (retrait des commentaires, découpage sur le dernier ";"
 * pour ignorer les règles sans accolade type `@tailwind base;`). `null` si le token
 * ou le sélecteur est absent.
 */
export function extraireValeur(css: string, selecteur: string, token: string): string | null {
  const cssSansCommentaires = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocRegex = /([^{}]+)\{([^{}]*)\}/g;
  let bloc: RegExpExecArray | null;
  while ((bloc = blocRegex.exec(cssSansCommentaires)) !== null) {
    const listeSelecteurs = bloc[1];
    const declarations = bloc[2];
    if (listeSelecteurs === undefined || declarations === undefined) continue;
    const dernierPointVirgule = listeSelecteurs.lastIndexOf(";");
    const texteSelecteurs =
      dernierPointVirgule === -1 ? listeSelecteurs : listeSelecteurs.slice(dernierPointVirgule + 1);
    const selecteurs = texteSelecteurs.split(",").map((s) => s.trim());
    if (!selecteurs.includes(selecteur)) continue;
    // `token` suivi d'un ":" (à un espace près) — pas d'un "-" (évite qu'une
    // recherche de "--serie-1" ne capture la déclaration de "--serie-1-rgb").
    const tokenEchappe = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const tokenRegex = new RegExp(`(?:^|;)\\s*${tokenEchappe}\\s*:\\s*([^;]+);?`);
    const jeton = tokenRegex.exec(declarations);
    if (jeton?.[1] !== undefined) return jeton[1].trim();
  }
  return null;
}

/** Convertit une couleur hex (#rgb ou #rrggbb) en triplet décimal "R G B" — même
 *  format que les valeurs `--x-rgb` d'index.css. `null` si `hex` n'est pas une
 *  notation hexadécimale reconnue (ex. `rgb(...)`, `hsl(...)`). */
export function hexVersTriplet(hex: string): string | null {
  const correspondance = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!correspondance) return null;
  const h = correspondance[1]!;
  const composantes =
    h.length === 3
      ? [h[0]! + h[0]!, h[1]! + h[1]!, h[2]! + h[2]!]
      : [h.slice(0, 2), h.slice(2, 4), h.slice(4, 6)];
  return composantes.map((c) => parseInt(c, 16)).join(" ");
}

describe("extraireValeur / hexVersTriplet — fonctions pures (fixtures)", () => {
  it("extrait la valeur d'un token dans le bon bloc", () => {
    const css = `:root[data-theme="x"] { --a: #112233; --a-rgb: 17 34 51; }`;
    expect(extraireValeur(css, ':root[data-theme="x"]', "--a")).toBe("#112233");
    expect(extraireValeur(css, ':root[data-theme="x"]', "--a-rgb")).toBe("17 34 51");
  });

  it("ne confond pas un token avec un autre dont il est le préfixe", () => {
    const css = `:root { --serie-1: #abcdef; --serie-1-rgb: 171 205 239; }`;
    expect(extraireValeur(css, ":root", "--serie-1")).toBe("#abcdef");
  });

  it("hexVersTriplet convertit #rrggbb et #rgb, renvoie null sinon", () => {
    expect(hexVersTriplet("#38bdf8")).toBe("56 189 248");
    expect(hexVersTriplet("#fff")).toBe("255 255 255");
    expect(hexVersTriplet("rgb(1, 2, 3)")).toBeNull();
  });
});

describe("index.css — cohérence entre chaque --x-rgb et son jumeau hex --x", () => {
  it.each(SELECTEURS_THEMES)(
    "le thème %s a des triplets --x-rgb identiques à la conversion de leur --x hex",
    (selecteur) => {
      for (const tokenRgb of TOKENS_RGB_REQUIS) {
        const tokenHex = tokenRgb.slice(0, -"-rgb".length);
        const valeurHex = extraireValeur(cssIndex, selecteur, tokenHex);
        const valeurRgb = extraireValeur(cssIndex, selecteur, tokenRgb);
        expect(valeurHex, `${tokenHex} manquant pour ${selecteur}`).not.toBeNull();
        expect(valeurRgb, `${tokenRgb} manquant pour ${selecteur}`).not.toBeNull();
        // D'après T1, tous les tokens jumeaux d'index.css sont en notation hex — si
        // ce n'était plus le cas, le test échoue ici explicitement (pas de skip
        // silencieux) plutôt que de comparer un triplet non défini.
        const triplet = hexVersTriplet(valeurHex ?? "");
        expect(triplet, `${tokenHex} n'est pas en notation hex (#rgb/#rrggbb) : ${valeurHex}`).not.toBeNull();
        expect(valeurRgb).toBe(triplet);
      }
    }
  );
});

function luminance(hex: string): number {
  const canal = (index: number) => {
    const c = parseInt(hex.slice(index, index + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * canal(1) + 0.7152 * canal(3) + 0.0722 * canal(5);
}

describe("lisibilité des nouvelles palettes", () => {
  const palettes = THEMES.filter(id => !["dark", "bloomberg", "matrix", "cute", "aurora"].includes(id));
  it.each(palettes)("%s garde les textes, courbes et actions lisibles", (id) => {
    const selecteur = `:root[data-theme="${id}"]`;
    const valeurs = new Map<string, number>();
    const actions = ["--ui-emerald", "--ui-emerald-hover", "--ui-cyan", "--ui-amber"];
    const textes = ["--text", "--text-dim", "--n-500", "--n-600"];
    for (const token of [...TOKENS_REQUIS, "--n-500", "--n-600", ...actions]) valeurs.set(token, luminance(extraireValeur(cssIndex, selecteur, token) ?? ""));
    const verifier = (a: string, b: string) => {
      const x = valeurs.get(a)!;
      const y = valeurs.get(b)!;
      expect((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05), `${a} sur ${b}`).toBeGreaterThanOrEqual(4.5);
    };
    for (const fond of ["--surface", "--bg"]) {
      for (const premierPlan of [...textes, ...actions, "--up", "--down", "--accent",
        "--candle-up", "--candle-down", "--serie-1", "--serie-2", "--serie-3", "--serie-4", "--serie-5", "--serie-6"]) {
        verifier(premierPlan, fond);
      }
    }
    for (const fond of ["--accent", ...actions]) verifier("--accent-ink", fond);
  });
});

describe("contraste des séries sur le graphique et dans les légendes", () => {
  it.each(THEMES)("%s garde ses six séries lisibles sur les deux fonds", (id) => {
    const selecteur = `:root[data-theme="${id}"]`;
    const niveau = (nom: string) => luminance(extraireValeur(cssIndex, selecteur, nom) ?? "");
    for (const fond of ["--bg", "--surface"]) {
      const y = niveau(fond);
      for (let n = 1; n <= 6; n++) {
        const x = niveau("--serie-" + n);
        expect((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05), `série ${n} sur ${fond}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
