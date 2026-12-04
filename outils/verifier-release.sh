#!/usr/bin/env bash
set -euo pipefail

# Version stable uniquement. En manuel, sélectionner un tag vX.Y.Z, jamais une branche.
[[ "${GITHUB_EVENT_NAME:-}" == push || "${GITHUB_EVENT_NAME:-}" == workflow_dispatch ]] || exit 1
[[ "${GITHUB_REF:-}" =~ ^refs/tags/v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || exit 1
[[ "${GITHUB_SHA:-}" =~ ^[a-f0-9]{40}$ ]] || exit 1
commit=$(git rev-parse --verify "${GITHUB_REF}^{commit}")
[[ "$commit" == "$(git rev-parse --verify HEAD)" && "$commit" == "$(git rev-parse --verify "${GITHUB_SHA}^{commit}")" ]] || exit 1
git merge-base --is-ancestor "$commit" refs/remotes/origin/main

version=$(git show "$commit:package.json" | node -e '
  const paquet = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  if (typeof paquet?.version !== "string") process.exit(1);
  process.stdout.write(paquet.version);
')
if [[ "$GITHUB_REF" != "refs/tags/v$version" ]]; then
  printf '%s\n' 'Le tag et la version de package.json diffèrent.' >&2
  exit 1
fi
