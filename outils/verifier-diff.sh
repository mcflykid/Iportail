#!/usr/bin/env bash
set -euo pipefail

# Le checkout récupère l’historique complet. Un SHA manquant ou invalide doit bloquer le contrôle.
[[ "${1:-}" =~ ^[a-f0-9]{40}$ && "${2:-}" =~ ^[a-f0-9]{40}$ ]] || exit 1
fin=$(git rev-parse --verify "$2^{commit}")
if [[ "$1" == 0000000000000000000000000000000000000000 ]]; then
  debut=$(git hash-object -w -t tree --stdin </dev/null)
else
  debut=$(git rev-parse --verify "$1^{commit}")
  if [[ "${GITHUB_EVENT_NAME:-}" == pull_request ]]; then
    debut=$(git merge-base "$debut" "$fin")
  fi
fi
git diff --check "$debut" "$fin" --
