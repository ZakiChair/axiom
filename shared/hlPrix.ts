/** Profil des seules liquidations exécutées. Aucun identifiant de compte ou de transaction. */
export interface NiveauPrixHl {
  /** Prix d’exécution moyen pondéré par le notionnel de ce sens. */
  prix: number;
  /** Bornes observées, égales au prix si toutes les exécutions ont le même prix. */
  prixMin: number;
  prixMax: number;
  sens: "long" | "short";
  usd: number;
  nombre: number;
  /** Même tranche de prix pour les deux sens, de 0 (prix bas) à 159. */
  tranche?: number;
}

export interface ProfilPrixHl {
  coin: string;
  /** Millisecondes UTC incluses. */
  depuis: number;
  jusqua: number;
  niveaux: NiveauPrixHl[];
  /** Nombre d’exécutions après filtrage, toutes tranches confondues. */
  total: number;
}

/** Répartit les marchés HIP-3 par ticker afin d'éviter un seul fichier par DEX.
 * Si le ticker commence par un signe, on reprend la première lettre ou le
 * premier chiffre du préfixe. Le nom du marché reste la clé complète. */
export function initialePrixHl(coin: string): string {
  const [prefixe, ticker] = coin.split(":");
  const initiale = ticker?.match(/^[a-z0-9]/i) ?? prefixe?.match(/[a-z0-9]/i);
  return initiale?.[0].toLowerCase() ?? "";
}
