#!/bin/sh
set -eu
cd "$(dirname "$0")"
apk add --no-cache python3 py3-pip libstdc++ libffi openssl
python3 -m venv /opt/atelier3d
/opt/atelier3d/bin/python -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: -r serveur/requirements.txt
