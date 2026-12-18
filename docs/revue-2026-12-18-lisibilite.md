# AXIOM · Revue de lisibilité du 18 décembre 2026

Le problème le plus gênant se reproduisait avec un seul indicateur. En ajoutant SuperTrend, les bougies d’un cours compris entre 100 et 119 se retrouvaient dans une bande occupant moins d’un cinquième du panneau. Le moteur traçait aussi les codes de tendance −1 et +1 sur l’axe des prix. Avec la correction, le test exige que ce même intervalle occupe plus de 45 % de la hauteur.

## Ce qui change à l’usage

Dans **Indicateurs** et **Stratégies**, le bouton **ⓘ** explique ce que mesure chaque entrée, comment lire le tracé et, selon le cas, ce qui limite son interprétation. On peut le consulter avant d’ajouter une entrée ou dans la liste des éléments actifs. Le motif d’indisponibilité reste visible si la source, le marché ou la période empêche l’ajout.

Dans **Fonctions**, la recherche reconnaît le nom, le code et l’usage. « Coût d’exécution » retrouve le carnet DOM. « Financement » retrouve FUNDX. Le code exact FUND continue d’ouvrir la recherche d’entreprise.

## Constats et corrections

| Gravité | Cas observé | Correction et repère de lecture |
| --- | --- | --- |
| Bloquante | SuperTrend et HalfTrend écrasaient le prix. | Seule la ligne de prix règle l’échelle. « Haussier » ou « baissier » décrit la bougie pointée. |
| Bloquante | Les diagnostics du carnet DOM pouvaient réduire la zone des prix à 0 px. | Les prix apparaissent en premier. Les diagnostics restent accessibles par défilement. Un écart de 0,02 reste lisible même si les niveaux sont regroupés. |
| Forte | Les titres du RSI et du MACD s’empilaient au-dessus du cours jusqu’à la prochaine cotation. Le remplacement de panneaux pouvait aussi étirer les bougies. | Les commandes se positionnent après la création des panneaux. Le canevas suit les dimensions finales. Sur un panneau étroit, le bouton ⋯ donne accès aux réglages. |
| Forte | Un code d’état déformait l’échelle de TTM Squeeze ou de Hash Ribbons. | La courbe garde sa propre unité. Le fond distingue les phases et la légende décrit l’état à la bougie pointée. |
| Forte | Un relevé unique de capitalisation affichait une variation nulle. La période de référence de M2 était ambiguë. | L’onglet Macro indique la date, la période réellement couverte et l’absence de comparaison si nécessaire. La courbe miniature et le pourcentage partagent les mêmes bornes. |
| Forte | Les fractions, pourcentages, points et montants étaient difficiles à distinguer. | Le financement affiche par exemple 0,000125 et son équivalent 0,0125 %. L’écart-type des taux annualisés est en points, le taux en %, le financement notionnel en USD. |
| Modérée | Les douze moyennes de GMMA se ressemblaient. Certaines courbes manquaient de contraste. | Les moyennes courtes sont en trait plein et les longues en pointillés. Les teintes de Bloomberg, Matrix, Cute et Aurora ont été ajustées. |
| Modérée | Les badges de CHAIN masquaient des libellés et plusieurs commandes de DIST et SECT débordaient. | Les noms, les unités et les commandes peuvent revenir à la ligne. Les détails du résumé BRIEF restent lisibles. |

Les séries calculées restent disponibles pour les alertes et les stratégies. Le changement d’échelle porte sur le rendu. Les valeurs de marché, les paramètres personnels et les règles de signal restent inchangés.

## Vérifications

- Le registre contient 191 indicateurs et 32 stratégies. Avec le profil OCN, les tests vérifient 224 explications distinctes ainsi que la présence d’un usage pour chacune des 43 fonctions.
- Les six couleurs de série des 15 thèmes intégrés atteignent au moins 4,5 pour 1 sur le fond du graphique et celui des légendes. Ce contrôle mesure le contraste avec les fonds, sans garantir que chaque paire de courbes se distingue.
- Le contrôle TypeScript et les 10 171 tests du projet ont réussi. Les parcours Chromium ont couvert 80 scénarios sur ordinateur et 47 en émulation téléphone. Les contrôles de lisibilité ont rejoint la suite locale dans `scripts/ci.sh`.
- Le chargement initial représente 359 407 octets compressés sur un plafond de 360 000. Les modules Coin Metrics, NVT et ratios de positionnement se chargent à la demande.
- La version compilée a aussi été ouverte depuis le service local. La consultation du RSI, l’ajout de SuperTrend et la recherche du carnet ont été rejoués dans un profil vierge, avec des réponses réseau simulées.

## Limites

Les captures reposent sur des données simulées. La couverture du catalogue est exhaustive pour la présence des explications. L’inspection visuelle et la vérification du sens des valeurs portent sur une sélection de cas. Les essais mobiles ont utilisé Chromium, sans vérification sur un appareil iOS réel.

À 320 px, afficher simultanément les douze valeurs de GMMA peut réserver jusqu’à 58 % de la hauteur du panneau aux légendes et aux marges. Certaines analyses à deux grandeurs, comme la demi-vie du spread en bougies et le coefficient de couverture β, conservent un axe partagé. Ce sont les deux cas prioritaires pour une prochaine revue sur des configurations réelles.

## Deuxième passe du 18 décembre · Options et liquidations

La première passe corrigeait surtout les échelles, les légendes et la recherche dans le catalogue. Elle laissait le résumé des options loin de la courbe et des représentations contradictoires des liquidations.

- **Fonctions → OMON → Volatilité**. L’échéance choisie détermine le prix à terme et l’amplitude affichée. Avec un prix à terme de 100 000 $ et deux primes totalisant 4 000 $, les repères sont 96 000 $ et 104 000 $. Le prix peut sortir de cette zone. Le volet « Voir les deux options comparées » donne les deux prix d’exercice et les deux volatilités retenues pour comparer puts et calls à sensibilité proche de 25Δ. L’écart est calculé avant arrondi.
- **OMON → Positions, Échéances et Expositions**. La carte nomme la case la plus chargée dans la mesure affichée. La vue par échéance précise quel axe lire pour la volatilité et pour son écart. Les expositions indiquent le mouvement du sous-jacent pris comme hypothèse et les limites de la convention de signe.
- **Fonctions → LIQ → Live ou Historique**. Le total est ventilé entre longs et shorts. Le maximum individuel concerne un relevé. Le bouton « Pic » sélectionne la tranche dont la somme des deux montants est la plus élevée. L’axe horizontal bascule entre périodes et prix publiés. La couverture varie selon les plateformes. Bybit et OKX publient un prix de faillite qui peut différer du prix d’exécution.
- **Carte sur le graphique**. Une bulle regroupe les relevés d’une bougie dans une tranche de prix. Les barres à droite cumulent les montants de la période visible par tranche de prix. Les niveaux estimés restent distincts. Une carte chargée de plusieurs couches reste dense à 320 px.
- **Indicateurs et Dérivés**. Les rachats forcés des shorts sont en haut et les ventes forcées des longs en bas. Les légendes indiquent les montants en valeur absolue. Chaque panneau permet d’afficher le solde et, pour l’intensité, le total. Dérivés détaille les tranches de cinq minutes. La couverture partielle de Coinalyze ne permet pas de déduire un prix individuel.

Les montants de ces exemples sont simulés. La nouvelle taille par défaut d’OMON respecte les dimensions déjà enregistrées. Les tableaux larges conservent leur défilement horizontal sur téléphone. Les calculs de marché et les règles de signal ont été conservés.

Après cette passe, TypeScript et les 10 187 tests du projet passent. Sur les 119 parcours Chromium retenus (72 sur ordinateur et 47 sur téléphone émulé), cinq ont échoué au premier passage en parallèle. Ils ont réussi lors des relances avec un seul processus de test. Les 20 parcours consacrés aux options et aux liquidations ont ensuite réussi ensemble. Le chargement initial représente 356 520 octets compressés pour un plafond de 360 000. La version compilée servie localement a été contrôlée avec des réponses simulées. Le comparatif hors ligne options-liquidations-2026-12-18.html dans le dossier axiom-revue contient 11 comparaisons et les 267 fiches.

## Troisième passe du 18 décembre · Liquidations sur les bougies

Le raccourci Ctrl + K puis LIQMARK active ou désactive la carte principale. Le réglage de densité se trouve à côté du cours, dans Détails sur téléphone et dans les réglages de LIQ.

- **Pics**, sélection initiale, retient au plus une tranche de prix par bougie parmi les plus gros montants visibles. Les repères sous 5 % du maximum visible et ceux qui se chevaucheraient sont écartés. La taille et les deux arcs indiquent le montant et sa répartition. Le trait rattache chaque étiquette à son repère.
- **Détail** affiche toutes les cases. Le profil de droite et les totaux reposent sur tous les relevés de la période dans les deux modes. Le maximum cumulé est mis en évidence dans le profil. Le réglage est sauvegardé.
- La première lecture locale porte sur la dernière heure. Le complément sur sept jours arrive ensuite dans la limite des 20 000 derniers relevés. Le graphique signale le chargement et l’échec éventuel de l’archive. Une fenêtre sans relevés récents peut attendre le second appel. Les trois dernières paires disposent d’un cache mémoire de 60 secondes. Les dates, le pas de prix et la révision du flux déterminent quand réagréger la grille.
- En revenant sur une paire, les doublons du cache local sont éliminés et les anciennes requêtes abandonnées. Un changement d’unité de temps garde les relevés disponibles. Les estimations issues d’une autre source restent distinctes des événements directs.

Contrôle sur une relecture de 8 495 relevés de l’archive BTCUSDT. À cadrage identique, les deux vues sur ordinateur donnent 22,81 M$ au total. La tranche de 44 800 à 44 850 $ cumule 2,62 M$ sur la période dont 2,49 M$ sur une seule bougie. La première réponse représente 123 520 octets au lieu de 844 089. Le deuxième appel apporte les 7 259 autres relevés.

Mesures sur les versions compilées, dans Chromium, cinq ouvertures par version avec un profil vierge. Entre la première demande de liquidations et la première image qui en donne les montants, la médiane passe de 424 à 177 ms avec un transfert simulé à 20 Mbit/s et 12 ms de latence par réponse. Sans délai de transfert ajouté, elle passe de 148 à 146 ms. Ces mesures portent sur la première lecture des montants. Le chargement complet demeure tributaire de la source et des bougies disponibles.

Les tests couvrent l’affichage avant la fin de l’archive, son échec partiel, les changements de réglage pendant le chargement, le passage de 1 à 5 minutes et la conservation de la densité. Après les relances sur code stable, les scénarios Chromium et les tests ciblés ont réussi. La version locale a aussi été contrôlée en activant LIQMARK dans la palette, puis en passant de Pics à Détail et inversement. Le comparatif hors ligne liquidations-graphe-2026-12-18.html dans axiom-revue propose six captures, sur ordinateur et téléphone émulé.

## Clôtures hors liquidation

Dans **Liquidations USD** ou **Liquidations / OI**, ouvrir **Clôtures**. Sur un panneau étroit, utiliser le menu **⋯**. Le même bouton apparaît dans le bandeau de la carte des liquidations et dans **LIQ → Live**. Les barres de liquidations forcées et leurs totaux restent inchangés.

- **▲ Shorts clôturés** indique la valeur en dollars et le nombre de positions courtes entièrement rachetées. **▼ Longs clôturés** indique les mêmes chiffres pour les positions longues entièrement vendues.
- Le graphique couvre les 60 dernières minutes au moment du relevé, indépendamment de la durée des bougies. Il sélectionne d’abord la minute où la somme des deux montants est la plus élevée. Survoler, toucher ou utiliser les flèches pour parcourir les minutes. **↻** demande un nouveau relevé.
- Les montants portent sur l’exécution qui solde la position. Une vente de cinq unités faisant passer un long de trois unités à un short de deux enregistre trois unités vendues. Les réductions partielles, liquidations signalées du compte, désendettements automatiques et cas ambigus sont exclus.

La lecture s’appuie sur les [exécutions publiques par compte d’Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint). AXIOM retient jusqu’à trois comptes parmi les plus actifs en dollars dans les dernières transactions du contrat. Cet échantillon peut changer à chaque relevé. Il ne représente ni le marché entier ni le portefeuille de l’utilisateur. Ne pas additionner ces chiffres aux liquidations du marché. Le nombre de comptes lus figure dans la fiche. Une limite de données atteinte ou la perte d’un compte est signalée.

Aucune lecture de clôtures ne démarre avant l’ouverture de la fiche. Deux vues simultanées partagent la même requête pour un actif et une réouverture peut réutiliser le relevé pendant une minute. Un changement de marché ferme la fiche.

Vérification de la version locale dans Chromium le 18 décembre 2026 à 17 h 04. Sur BTC, avec un graphique de contrôle et les requêtes de clôtures envoyées à Hyperliquid, aucune requête de clôture avant le clic, cinq pour la première lecture, aucune de plus à la réouverture. Délais observés pour cet essai unique, respectivement 2,4 s et 37 ms. La fiche indiquait que trois comptes avaient été lus et qu’une partie de l’historique manquait. La capture du relevé et deux exemples simulés du graphique sont disponibles dans le répertoire voisin axiom-revue.
