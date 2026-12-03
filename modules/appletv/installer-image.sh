#!/bin/sh
# Les métadonnées AirPlay/MRP se lisent avec le même pilote que l'intégration Apple TV.
set -eu
architecture=$(apk --print-arch)
sh /app/outils/installer-apk-image.sh appletv
python3 -m venv /opt/appletv
/opt/appletv/bin/python -m pip --isolated install --disable-pip-version-check --no-cache-dir \
  --index-url https://pypi.org/simple --only-binary=:all: --require-hashes --no-compile \
  -r "/app/modules/appletv/requirements-$architecture.lock"
/opt/appletv/bin/python -m pip check
