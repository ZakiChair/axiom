import { COIN_ARCHIVE_HL, type BarreArchiveHl, type SensArchiveHl } from "../../../../shared/hlArchive";
import { JOUR_HL, type PlageHl } from "./hlArchive";

/** Agrégats quotidiens Hydromancer Reservoir CC BY 4.0. Jamais mélangés aux
 * relevés par compte ni dilués dans des intervalles plus fins que la journée. */
async function lot(nom: string, signal: AbortSignal): Promise<unknown> {
  const r = await fetch("/hl-reservoir/" + nom + ".json", { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
  if (!r.ok) throw new Error("Archives publiques indisponibles.");
  return r.json();
}

const jourValide = (n: number) => Number.isSafeInteger(n) && n > 0 && n < 8.64e15 && n % JOUR_HL === 0;

export async function cataloguePublic(signal: AbortSignal) {
  const c = await lot("index", signal) as { actifs: string[]; debut: number; fin: number };
  if (!Array.isArray(c?.actifs) || !c.actifs.length || !c.actifs.every(coin => typeof coin === "string" && COIN_ARCHIVE_HL.test(coin))
    || !jourValide(c.debut) || !jourValide(c.fin + 1) || c.fin < c.debut) throw new Error("Index de l’archive publique invalide.");
  return { actifs: c.actifs, premiere: c.debut, derniere: c.fin };
}

export function lireJoursHl(brut: unknown, coin: string): BarreArchiveHl[] | null {
  const lignes = (brut as Record<string, unknown> | null)?.[coin];
  if (!Array.isArray(lignes)) return null;
  const jours: BarreArchiveHl[] = [];
  for (const ligne of lignes) {
    if (!Array.isArray(ligne) || ligne.length !== 5 || !ligne.every(n => Number.isFinite(n) && n >= 0)) return null;
    const [ts, longUsd, shortUsd, nbLong, nbShort] = ligne;
    if (!jourValide(ts) || ts <= (jours.at(-1)?.ts ?? 0) || !Number.isSafeInteger(nbLong) || !Number.isSafeInteger(nbShort)) return null;
    jours.push({ ts, longUsd, shortUsd, nbLong, nbShort });
  }
  return jours;
}

export async function joursPublics(coin: string, signal: AbortSignal) {
  const initiale = coin.slice(0, 1).toLowerCase();
  if (!/^[a-z0-9]$/.test(initiale)) throw new Error("Actif inconnu.");
  const jours = lireJoursHl(await lot(initiale, signal), coin);
  if (!jours) throw new Error("Archive quotidienne illisible.");
  return jours;
}

export function regrouperJoursHl(jours: BarreArchiveHl[], plage: PlageHl, sens: SensArchiveHl | "tous") {
  const barres = new Map<number, BarreArchiveHl>();
  for (const j of jours) {
    if (j.ts < plage.depuis || j.ts + JOUR_HL - 1 > plage.jusqua) continue;
    const ts = Math.floor(j.ts / plage.pas) * plage.pas;
    const b = barres.get(ts) ?? { ts, longUsd: 0, shortUsd: 0, nbLong: 0, nbShort: 0 };
    if (sens !== "short") { b.nbLong += j.nbLong; b.longUsd += j.longUsd; }
    if (sens !== "long") { b.nbShort += j.nbShort; b.shortUsd += j.shortUsd; }
    if (b.nbShort + b.nbLong > 0) barres.set(ts, b);
  }
  return [...barres.values()];
}
