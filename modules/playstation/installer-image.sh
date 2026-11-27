#!/bin/sh
# Module amovible PlayStation : dépendance Python isolée du moteur de l’atelier.
set -eu
apk add --no-cache python3 py3-pip
python3 -m venv /opt/playstation
/opt/playstation/bin/python -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: -r /app/modules/playstation/requirements.txt
/opt/playstation/bin/python -c 'from importlib.metadata import version; import psnawp_api; assert version("psnawp") == "3.0.3"'
