#!/usr/bin/env bun
/**
 * bun scripts/mesurer-axis-persistance.ts [--exploration] [--detail]
 * Exploration réservée à A 2021–23. Ensuite, uniquement les modes de production.
 */
import { deepStrictEqual } from "node:assert";
import type { Candle } from "../packages/types/src/index";
import { computeIndicator } from "../packages/indicators/src/engine";
import { stratAxis } from "../packages/indicators/src/strategy/stratAxis";
import { ema } from "../packages/indicators/src/utils";
import { empreinte, exploration, groupeA, groupeB, mesurerEtats, seriesAxis } from "./mesurer-axis-bougies";

type Etats = Array<number | undefined>;

// Les variantes de travail ne sont pas des réglages du produit. Ce rejeu court
// des seuls défauts doit retrouver exactement les deux séries livrées sur A.
function explorer(c: Candle[], ref: number[], score: Etats) {
  const tendance = ema(c.map(b => b.close), 200);
  const emaBtc = ema(ref, 100);
  const grille: Record<string, Etats> = {};
  for (const [entree, sortie, filtre] of [
    [1, 1, 1], [2, 1, 1], [3, 1, 1], [1, 2, 1], [2, 2, 1], [3, 2, 1],
    [1, 1, 3], [1, 1, 6], [1, 1, 12],
  ]) {
    let arme = false, long = false, acheteuses = 0, vendeuses = 0, regime = 0;
    grille[[entree, sortie, filtre].join("/")] = c.map((b, i) => {
      const s = score[i];
      if (s === undefined) return undefined;
      if (tendance[i] === undefined) return 0;
      const ok = b.close > tendance[i]! && (emaBtc[i] === undefined || ref[i] > emaBtc[i]!);
      regime = ok ? regime + 1 : 0;
      acheteuses = ok && s >= 5 ? acheteuses + 1 : 0;
      vendeuses = s <= -4 ? vendeuses + 1 : 0;
      if (long) {
        if (s === -6 || vendeuses >= sortie) long = false;
      } else if (!acheteuses) arme = true;
      else if (arme && acheteuses >= entree && regime >= filtre) long = true;
      return long ? 1 : 0;
    });
  }
  return grille;
}

const lignes: Array<ReturnType<typeof mesurerEtats> & { actif: string; mode: string }> = [];
for await (const { actif, serie, ref } of seriesAxis()) {
  const calcul = (params: Record<string, boolean>) =>
    computeIndicator(stratAxis, serie, params, { refClose: ref }, "4h").series;
  const classique = calcul({});
  const modes: Record<string, Etats> = {
    classique: classique.etat!,
    repli: calcul({ repliConfirme: true }).etat!,
    persistance: calcul({ troisClotures: true }).etat!,
  };
  if (exploration) {
    const grille = explorer(serie, ref, classique.score!);
    deepStrictEqual(grille["1/1/1"], modes.classique);
    deepStrictEqual(grille["3/2/1"], modes.persistance);
    Object.assign(modes, grille);
  }
  for (const [mode, etat] of Object.entries(modes)) lignes.push({ actif, mode, ...mesurerEtats(serie, etat) });
}

const groupes: Record<string, string[]> = exploration ? { exploration: groupeA }
  : { A: groupeA, B: groupeB, ensemble: [...groupeA, ...groupeB] };
if (process.argv.includes("--detail")) for (const actif of groupes.ensemble ?? groupeA) groupes[actif] = [actif];
for (const [groupe, actifs] of Object.entries(groupes)) {
  for (const mode of new Set(lignes.map(l => l.mode))) {
    const lot = lignes.filter(l => l.mode === mode && actifs.includes(l.actif));
    const total = (champ: "achats" | "hausses" | "ventes" | "baisses") => lot.reduce((s, l) => s + l[champ], 0);
    const positions = lot.flatMap(l => l.positions);
    const n = positions.length;
    const pertes = (barres: number) => positions.filter(p => p.duree <= barres && p.net < 0).length;
    const r = positions.map(p => p.net).sort((a, b) => a - b);
    const pct = (x: number) => Number.isFinite(x) ? (100 * x).toFixed(2) + "%" : "—";
    const taux = (i: number, nb: number) => `${i}/${nb} ${pct(i / nb)}`;
    console.log(groupe, mode, JSON.stringify({
      hausses: taux(total("hausses"), total("achats")), baisses: taux(total("baisses"), total("ventes")),
      pertes48h: taux(pertes(12), n), pertes72h: taux(pertes(18), n),
      pertes96h: taux(pertes(24), n), pertes144h: taux(pertes(36), n),
      gains: taux(r.filter(v => v > 0).length, n),
      moyenne: pct(r.reduce((s, v) => s + v, 0) / n),
      mediane: pct((r[Math.floor((n - 1) / 2)] + r[Math.floor(n / 2)]) / 2),
      dureeHeures: (4 * positions.reduce((s, p) => s + p.duree, 0) / n).toFixed(1),
    }));
  }
}
console.log("SHA-256 des séries", empreinte.digest("hex"));
