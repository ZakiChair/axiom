# AXIS « 3 clôtures » — comparaison descriptive du 13 décembre 2026

**Le mode classique reste le réglage par défaut.** Le mode expérimental « 3 clôtures » s’adresse aux utilisateurs qui veulent espacer les signaux. Sur 16 actifs en 4 h entre janvier 2024 et novembre 2026, la part des positions soldées à perte en 48 h ou moins passe de 9,62 % à 7,64 %. La durée de détention augmente. Toutes durées confondues, la part des gains recule de 36,95 % à 36,00 % et le rendement médian net passe de −2,60 % à −2,83 %. Les historiques ont déjà servi dans le projet. Cette comparaison ne valide aucune capacité prédictive.

## Fonctionnement

- **Achat.** À plat, attendre trois clôtures consécutives réunissant le score acheteur et les filtres d’entrée. Le premier achat possible intervient donc deux bougies après le premier signal classique d’une séquence continue. Une interruption remet le compteur à zéro. Une condition déjà vraie à l’amorce doit d’abord redevenir fausse.
- **Vente.** Comme sur repli, attendre deux clôtures consécutives au seuil vendeur ou au-dessous. Un score de −6 ou un franchissement du stop suiveur déclenche la sortie dès la première clôture. Après un stop seul, attendre le réarmement puis trois nouvelles confirmations. AXIS reste long ou à plat.
- **Utilisation.** Choisir *Stratégies → AXIS → 3 clôtures* ou *Backtest → AXIS 3 clôtures (4h) · expérimental*. Le graphique, les alertes et le backtest utilisent le même calcul à paramètres, historiques et séries auxiliaires identiques. Une alerte existante garde ses réglages. Sans référence disponible, le garde-fou de régime ne s’applique pas. La variante ne modifie ni AXIS S/R ni les retournements heuristiques.

## Protocole

Les [bougies et groupes du rapport sur repli](rapport-repli-2026-12-12.md) proviennent du marché au comptant Binance, paires USDT, barres de 4 h sans interpolation. Le groupe A comprend BTC, ETH, SOL, XRP, BNB, ADA, LINK et DOGE. Le groupe B comprend LTC, UNI, ATOM, AVAX, NEAR, AAVE, DOT et ETC. Paramètres par défaut, dont seuils +5 et −4, EMA 200 de l’actif et BTCUSDT au-dessus de son EMA 100, avec alignement sur les ouvertures. Aucun stop ajouté. Ces résultats ne couvrent pas les contrats perpétuels ni les données Hyperliquid.

Le calcul se fait à la clôture et l’exécution simulée au prix d’ouverture suivant. Le rendement net par position correspond à la variation relative entre les deux prix d’exécution, diminuée de **0,14 % de coût forfaitaire aller-retour**. Les moyennes sont arithmétiques, chaque position pèse autant. Seules les positions ouvertes et fermées par signal pendant la période comptent. Le backtest interactif peut ouvrir une position dès le début de sa fenêtre si le dernier état de l’amorce est déjà acheteur et solder une position en fin de données.

La part des pertes rapides divise le nombre de positions fermées à perte dans le délai indiqué par le nombre total de positions closes. Une sortie retardée peut à elle seule déplacer une perte au-delà de 48 h. Les seuils de 72, 96 et 144 h, les résultats toutes durées confondues et la direction du prix après le signal complètent donc la lecture.

## Exploration sur A, du 1er janvier 2021 au 31 décembre 2023 UTC

L’amorce débute le 1er juillet 2020 ou à la cotation de SOL. La grille ci-dessous fait varier le nombre de clôtures consécutives nécessaires à l’achat, à la vente et pour les seuls filtres de tendance de l’actif et de BTC. L’unanimité vendeuse conserve toujours son effet immédiat. La combinaison 3/2/1 a été retenue pour sa plus faible part de pertes rapides, avant le calcul de la comparaison suivante. Il s’agit d’une sélection sur historique.

| Achat / vente / tendance | Positions | Pertes ≤ 48 h | Pertes ≤ 96 h | Gagnantes | Moyenne nette |
|---|---:|---:|---:|---:|---:|
| 1/1/1 · classique | 322 | 8,39 % | 25,16 % | 38,20 % | +7,06 % |
| 2/1/1 | 302 | 7,95 % | 24,17 % | 35,10 % | +6,93 % |
| 3/1/1 | 285 | 7,37 % | 24,56 % | 37,54 % | +7,63 % |
| 1/2/1 | 298 | 6,71 % | 20,13 % | 39,26 % | +8,10 % |
| 2/2/1 | 279 | 6,09 % | 19,00 % | 36,92 % | +7,89 % |
| **3/2/1 · 3 clôtures** | **263** | **4,18 %** | **18,25 %** | **38,78 %** | **+8,82 %** |
| 1/1/3 | 298 | 8,39 % | 24,83 % | 38,93 % | +7,60 % |
| 1/1/6 | 268 | 7,09 % | 23,88 % | 38,81 % | +7,99 % |
| 1/1/12 | 237 | 9,70 % | 27,43 % | 39,66 % | +7,55 % |

## Comparaison du 1er janvier 2024 au 30 novembre 2026 UTC

L’amorce comprend les 1 104 bougies précédentes, à partir du 1er juillet 2023. Seules les trois configurations livrées sont calculées ici. La grille d’exploration ne s’exécute pas sur cette période.

| Groupe | Mode | Pertes ≤ 48 h | Pertes ≤ 96 h | Gagnantes | Moyenne nette | Médiane nette | Durée moyenne |
|---|---|---:|---:|---:|---:|---:|---:|
| A | Classique | 27/333 · 8,11 % | 29,43 % | 41,14 % | +3,12 % | −1,77 % | 212,6 h |
| A | Sur repli | 23/298 · 7,72 % | 28,19 % | 40,27 % | +3,73 % | −1,54 % | 227,3 h |
| A | 3 clôtures | 18/284 · 6,34 % | 26,06 % | 40,49 % | +3,81 % | −1,68 % | 231,4 h |
| B | Classique | 36/322 · 11,18 % | 37,89 % | 32,61 % | +1,31 % | −3,90 % | 186,7 h |
| B | Sur repli | 31/288 · 10,76 % | 37,15 % | 30,21 % | +1,36 % | −4,19 % | 194,5 h |
| B | 3 clôtures | 24/266 · 9,02 % | 35,34 % | 31,20 % | +1,77 % | −3,97 % | 201,1 h |
| A + B | Classique | 63/655 · 9,62 % | 33,59 % | 242/655 · 36,95 % | +2,23 % | −2,60 % | 199,9 h |
| A + B | Sur repli | 54/586 · 9,22 % | 32,59 % | 207/586 · 35,32 % | +2,56 % | −2,97 % | 211,2 h |
| A + B | 3 clôtures | 42/550 · 7,64 % | 30,55 % | 198/550 · 36,00 % | +2,82 % | −2,83 % | 216,7 h |

Face au classique, la part des pertes en 48 h ou moins baisse sur 11 actifs et augmente sur ETH, SOL, LINK, LTC et AAVE. Sur l’ensemble, elle passe de 22,60 % à 20,18 % à 72 h et de 45,65 % à 42,36 % à 144 h. La moyenne nette progresse sur 12 actifs sur 16. De fortes hausses peuvent tirer cette moyenne vers le haut malgré une médiane négative. Les mouvements des actifs sont liés et les positions ne couvrent pas les mêmes périodes. Le rendement moyen par position ne suffit pas à déduire le rendement cumulé ou le risque d’un portefeuille.

Pour isoler la direction à 48 h, on compare l’ouverture suivant le signal à la clôture de la douzième bougie, indépendamment du moment de la sortie. Les horizons incomplets sont exclus. La hausse doit dépasser +0,14 % après un achat, la baisse dépasser 0,14 % après une vente. Une vente clôt une position longue, sans ouvrir de position courte.

| Mode | Achats suivis d’une hausse | Ventes suivies d’une baisse |
|---|---:|---:|
| Classique | 313/655 · 47,79 % | 347/663 · 52,34 % |
| Sur repli | 286/586 · 48,81 % | 326/595 · 54,79 % |
| 3 clôtures | 265/550 · 48,18 % | 310/559 · 55,46 % |

La hausse après achat est moins fréquente dans le groupe A avec trois clôtures (50,35 % contre 52,25 %) et plus fréquente dans le groupe B (45,86 % contre 43,17 %). La mesure la plus nette concerne la réduction des allers-retours rapides. Le recul de la fréquence des gains toutes durées confondues dans les deux groupes invite à conserver le choix explicite du mode.

## Reproduction à la racine du dépôt

```sh
bun scripts/mesurer-axis-persistance.ts --exploration
bun scripts/mesurer-axis-persistance.ts --detail
```

Les scripts partagent la lecture du cache de bougies et les contrôles de continuité avec la comparaison sur repli. L’exploration vérifie que les états de la grille 1/1/1 et 3/2/1 coïncident à chaque bougie avec ceux du moteur. Les séries normalisées conservent les empreintes SHA-256 du précédent rapport.

- Exploration `b6d936b91cb7b4b631130c22703a30b47381470926929508ac285367afb3e89e`
- Comparaison `ded08aeb7265452192f2bded35a548b14e7369d73b197570e4c4eda89d15141a`
