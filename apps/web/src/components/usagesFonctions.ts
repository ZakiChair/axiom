/** Lues et recherchées uniquement à l'ouverture du catalogue. Le libellé, la catégorie
 * et l'action restent ceux du registre et des raccourcis de la barre d'outils. */
export const USAGES_FONCTIONS: Readonly<Record<string, string>> = {
  // Marché et dérivés
  CBPREM: "Mesurer l’écart de prix entre Coinbase et Binance.",
  DOM: "Estimer le coût d’exécution selon la taille d’un ordre.",
  FUNDX: "Comparer les taux de financement entre plateformes.",
  LIQ: "Voir les liquidations par prix et par heure, puis les clôtures hors liquidation sur Hyperliquid.",
  OMON: "Explorer la volatilité implicite par échéance et prix d’exercice.",
  SQZ: "Croiser le financement et la variation de l’intérêt ouvert.",
  TERM: "Comparer les écarts annualisés entre prix à terme et au comptant.",
  VOL: "Situer la volatilité réalisée dans son historique.",
  FUT: "Voir les positions et clôtures des comptes suivis par actif.",
  CQTAKR: "Comparer les volumes d’achats et de ventes au marché.",

  // Macro et marchés traditionnels
  COT: "Suivre les positions nettes par catégorie de traders.",
  ECO: "Consulter les horaires et résultats des annonces économiques.",
  FUND: "Rechercher une entreprise et ses dates de résultats.",
  GLOBE: "Localiser les passages maritimes et suivre le trafic aérien.",
  NETLIQ: "Estimer les liquidités à partir du bilan de la Fed.",
  RATE: "Comparer taux directeurs, inflation et croissance par pays.",

  // Chaînes et stablecoins
  BPL: "Situer le prix du bitcoin par rapport au modèle de puissance.",
  CHAIN: "Suivre les adresses actives, les transactions et les frais.",
  CYCLE: "Comparer le cours du bitcoin après chaque halving.",
  MINE: "Estimer le coût de minage d’un bitcoin selon le prix de l’électricité.",
  STBL: "Suivre l’offre et les écarts à la parité avec le dollar.",
  WHALES: "Repérer les gros transferts et les positions des comptes suivis.",
  CQMINE: "Comparer les quantités de bitcoins extraites par société.",

  // Analyse
  BRIEF: "Préparer la séance ou faire le bilan des opérations du jour.",
  CAP: "Mesurer le poids du bitcoin et des autres cryptos.",
  CORR: "Identifier les actifs dont les rendements évoluent ensemble.",
  DIST: "Traduire les rendements historiques en niveaux de prix.",
  EQS: "Filtrer les actifs par variation, volume ou indicateur.",
  EVTS: "Comparer les cours avant et après une série d’annonces.",
  MAP: "Visualiser les hausses et baisses par capitalisation.",
  NEWS: "Lire les dernières publications et ouvrir leurs sources.",
  SEAG: "Comparer les rendements par mois, jour ou heure.",
  SECT: "Classer les secteurs par performance et voir leurs actifs.",

  // Risque et portefeuille
  BT: "Tester des règles sur les cours passés, frais compris.",
  EXPY: "Analyser les résultats des opérations par contexte.",
  NOTE: "Associer une observation datée à un actif et à son prix.",
  PAPER: "Simuler des ordres sans engager d’argent réel.",
  PORT: "Suivre les positions, les gains et les pertes.",
  SCEN: "Simuler l’effet d’un choc de marché sur le portefeuille.",

  // Outils
  DATA: "Vérifier la fraîcheur des données et les erreurs des sources.",
  REPLAY: "Rejouer les transactions au comptant de Binance.",
  ALRT: "Créer une alerte sur un prix ou un indicateur.",
  TICKER: "Afficher ou masquer le fil d’actualités.",
};
