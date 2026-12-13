import type { NiveauPrixHl } from "../../../../shared/hlPrix";

/** Les instantanés journaliers codent un jour UTC entier, sans heure. */
export function periodePrixHl(mode: "executions" | "seuils", depuis: number, jusqua: number) {
  const jour = 86_400_000;
  const date = (ts: number) => new Date(ts).toISOString().slice(0, 10).split("-").reverse().join("/");
  const heure = (ts: number) => new Date(ts).toISOString().slice(11, 16);
  const debut = date(depuis), fin = date(jusqua);
  if (depuis % jour === 0 && (jusqua + 1) % jour === 0) {
    if (debut !== fin) return debut + " – " + fin + " UTC";
    return debut + " UTC" + (mode === "seuils" ? " · heure inconnue" : "");
  }
  if (debut !== fin) return debut + " " + heure(depuis) + " – " + fin + " " + heure(jusqua) + " UTC";
  return debut + " · " + heure(depuis) + (heure(depuis) === heure(jusqua) ? "" : " – " + heure(jusqua)) + " UTC";
}

interface Prix {
  min: number;
  max: number;
  prix: number;
  long: number;
  short: number;
  nbLong: number;
  nbShort: number;
}
export interface LignePrixHl extends Prix { y: number }

function cumuler(a: Prix, b: Prix, poids: number) {
  a.min = Math.min(a.min, b.min);
  a.max = Math.max(a.max, b.max);
  a.prix += (b.prix - a.prix) * poids;
  a.long += b.long;
  a.short += b.short;
  a.nbLong += b.nbLong;
  a.nbShort += b.nbShort;
}

/** Une seule ancre de prix pour les deux sens d'une même tranche, au prix
 * pondéré par les montants. Sans tranche commune, ne fusionner qu'à prix égal. */
export function preparerPrixHl(niveaux: NiveauPrixHl[]) {
  const groupes = new Map<string, Prix>();
  for (const n of niveaux) {
    const cle = n.tranche === undefined ? "p" + n.prix : "t" + n.tranche;
    const long = n.sens === "long";
    const prix = {
      min: n.prixMin, max: n.prixMax, prix: n.prix,
      long: long ? n.usd : 0, short: long ? 0 : n.usd,
      nbLong: long ? n.nombre : 0, nbShort: long ? 0 : n.nombre,
    };
    const groupe = groupes.get(cle);
    if (groupe) cumuler(groupe, prix, n.usd / (groupe.long + groupe.short + n.usd));
    else groupes.set(cle, prix);
  }
  return [...groupes.values()].sort((a, b) => a.prix - b.prix);
}

/** Les pixels sont ceux du moteur, même en mode logarithmique. Aucun volume
 * hors champ reporté au bord. Le zoom sépare les barres précédemment contiguës. */
export function lignesVisiblesHl(groupes: Prix[], pixels: number[], haut: number, hauteur: number) {
  const visibles: LignePrixHl[] = [];
  for (const [i, prix] of groupes.entries()) {
    const y = pixels[i];
    if (y !== undefined && Number.isFinite(y) && y >= haut && y <= haut + hauteur) visibles.push({ ...prix, y });
  }
  const lignes: LignePrixHl[] = [];
  for (const ligne of visibles.sort((a, b) => a.y - b.y)) {
    const avant = lignes.at(-1);
    if (avant && ligne.y - avant.y < 6) {
      const montant = ligne.long + ligne.short;
      const poids = montant / (avant.long + avant.short + montant);
      cumuler(avant, ligne, poids);
      avant.y += (ligne.y - avant.y) * poids;
    } else lignes.push(ligne);
  }
  return lignes;
}

/** Au repos, le montant visible le plus important. Au survol, la ligne la plus proche. */
export function selectionnerPrixHl(lignes: LignePrixHl[], y?: number) {
  let index = -1, meilleur = -Infinity;
  lignes.forEach((ligne, i) => {
    const score = y === undefined ? ligne.long + ligne.short : -Math.abs(y - ligne.y);
    if (score > meilleur) { meilleur = score; index = i; }
  });
  return index;
}
