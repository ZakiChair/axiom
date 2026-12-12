# AXIS sur repli — comparaison du 12 décembre 2026

**Décision.** Conserver le mode classique par défaut. Le mode « Sur repli » reste expérimental et disponible à la demande dans Stratégies et Backtest. Il donne moins de signaux. Sur la période de comparaison, la direction à 48 h s’améliore légèrement sur l’ensemble des actifs, mais la proportion de positions gagnantes recule dans les deux groupes.

## Règles

- L’achat exige les mêmes votes et filtres que le mode classique, avec une clôture strictement inférieure à la clôture précédente. Un repli ne suffit pas à réarmer un achat déjà actif au début de l’historique ou après un stop.
- La vente ferme la position après deux clôtures consécutives au seuil vendeur ou au-dessous. Six votes vendeurs déclenchent la vente dès la première clôture. Un stop suiveur franchi garde son effet dès la clôture. Aucune position courte.
- Le calcul partage ses états avec le graphique, les alertes et le backtest. Une alerte existante conserve les réglages copiés à sa création. Les marqueurs de volume et les retournements potentiels ne comptent pas comme achats ou ventes.
- La correction du décalage des alertes s’applique aux deux modes. Quand une bougie plus récente prouve que la précédente est terminée, le moteur reçoit cette précédente comme clôturée. Le graphique conserve ses données originales.

## Méthode

Sources publiques [Binance Spot, bougies de marché](https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints). Paires contre USDT, barres de 4 h, référence BTCUSDT alignée sur les ouvertures, EMA 100 et autres paramètres par défaut. Aucune interpolation. Signaux de clôture, prix d’exécution théorique à l’ouverture suivante.

L’exploration de plusieurs variantes sur le groupe A, de janvier 2021 à décembre 2023, a motivé le choix du repli et de la confirmation vendeuse. Les données commencent en juillet 2020, ou à la cotation pour SOL. Les proportions directionnelles à 48 h passent de 49,08 % à 55,40 % à l’achat et de 44,04 % à 46,40 % à la vente sur cet échantillon de sélection.

La comparaison ci-dessous porte sur une période ultérieure, **du 1er janvier 2024 au 30 novembre 2026 inclus, en UTC**. Les 1 104 barres précédentes, à partir du 1er juillet 2023, servent d’amorce. Les règles et la période ont été choisies avant le calcul des résultats de comparaison. Des campagnes plus anciennes du projet ont déjà utilisé certaines de ces données. Cette comparaison ne vaut pas validation indépendante.

| Groupe | Mode | Achats suivis d’une hausse | Ventes suivies d’une baisse | Positions gagnantes |
|---|---|---:|---:|---:|
| A | Classique | 174/333 · 52,25 % | 184/337 · 54,60 % | 137/333 · 41,14 % |
| A | Sur repli | 149/298 · 50,00 % | 165/302 · 54,64 % | 120/298 · 40,27 % |
| B | Classique | 139/322 · 43,17 % | 163/326 · 50,00 % | 105/322 · 32,61 % |
| B | Sur repli | 137/288 · 47,57 % | 161/293 · 54,95 % | 87/288 · 30,21 % |
| Ensemble | Classique | 313/655 · 47,79 % | 347/663 · 52,34 % | 242/655 · 36,95 % |
| Ensemble | Sur repli | 286/586 · 48,81 % | 326/595 · 54,79 % | 207/586 · 35,32 % |

Le groupe A comprend BTC, ETH, SOL, XRP, BNB, ADA, LINK et DOGE. Le groupe B comprend LTC, UNI, ATOM, AVAX, NEAR, AAVE, DOT et ETC.

Pour la direction, le prix doit progresser de plus de 0,14 % après un achat, ou reculer de plus de 0,14 % après une vente, entre l’ouverture suivant le signal et la clôture de la douzième barre. Les horizons incomplets sont exclus. Une baisse après une vente mesure le mouvement évité, sans supposer de vente à découvert.

Pour les positions gagnantes, le rendement brut entre les deux ouvertures d’exécution doit dépasser un coût aller-retour forfaitaire de 0,14 %. Seules les positions ouvertes et fermées par signal dans la période sont comptées. Une position déjà ouverte à la fin de l’amorce peut donc donner une vente mesurée sans entrer dans ce taux. La fenêtre Backtest permet de choisir d’autres hypothèses et peut ouvrir une position sur un état déjà actif en début de période.

Les observations peuvent se chevaucher et les actifs partagent des mouvements de marché. Ces proportions ne mesurent ni le gain net cumulé ni le risque de perte. La hausse du taux directionnel agrégé ne se retrouve pas à l’achat dans le groupe A. Aucune supériorité générale n’est établie.

## Reproduction depuis la racine du dépôt

```sh
bun scripts/mesurer-axis-repli.ts --exploration
bun scripts/mesurer-axis-repli.ts --detail
```

Le script utilise le moteur des indicateurs et conserve les réponses brutes dans `scripts/.cache-klines/precision/`, ignoré par Git. Les empreintes SHA-256 des séries normalisées permettent de détecter une révision des données.

- Exploration `b6d936b91cb7b4b631130c22703a30b47381470926929508ac285367afb3e89e`
- Comparaison `ded08aeb7265452192f2bded35a548b14e7369d73b197570e4c4eda89d15141a`
