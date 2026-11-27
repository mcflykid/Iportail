#!/bin/sh
# Le constructeur du portail exécute uniquement les installateurs des modules livrés.
set -eu
cd "$(dirname "$0")"
apk add --no-cache python3 py3-pip tzdata libstdc++ libffi openssl
python3 -m venv /opt/atelier3d
/opt/atelier3d/bin/python -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: -r serveur/requirements.txt
# Le navigateur charge le SDK depuis le portail. npm vérifie les empreintes du verrou amont.
temporaire=$(mktemp -d)
trap 'rm -rf "$temporaire"' EXIT
cp package.json package-lock.json "$temporaire/"
(cd "$temporaire" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
cp "$temporaire/node_modules/agora-rtc-sdk-ng/AgoraRTC_N-production.js" interface/js/agora-rtc.js
