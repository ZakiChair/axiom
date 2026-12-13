/** L'archive utilise la connexion Hyperliquid existante. Les trades donnent
 * des adresses publiques à lire, jamais la preuve d'une liquidation. Celle-ci
 * exige un userFill explicite. Le quota reste neuf makers et le coffre HLP. */
import type { Database } from "bun:sqlite";
import { COIN_ARCHIVE_HL, type LiquidationArchiveHl } from "../../../shared/hlArchive";
import { URL_INFO } from "../../../shared/hyperliquidScan";
import { ADRESSE_HL, archiverLiquidationsHl, assurerArchiveLiquidations, liquidationConfirmeeHl } from "./hlArchiveIngestion";
import { ajouterAdressesHl, assurerArchivePositions, lireDrapeauHistorique } from "./hlPositionsArchiveBase";

export interface ArchiveFluxHl {
  trade: (users: unknown) => void;
  executions: (user: string, fills: unknown[]) => void;
}

export function creerFluxArchiveHl(d: Database, telecharger: (url: string, init: RequestInit) => Promise<Response> = fetch) {
  let actif = false;
  let coins: string[] = [];
  let prochain = 0;
  let chargement: AbortController | undefined;
  const comptes = new Set<string>();

  function viderAdresses() {
    if (!comptes.size) return;
    try {
      // Le drapeau peut changer entre deux actualisations du catalogue.
      // Le finally jette alors le tampon, même en cas de réactivation ultérieure.
      if (!lireDrapeauHistorique(d)) return desactiver();
      ajouterAdressesHl(d, [...comptes], Date.now(), "flux");
    } catch (e) {
      console.error("[axiomd] Échec de l’enregistrement des adresses HL", e);
    } finally {
      comptes.clear();
    }
  }

  function desactiver() {
    actif = false;
    coins = [];
    prochain = 0;
    chargement?.abort();
    chargement = undefined;
    comptes.clear();
  }

  function arreter() {
    viderAdresses();
    desactiver();
  }

  /** Appelé au démarrage et à chaque lecture du KV. En cas de panne, conserve
   * les marchés établis et n'ouvre aucune connexion auxiliaire. */
  async function actualiser() {
    if (!lireDrapeauHistorique(d)) return desactiver();
    if (!actif) {
      assurerArchivePositions(d);
      assurerArchiveLiquidations(d);
      // Une liquidation peut être vue chez la victime et sa contrepartie.
      // On conserve les deux observations, seul le trade alimente le graphe.
      d.run(`CREATE TABLE IF NOT EXISTS hl_executions_flux (
        coin TEXT NOT NULL, temps INTEGER NOT NULL, tid INTEGER NOT NULL,
        compte TEXT NOT NULL, brut TEXT NOT NULL,
        PRIMARY KEY(coin,temps,tid,compte)
      ) WITHOUT ROWID`);
      actif = true;
    }
    if (chargement || Date.now() < prochain) return;
    const controle = new AbortController();
    chargement = controle;
    prochain = Date.now() + 60_000;
    try {
      const reponse = await telecharger(URL_INFO, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "meta" }),
        signal: AbortSignal.any([controle.signal, AbortSignal.timeout(10_000)]),
      });
      if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`);
      const { universe } = await reponse.json() as { universe?: unknown };
      if (!Array.isArray(universe)) throw new Error("Catalogue de marchés absent");
      const valides = universe.filter(m => typeof m?.name === "string" && !m.isDelisted && COIN_ARCHIVE_HL.test(m.name));
      if (!valides.length) throw new Error("Aucun marché actif");
      if (controle.signal.aborted) return;
      if (!lireDrapeauHistorique(d)) return desactiver();
      // Limite de 1 000 souscriptions par IP, partagée avec le navigateur et les abonnements de compte.
      coins = [...new Set<string>(valides.map(m => m.name))].slice(0, 900);
      prochain = Date.now() + 30 * 60_000;
    } catch (e) {
      if (!controle.signal.aborted) console.error("[axiomd] Catalogue perpétuels HL indisponible", e);
    } finally {
      if (chargement === controle) chargement = undefined;
    }
  }

  function trade(users: unknown) {
    if (!actif || !Array.isArray(users)) return;
    for (const adresse of users) {
      if (typeof adresse === "string" && ADRESSE_HL.test(adresse)) comptes.add(adresse.toLowerCase());
    }
    if (comptes.size >= 5000) viderAdresses();
  }

  function executions(user: string, fills: unknown[]) {
    if (!actif) return;
    const lot: { liquidation: LiquidationArchiveHl; fill: unknown }[] = [];
    for (const f of fills) {
      const l = liquidationConfirmeeHl(user, f, "flux");
      if (l) lot.push({ liquidation: l, fill: f });
    }
    if (!lot.length) return;
    if (!lireDrapeauHistorique(d)) return desactiver();
    try {
      d.transaction(() => {
        const inserer = d.query("INSERT OR IGNORE INTO hl_executions_flux VALUES(?,?,?,?,?)");
        for (const { liquidation: l, fill } of lot) {
          inserer.run(l.coin, l.temps, l.tid, user.toLowerCase(), JSON.stringify(fill));
        }
        archiverLiquidationsHl(d, lot.map(r => r.liquidation));
      })();
    } catch (e) {
      console.error("[axiomd] Échec de l’archivage des liquidations HL", e);
    }
  }
  return { marches: () => coins, actualiser, arreter, trade, executions, viderAdresses };
}
