import { COIN_ARCHIVE_HL } from "../../../../shared/hlArchive";
import { initialePrixHl, type NiveauPrixHl, type ProfilPrixHl } from "../../../../shared/hlPrix";
import type { BarreArchiveHl, ColonneHl, DemandeHl } from "./hlArchive";
import { adresseHlValide } from "./futuresHl";
import { urlDaemon } from "./daemon";

type FiltrePrix = Pick<DemandeHl, "coin" | "depuis" | "jusqua" | "sens" | "adresse">;
export type { ProfilPrixHl };

/** Conserve la tranche commune calculée par la source. À un même prix, le
 * notionnel long et le notionnel short restent deux valeurs indépendantes. */
const identifiant = (n: NiveauPrixHl) => n.tranche === undefined ? "p" + n.prix : "t" + n.tranche;

export function lireProfilPrix(brut: unknown, d: FiltrePrix, publicSeul = false): ProfilPrixHl | null {
  const p = brut as ProfilPrixHl;
  if (!p || p.coin !== d.coin || p.depuis !== d.depuis || p.jusqua !== d.jusqua || d.jusqua < d.depuis
    || !Number.isSafeInteger(p.total) || p.total < 0 || !Array.isArray(p.niveaux)
    || p.niveaux.length > 320 || (publicSeul && d.adresse)) return null;
  const vus = new Set<string>();
  let compte = 0;
  for (const n of p.niveaux) {
    if (!n || (n.sens !== "long" && n.sens !== "short") || (!publicSeul && d.sens !== "tous" && n.sens !== d.sens)
      || ![n.prix, n.prixMin, n.prixMax, n.usd].every(x => Number.isFinite(x) && x > 0)
      || n.prix < n.prixMin || n.prix > n.prixMax || !Number.isSafeInteger(n.nombre) || n.nombre < 1
      || (n.tranche !== undefined && (!Number.isInteger(n.tranche) || n.tranche < 0 || n.tranche >= 160))) return null;
    const id = n.sens + identifiant(n);
    if (vus.has(id)) return null;
    vus.add(id);
    compte += n.nombre;
  }
  if (compte !== p.total) return null;
  if (!publicSeul || d.sens === "tous") return p;
  const niveaux = p.niveaux.filter(n => n.sens === d.sens);
  return { ...p, niveaux, total: niveaux.reduce((s, n) => s + n.nombre, 0) };
}

export function bilanPrix(profil: ProfilPrixHl) {
  const chiffres = { nbLong: 0, nbShort: 0, longUsd: 0, shortUsd: 0 };
  for (const n of profil.niveaux) {
    if (n.sens === "long") { chiffres.nbLong += n.nombre; chiffres.longUsd += n.usd; }
    else { chiffres.nbShort += n.nombre; chiffres.shortUsd += n.usd; }
  }
  return chiffres;
}

/** Les deux lectures locales peuvent encadrer un import. N’afficher un
 * rapprochement que si les effectifs et les montants par sens concordent. */
export function profilConforme(profil: ProfilPrixHl, barres: BarreArchiveHl[]) {
  const reste = bilanPrix(profil);
  for (const b of barres) {
    reste.nbLong -= b.nbLong;
    reste.nbShort -= b.nbShort;
    reste.longUsd -= b.longUsd;
    reste.shortUsd -= b.shortUsd;
  }
  return reste.nbLong === 0 && reste.nbShort === 0 && Math.abs(reste.longUsd) < 0.005 && Math.abs(reste.shortUsd) < 0.005;
}

export function colonnesExecutions(niveaux: NiveauPrixHl[]): ColonneHl[] {
  const tranches = new Map<string, ColonneHl>();
  for (const n of niveaux) {
    const id = identifiant(n);
    const c: ColonneHl = tranches.get(id) ?? { debut: n.prixMin, fin: n.prixMax, niveaux: [] };
    c.debut = Math.min(c.debut, n.prixMin);
    c.fin = Math.max(c.fin, n.prixMax);
    c.niveaux.push(n);
    const b = c.barre ??= { ts: 0, longUsd: 0, shortUsd: 0, nbLong: 0, nbShort: 0 };
    if (n.sens === "long") { b.longUsd += n.usd; b.nbLong += n.nombre; }
    else { b.shortUsd += n.usd; b.nbShort += n.nombre; }
    tranches.set(id, c);
  }
  return [...tranches.values()].sort((a, b) => a.debut - b.debut);
}

export async function chargerProfilPrix(d: FiltrePrix, local: boolean, signal: AbortSignal) {
  const initiale = initialePrixHl(d.coin);
  if (!COIN_ARCHIVE_HL.test(d.coin) || (d.adresse !== undefined && (!local || !adresseHlValide(d.adresse)))
    || (!local && !/^[a-z0-9]$/.test(initiale))) throw new Error("Filtre de prix invalide.");
  const params = new URLSearchParams({ depuis: String(d.depuis), jusqua: String(d.jusqua), sens: d.sens });
  if (d.adresse) params.set("adresse", d.adresse);
  const url = local ? urlDaemon("/hlprix/" + encodeURIComponent(d.coin) + "?" + params)
    : "/hl-prix/" + initiale + ".json";
  const r = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]), cache: local ? "no-store" : "default" });
  if (!r.ok) throw new Error("Prix indisponibles.");
  const brut = await r.json();
  const p = lireProfilPrix(local ? brut : brut?.[d.coin], d, !local);
  if (!p) throw new Error("Profil de liquidation incohérent.");
  return p;
}
