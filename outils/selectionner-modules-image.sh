#!/bin/sh
# Le répertoire courant est la copie de modules dédiée à la sélection dans le Dockerfile.
set -eu

case "${1-}:${2-}:${3-}" in
  [01]:[01]:[01]) ;;
  *) printf '%s\n' 'Les options AVEC_APPLETV, AVEC_ATELIER3D et AVEC_PLAYSTATION valent 0 ou 1.' >&2; exit 1 ;;
esac

if [ "$1" = 0 ]; then rm -rf -- appletv; fi
if [ "$2" = 0 ]; then rm -rf -- atelier3d; fi
if [ "$3" = 0 ]; then rm -rf -- playstation; fi
