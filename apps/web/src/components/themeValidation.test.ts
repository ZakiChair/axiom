import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { THEMES, themeClair, type ThemeId } from "../store/themeCatalog";
import { lirePalette, variablesPalette } from "../store/themePalette";
import { normaliser, original, verifierPalette } from "./themeValidation";

const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");

function base(id: ThemeId) {
  const bloc = css.split(`:root[data-theme="${id}"]`)[1]!.split("}")[0]!;
  return original(cle => bloc.split("--" + cle + ":")[1]!.split(";")[0]!.trim().toLowerCase());
}

describe("couleurs personnalisées", () => {
  it.each(THEMES)("%s conserve les valeurs d’origine tant que l’utilisateur ne les change pas", id => {
    const modele = base(id);
    expect(verifierPalette(modele, modele.couleurs)).toEqual({});
    const accent = themeClair(id) ? "#592776" : "#c1ddfe";
    const bg = themeClair(id) ? "#ffffff" : "#000000";
    const resultat = verifierPalette(modele, { ...modele.couleurs, accent, bg });
    expect(resultat).toEqual(modele.couleurs.bg === bg ? { accent } : { accent, bg });
    expect(verifierPalette(modele, { ...modele.couleurs, accent: modele.couleurs.bg })).toMatchObject({ cle: "accent" });
  });

  it("refuse une combinaison illisible, des couleurs quasi identiques ou une collision avec une série", () => {
    const modele = base("mocha");
    const tester = (teintes: Partial<typeof modele.couleurs>) => verifierPalette(modele, { ...modele.couleurs, ...teintes });
    expect(tester({ bg: "#ffffff" })).toMatchObject({ cle: "bg" });
    expect(tester({ up: "#ffffff", down: "#fefefe" })).toMatchObject({ cle: "down" });
    expect(tester({ accent: modele.autres["serie-1"]! })).toMatchObject({ cle: "accent" });
    expect(tester({ up: "#102033" })).toMatchObject({ cle: "up" });
    expect(tester({ down: "f00" })).toMatchObject({ cle: "down" });
    expect(tester({ up: " 77BBAA " })).toEqual({ up: "#77bbaa" });
  });

  it("n’accepte que les couleurs hexadécimales opaques à six chiffres", () => {
    for (const valeur of ["#abc", "#fffaaa33", "#12345g", "", "rgb(1,2,3)", "##aabbcc"]) {
      expect(normaliser(valeur)).toBe("");
    }
  });

  it("applique aussi les triplets Tailwind, sans toucher aux bougies pastel d’un thème intact", () => {
    expect(variablesPalette({ accent: "#c1ddfe", up: "#77bbaa" })).toMatchObject({
      "--accent-rgb": "193 221 254", "--ring": "#c1ddfe",
      "--up": "#77bbaa", "--up-rgb": "119 187 170", "--candle-up": "#77bbaa",
      "--down": "", "--candle-down": "", "--down-rgb": "",
    });
    expect(Object.values(variablesPalette({})).every(v => v === "")).toBe(true);
  });
});

describe("restauration des couleurs", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("ignore les champs étrangers et les valeurs dangereuses ou malformées", () => {
    const valeur = { accent: "var(--bg)", bg: "#aabbcc", up: ["#112233"], down: "#ffffff; color:red", autre: "#000000" };
    vi.stubGlobal("localStorage", { getItem: () => JSON.stringify(valeur) });
    expect(lirePalette("mocha")).toEqual({ bg: "#aabbcc" });
  });

  it("retombe sur les couleurs d’origine si le stockage est indisponible ou illisible", () => {
    for (const texte of ["{}", "{", "null", "[]"]) {
      vi.stubGlobal("localStorage", { getItem: () => texte });
      expect(lirePalette("sable")).toEqual({});
    }
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("interdit"); } });
    expect(lirePalette("sable")).toEqual({});
  });
});
