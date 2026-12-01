#!/bin/sh
set -eu
cd "$(dirname "$0")"
architecture=$(apk --print-arch)
sh /app/outils/installer-apk-image.sh atelier3d
python3 -m venv /opt/atelier3d
/opt/atelier3d/bin/python -m pip --isolated install --disable-pip-version-check --no-cache-dir \
  --index-url https://pypi.org/simple --only-binary=:all: --require-hashes --no-compile \
  -r "/app/modules/atelier3d/requirements-$architecture.lock"
/opt/atelier3d/bin/python -m pip check
