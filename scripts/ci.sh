#!/usr/bin/env bash
# CI locale AXIOM — typecheck + tests monorepo + build du front.
# Aucune dépendance GitHub / remote : exécutable hors ligne.
#
# Usage (racine du repo) :
#   pnpm check
#   ./scripts/ci.sh
#   pnpm check:e2e   # parcours navigateur hermétiques uniquement (Chromium installé)
#   ./scripts/ci.sh --mobile   # parcours téléphone Chromium + WebKit
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ "${1:-}" == "--mobile" && "$#" == 1 ]]; then
  export AXIOM_E2E_PORT="${AXIOM_E2E_PORT:-5281}"
  exec pnpm --filter @axiom/web exec playwright test --config=playwright.mobile.config.ts
elif [[ "${1:-}" == "--e2e" && "$#" == 1 ]]; then
  # Port isolé du lot maintenance ; un appel explicite peut le remplacer si nécessaire.
  export AXIOM_E2E_PORT="${AXIOM_E2E_PORT:-5239}"
  exec pnpm --filter @axiom/web exec playwright test \
    axis-repli.e2e futures-hl.e2e \
    gate-g6-screener.hermetique gate-lot3-corr gate-v25-cap-dominance dominance-stablecoins.e2e fuites-series-synthetiques.e2e \
    gate-g3-playbooks corrections-revue macro-globale dom-microstructure onchain-complements dessins-hors-bougies \
    revue-evenements qualite-fraicheur revue-outils-avances \
    revue-chain-rotation revue-macro-vintage revue-economie-chaines macro-dette-long-terme multivue \
    niveaux-chart omon-lectures-options options-fraicheur options-carte revue-cycle term-portage-tbill des-oi-perps-dex des-flux-takers des-multi-places chain-mineurs-cotes \
    sources-automatiques server-credentials fund-fraicheur cot-lisibilite cot-graphique \
    quatre-lots-sauvegardes quatre-lots-backtest quatre-lots-funding-indicateurs \
    quatre-lots-decisions quatre-lots-alertes quatre-lots-indicateurs quatre-lots-data \
    lisibilite-graphe lisibilite-fonctions navigation-fonctions liq-lecture lecture-carte-liq lecture-liquidations densite-liq chargement-carte-liq clotures-liquidations \
    analyse-liquidite analyse-macro analyse-chain-geo analyse-brief analyse-risque-carry analyse-expy
elif [[ "$#" != 0 ]]; then
  echo "Usage : $0 [--e2e|--mobile]" >&2
  exit 2
fi

echo "==> [ci] typecheck"
pnpm -r typecheck

echo "==> [ci] test"
pnpm -r test

echo "==> [ci] build @axiom/web"
pnpm --filter @axiom/web build

echo "==> [ci] OK"
