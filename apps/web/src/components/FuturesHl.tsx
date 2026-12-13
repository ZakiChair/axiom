/** Contrats perpétuels du DEX principal. Chaque relevé est ponctuel et reste local à l’onglet. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { adresseHlValide, chargerActiviteHl, chargerMarchesHl, type MarcheHl } from "../data/futuresHl";
import { basePerp } from "../data/symbol";
import { formatDateHeure, formatPct, formatUsd } from "../lib/format";
import { grapheSansPerp, marketStore } from "../store/market";
import { Bouton, BoutonBascule, BoutonRafraichir, Chargement, EnTeteFenetre, ErreurBloc, Input, Select, Vide } from "./ui";
import { prixUsd } from "./FuturesHl.util";
import { FuturesHlReleve, adresseCourte, type FiltresHl } from "./FuturesHlReleve";
import "./FuturesHl.css";

type Lecture<T> = (signal: AbortSignal) => Promise<T>;

/** Une réponse tardive ne doit jamais se retrouver sous un autre actif ou une autre adresse. */
function useLecture<T>(charger: Lecture<T> | null, revision: number) {
  type Etat = { charger: Lecture<T>; revision: number; date: number; valeur?: T; erreur?: string };
  const [etat, definir] = useState<Etat>();
  useEffect(() => {
    if (!charger) return;
    const controle = new AbortController();
    const { signal } = controle;
    // Évite les requêtes doublées en mode strict et lors du parcours du sélecteur au clavier.
    const attente = setTimeout(async () => {
      try {
        const valeur = await charger(signal);
        if (!signal.aborted) definir({ charger, revision, valeur, date: Date.now() });
      } catch (e) {
        const erreur = e instanceof Error && e.message.startsWith("Hyperliquid")
          ? e.message : "Hyperliquid est inaccessible. Réessayez dans un instant.";
        if (!signal.aborted) definir({ charger, revision, erreur, date: Date.now() });
      }
    }, 120);
    return () => { clearTimeout(attente); controle.abort(); };
  }, [charger, revision]);
  return etat?.charger === charger ? etat : undefined;
}

function Marche({ marche }: { marche: MarcheHl }) {
  const { funding, variation24hPct } = marche;
  return (
    <dl className="fut-indicateurs">
      <div><dt>Mark</dt><dd>{prixUsd(marche.mark)}</dd>
        <dd className={variation24hPct === null ? "" : variation24hPct < 0 ? "text-down" : "text-up"}>
          {formatPct(variation24hPct)} · 24 h
        </dd>
      </div>
      <div><dt>Intérêt ouvert</dt><dd>{formatUsd(marche.oiUsd)}</dd></div>
      <div><dt>Funding / h</dt><dd>{formatPct(funding === null ? null : funding * 100, 4)}</dd></div>
      <div><dt>Volume 24 h</dt><dd>{formatUsd(marche.volume24hUsd)}</dd></div>
    </dl>
  );
}

function FiltreAdresse({ appliquer }: { appliquer: (adresse: string) => void }) {
  const [saisie, saisir] = useState("");
  const [invalide, signaler] = useState(false);
  return (
    <form className="fut-adresse" onSubmit={e => {
      e.preventDefault();
      const adresse = saisie.trim();
      if (!adresseHlValide(adresse)) return signaler(true);
      appliquer(adresse.toLowerCase());
    }}>
      <Input type="text" autoComplete="off" autoCapitalize="none" spellCheck={false}
        aria-label="Adresse publique" placeholder="Adresse publique 0x…" aria-invalid={invalide}
        value={saisie} onChange={e => { saisir(e.target.value); signaler(false); }} />
      <Bouton type="submit">Appliquer</Bouton>
      {invalide && <p role="alert" className="text-down">Adresse attendue au format 0x suivi de 40 caractères hexadécimaux.</p>}
      <p>Seule l’adresse publique est envoyée à Hyperliquid. Ne saisissez jamais de clé privée.</p>
    </form>
  );
}

export default function FuturesHl({ children }: { children: ReactNode }) {
  const [graphe] = useState(() => {
    const { symbol, exchange } = marketStore.getState();
    return { symbol, base: grapheSansPerp({ symbol, exchange }) ? null : basePerp(symbol, exchange) };
  });
  const [choix, choisir] = useState<string>();
  const [filtres, modifier] = useState<FiltresHl>({ vue: "positions", action: "toutes", sens: "tous" });
  const [auto, automatiser] = useState(false);
  const panneau = useRef<HTMLElement>(null);
  const [adresse, definirAdresse] = useState<string>();
  const [edition, editer] = useState(false);
  const [revision, rafraichir] = useState(0);
  const catalogue = useLecture(chargerMarchesHl, revision);
  const marches = useMemo(() => [...(catalogue?.valeur ?? [])].sort((a, b) => a.coin.localeCompare(b.coin)), [catalogue]);
  const marche = marches.find(m => choix ? m.coin === choix : m.coin.toUpperCase() === graphe.base);
  const coin = marche?.coin;
  const lire = useMemo(() => coin
    ? (signal: AbortSignal) => chargerActiviteHl(coin, signal, adresse)
    : null, [coin, adresse]);
  const resultat = useLecture(lire, revision);
  const chargement = catalogue?.revision !== revision || (!!coin && resultat?.revision !== revision);
  const activite = resultat?.valeur;
  const interruption = !!(catalogue?.erreur || resultat?.erreur || activite?.limite ||
    (activite && Math.min(activite.nbPositionsLues, activite.nbHistoriquesLus) < activite.adresses.length));

  useEffect(() => {
    if (!auto || chargement || edition) return;
    if (interruption || !coin) {
      automatiser(false);
      return;
    }
    const timer = setInterval(() => {
      const cible = panneau.current;
      if (!document.hidden && cible?.getClientRects().length && !cible.closest("[inert]") && getComputedStyle(cible).visibility === "visible") {
        rafraichir(r => r + 1);
      }
    }, 60_000);
    return () => clearInterval(timer);
  }, [auto, chargement, interruption, coin, edition]);

  function actualiserSiAncien() {
    if (catalogue && Date.now() - catalogue.date >= 60_000) rafraichir(r => r + 1);
  }

  function filtrer(adresse?: string) {
    actualiserSiAncien();
    editer(false);
    definirAdresse(adresse);
  }

  return (
    <>
      <EnTeteFenetre mnemo="FUT" titre="Futures Hyperliquid"
        sousTitre={<><strong>Hyperliquid</strong>{catalogue?.valeur && ` · Marché au ${formatDateHeure(catalogue.date)}`}</>}
        actions={<BoutonRafraichir libelle={chargement ? "Lecture…" : "Rafraîchir"} disabled={chargement} onClick={() => rafraichir(r => r + 1)} />} />
      {children}
      <section ref={panneau} className="futures-hl" aria-label="Futures Hyperliquid" aria-busy={chargement}>
        {!catalogue && <Chargement libelle="Lecture des marchés Hyperliquid…" />}
        {catalogue?.erreur && <ErreurBloc>{catalogue.erreur}</ErreurBloc>}
        {catalogue?.valeur && (
          <>
            <div className="fut-choix">
              <Select aria-label="Actif Hyperliquid" value={coin ?? ""} onChange={e => { actualiserSiAncien(); choisir(e.target.value); }}>
                {!coin && <option disabled value="">Choisir un actif</option>}
                {marches.map(m => <option key={m.coin} value={m.coin}>{m.coin}-PERP</option>)}
              </Select>
              <BoutonBascule actif={auto} disabled={!coin || interruption} onClick={() => automatiser(!auto)}
                title="Relire chaque minute tant que le panneau est visible">Auto · 1 min</BoutonBascule>
              {adresse ? (
                <Bouton aria-label="Retirer le filtre d’adresse" title={adresse} onClick={() => filtrer()}>
                  {adresseCourte(adresse)} ×
                </Bouton>
              ) : (
                <Bouton aria-label="Filtrer par adresse" aria-expanded={edition} onClick={() => editer(!edition)}>
                  <span className="fut-verbe">Filtrer par </span>adresse
                </Bouton>
              )}
            </div>
            {edition && <FiltreAdresse appliquer={filtrer} />}
            {marche ? <Marche marche={marche} /> : (
              <Vide>Aucun perpétuel identifié pour {choix ?? graphe.symbol}. Choisissez un actif Hyperliquid.</Vide>
            )}
            {chargement && !activite && coin && <Chargement libelle={`Lecture des positions et exécutions ${coin}…`} />}
            {resultat?.erreur && <ErreurBloc>{resultat.erreur}</ErreurBloc>}
            {coin && activite && (
              <FuturesHlReleve coin={coin} releve={activite} adresse={adresse} filtrer={filtrer}
                filtres={filtres} modifier={modifier} />
            )}
          </>
        )}
      </section>
    </>
  );
}
