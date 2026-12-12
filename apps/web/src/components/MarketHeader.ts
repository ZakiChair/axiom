import { createContext } from "react";

// Le bandeau du graphique principal alimente aussi l'en-tête de bureau.
// Le portail conserve un seul abonnement aux variations de marché.
export const MarketHeader = createContext<HTMLDivElement | null>(null);
