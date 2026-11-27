#!/bin/sh
# Les métadonnées AirPlay/MRP se lisent avec le même pilote que l'intégration Apple TV.
set -eu
apk add --no-cache python3 py3-pip libffi
python3 -m venv /opt/appletv
/opt/appletv/bin/python -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: -r /app/modules/appletv/requirements.txt
