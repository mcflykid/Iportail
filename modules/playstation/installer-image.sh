#!/bin/sh
# Module amovible PlayStation : dépendance Python isolée du reste du portail.
set -eu
architecture=$(apk --print-arch)
sh /app/outils/installer-apk-image.sh playstation
python3 -m venv /opt/playstation
/opt/playstation/bin/python -m pip --isolated install --disable-pip-version-check --no-cache-dir \
  --index-url https://pypi.org/simple --only-binary=:all: --require-hashes --no-compile \
  -r "/app/modules/playstation/requirements-$architecture.lock"
/opt/playstation/bin/python -m pip check
/opt/playstation/bin/python -c 'from importlib.metadata import version; import psnawp_api; assert version("psnawp") == "3.1.0"'
