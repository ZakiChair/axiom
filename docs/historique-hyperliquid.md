# Historique Hyperliquid

Depuis la palette d’AXIOM, ouvre **FUT → Historique HL**. Les filtres
s’appliquent à l’ensemble de la sélection, y compris les pages suivantes.
Le graphique et les relevés utilisent l’heure UTC. Le lien
`/?vue=historique-hl` ouvre une vue temporaire sans remplacer l’agencement
habituel. Sélectionne **Archive publique** pour consulter les agrégats sans
import, puis **Archives locales** pour retrouver le détail.

## Lire les données

- **Liquidations** montre les longs au-dessus de zéro et les shorts
  au-dessous. Chaque barre additionne les quantités exécutées multipliées par
  leur prix d’exécution, en dollars. Ce montant diffère de la perte du compte.
  Une liquidation fractionnée produit plusieurs exécutions. Le même échange
  observé chez les deux parties ne compte qu’une fois. Déplace le curseur,
  touche la barre ou utilise les flèches, puis **Détail** pour zoomer.
- Le détail local indique la quantité, le prix exécuté, le prix de référence
  (*mark*) lorsqu’il est fourni, la méthode et la source. Ouvre **ID** pour
  voir l’heure à la milliseconde et les valeurs sans abréviation. Clique sur
  une adresse pour filtrer les deux vues.
- **Positions** représente les positions ouvertes à la date choisie. Le
  seuil communiqué par la place peut évoluer avec la marge, le financement
  ou les autres positions du compte. Les prix absents ou nuls sont exclus
  de la répartition. Les positions correspondantes restent dans le total.
  Pour les grandes sélections, les seuils sont regroupés par rang de prix
  pour chaque sens. Un seuil très éloigné influe ainsi moins sur la
  précision près du cours. La liste conserve les prix individuels.
- Un relevé de positions et une liquidation exécutée décrivent deux faits
  différents. La fermeture volontaire, la disparition d’une ligne et le
  franchissement d’un seuil ne suffisent jamais à établir une liquidation.

## Lire les montants par prix

Ouvre **Liquidations → Par prix** ou utilise le lien `/?vue=prix-hl`.
Le raccourci affiche le profil sur les bougies journalières de BTC sans
changer la configuration enregistrée du terminal.

- **Longs** correspond à la liquidation d’une position acheteuse et
  **Shorts** à celle d’une position vendeuse. Deux sens peuvent coexister
  au même prix. Le profil conserve leurs montants et leurs effectifs séparés.
- Le calcul se fait au prix réellement exécuté sur l’intégralité de la
  sélection. Jusqu’à 160 prix distincts, chaque prix est conservé. Au-delà,
  160 tranches de même largeur logarithmique couvrent les prix observés.
  Les bornes indiquent les extrêmes observés, la moyenne est pondérée par le
  montant en dollars de chaque exécution.
- Avec le service local, la période UTC, le sens et le compte filtrent le
  calcul. L’archive publique fournit le profil de la période complète
  et permet d’isoler un sens. Les données détaillées restent en local.
- Le profil superposé aux bougies correspond à la sélection de FUT.
  Choisis **Afficher sur le graphique**, puis **Voir le graphique** pour
  réduire la fenêtre. Les deux couleurs d’une barre indiquent les montants
  liquidés de chaque côté. Survole ou touche un niveau pour lire ses prix
  et ses montants. Si plusieurs tranches se chevauchent à l’écran, la barre
  les rassemble et la légende indique leur étendue.
  Déplacer le graphique ou changer l’unité de temps permet d’examiner les
  niveaux sur une autre échelle. Si les niveaux sont hors champ, élargis
  la période visible. Sur un graphique au comptant, le cours de la place
  affichée peut différer du prix d’exécution du perpétuel Hyperliquid.
- Le profil de **Positions** montre les seuils susceptibles de déclencher
  une liquidation. Il remplace le profil des exécutions sur le graphique.
  Le changement de marché retire la projection.

## Étendue de l’historique

Le jeu [Reservoir de Hydromancer](https://huggingface.co/datasets/Hydromancer/hyperliquid-reservoir/tree/6b40203b4363771c26d4b1ecfda7dca92263e3d4)
inclut le DEX principal et les marchés HIP-3. Le nom du marché conserve son
préfixe, par exemple `xyz:NVDA`. [Hydromancer](https://hydromancer.xyz)
diffuse ces données sous [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

| Données vérifiées dans cette version | Couverture |
| --- | --- |
| Liquidations du 28 juillet 2025 au 17 novembre 2026 inclus | 7 862 966 exécutions sur 468 marchés, dont 5 620 514 longs et 2 242 452 shorts |
| Positions relevées le 15 décembre 2025, le premier de chaque mois de janvier à novembre 2026 et le 17 novembre 2026 | 3 810 195 observations sur 13 dates, 432 362 comptes distincts |
| Dernier instantané du 17 novembre 2026 | 395 022 positions ouvertes sur 132 227 comptes |

La date d’un instantané provient du fichier, sans heure exacte. Il est
impossible de déduire tous les mouvements intervenus entre deux dates.
Les totaux quotidiens du site sont arrondis au centime par marché et par
sens. Le site télécharge uniquement le groupe d’actifs nécessaire. Les
fichiers publiés dans `apps/web/public/hl-reservoir` et
`apps/web/public/hl-prix` excluent les adresses.

## Collecte sur cette machine

Lance `axiomd` avec le [mode local](../README.md), ouvre son URL locale,
puis sélectionne **Activer la collecte** dans l’historique. Le réglage est
mémorisé dans `hl/historique`. Aucune clé de portefeuille, signature ou
passation d’ordre. **Arrêter la collecte** conserve la base. Le suivi
nécessite un daemon en fonctionnement et une connexion réseau.

- Le [service de lecture des comptes de Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals)
  fournit les positions par adresse. Le collecteur parcourt le classement,
  les comptes du flux de transactions et, sur inscription explicite, les
  adresses des archives. Il observe le DEX principal, sans minimum de
  position. Les quotas sont partagés avec le scanner LIQHL. Une interrogation
  de tous les comptes connus prend du temps et certains comptes restent inconnus.
- Le graphique utilise le dernier état lu de chaque compte dans la période,
  y compris une liste vide quand le compte a soldé ses positions. Les
  lectures sont asynchrones. Une erreur laisse intact le dernier état valide.
  Les instantanés Reservoir sont consultables séparément.
- La collecte [WebSocket Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)
  utilise les transactions des marchés actifs pour découvrir des comptes.
  Les confirmations de liquidation proviennent des exécutions de neuf
  teneurs de marché en rotation et du coffre de liquidation HLP. Cette
  couverture est partielle. Un trou dans la série peut signaler une
  interruption ou une exécution hors du périmètre observé.
- Les états, les adresses publiques et les liquidations sont stockés dans
  `apps/daemon/axiom.db`, hors Git. Le volume augmente avec les observations.
  Les champs bruts complémentaires des comptes et les exécutions de
  liquidation brutes du flux restent dans les tables locales
  `hl_etats_comptes` et `hl_executions_flux`. Les frais et le PnL d’une
  contrepartie appartiennent à ce compte. Le graphe retient le sens de la
  victime même si la liquidation est vue chez la contrepartie.
  Prévois plusieurs Go pour l’import et surveille l’espace disponible.
  Une sauvegarde cohérente peut être faite avec la commande `.backup` de
  SQLite. Évite de publier la base, elle contient aussi les autres données
  locales du terminal.

## Reproduire l’import

Les commandes suivantes se lancent à la racine du dépôt avec Bun. DuckDB
sert uniquement à convertir les fichiers Parquet hors ligne. Garde les
Parquet sources pour les colonnes complémentaires telles que frais, PnL
réalisé et hachage de transaction. Place les 17 fichiers de liquidations et
les 13 fichiers de positions de la révision ci-dessus dans les sous-dossiers
`liquidations` et `snapshots` d’un répertoire privé extérieur au dépôt. Pour un
import volumineux, arrête le daemon afin de limiter la concurrence en écriture.

```bash
umask 077
dossier="$HOME/.local/share/axiom/hyperliquid/reservoir/6b40203b4363771c26d4b1ecfda7dca92263e3d4"
(
  cd "$dossier" || exit 1
  duckdb -bail <<'SQL'
SET TimeZone='UTC';
COPY (
  SELECT coin, epoch_ms(timestamp) AS temps, trade_id AS tid,
         CASE side WHEN 'sell' THEN 'long' WHEN 'buy' THEN 'short' END AS sens,
         lower(address) AS adresse, price AS prix, size AS quantite,
         liquidation_mark_px AS mark, liquidation_method AS methode
  FROM read_parquet('liquidations/*.parquet', union_by_name=true)
  WHERE is_liquidation ORDER BY coin,temps,tid
) TO 'evenements.ndjson' (FORMAT JSON, ARRAY FALSE);
SQL
) && bun scripts/importer-hl.ts --reservoir < "$dossier/evenements.ndjson"
```

Chaque ligne Reservoir décrit le côté du compte liquidé. La vente ferme un
long et l’achat ferme un short. Conserve les deux méthodes, marché et reprise
par le coffre. Pour les positions, utilise le jour du fichier et conserve
toutes les colonnes d’origine.

```bash
for fichier in "$dossier"/snapshots/positions_*.parquet
do
  jour=$(basename "$fichier" .parquet)
  jour=${jour#positions_}
  duckdb -bail -c "COPY (SELECT * FROM '$fichier' ORDER BY market, \"user\") TO '$dossier/$jour.ndjson' (FORMAT JSON, ARRAY FALSE)" || break
  bun scripts/importer-positions-hl.ts "$jour" "$dossier/$jour.ndjson" || break
done
```

La commande facultative `bun scripts/importer-positions-hl.ts --adresses`
inscrit les comptes connus dans la rotation locale. L’activation du suivi
reste indépendante de cette inscription.

Les [archives officielles de Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/historical-data)
peuvent compléter des périodes manquantes. L’accès AWS peut être facturé au
demandeur. Pour importer un fichier `node_fills_by_block` déjà disponible,
utilise `lz4 -dc fichier.lz4 | bun scripts/importer-hl.ts`. Seules les
exécutions identifiant explicitement le compte liquidé sont retenues. Les
imports sont rejouables. En cas de recouvrement, la première exécution
enregistrée pour un même marché, temps et identifiant est conservée.

## Régénérer les séries quotidiennes et les profils de prix

Utilise une base vierge dédiée pour empêcher qu’une exécution déjà collectée
en direct masque son homologue Reservoir. Aucun autre flux ne doit entrer
dans cette base. Vérifie les nombres ci-dessus avant de publier les fichiers.

```bash
base=$(mktemp -d)/reservoir.db
bun scripts/importer-hl.ts --reservoir --db "$base" < "$dossier/evenements.ndjson" &&
  bun scripts/exporter-hl-public.ts --db "$base" &&
  bun scripts/exporter-hl-prix.ts --db "$base"
```

L’export quotidien comporte 57 723 combinaisons marché et jour. Chaque ligne donne le
début du jour UTC en millisecondes Unix, les montants longs et shorts en USD
puis les deux nombres d’exécutions dans le même ordre. Conserve le fichier
`LICENCE.txt` avec les données. L’export par prix contient 88 569 groupes
définis par le marché, la tranche de prix et le sens liquidé.
