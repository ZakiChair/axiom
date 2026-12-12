import type { AlertDef } from "@axiom/alerts";

/** L'activation est un choix. Le calibrage ou une attente d'historique reste affiché à part. */
export const FILTRES_ALERTES = ["Toutes", "Activées", "En pause", "Expirées"] as const;
export type FiltreAlertes = (typeof FILTRES_ALERTES)[number];

export function etatGestion(def: Pick<AlertDef, "actif" | "expireTs">, maintenant: number) {
  if (def.expireTs !== undefined && maintenant >= def.expireTs) return "Expirées";
  return def.actif ? "Activées" : "En pause";
}

export function lireNiveau(saisie: string): number | null {
  const valeur = Number(saisie.trim().replace(",", "."));
  return saisie.trim() && Number.isFinite(valeur) ? valeur : null;
}

/** Un niveau fixe à partir du dernier cours lu au geste, jamais un seuil mobile. */
export function niveauRelatif(cours: number, variation: number): number | null {
  const niveau = Number((cours * (1 + variation / 100)).toPrecision(8));
  if (!Number.isFinite(niveau) || niveau <= 0 || cours <= 0 || (niveau - cours) * variation <= 0) return null;
  return niveau;
}

const pourcentage = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Déplacement du cours vers le seuil. Ne préjuge ni de l'armement ni du sens de franchissement. */
export function ecartAuNiveau(cours: number, niveau: number): string | null {
  if (!Number.isFinite(cours) || cours <= 0) return null;
  const pct = (niveau - cours) / cours * 100;
  if (!Number.isFinite(pct)) return null;
  if (pct && Math.abs(pct) < 0.01) return (pct > 0 ? "↑" : "↓") + " < 0,01 %";
  return (pct > 0 ? "+" : pct < 0 ? "−" : "") + pourcentage.format(Math.abs(pct)) + " %";
}
