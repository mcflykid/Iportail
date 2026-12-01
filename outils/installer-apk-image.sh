#!/bin/sh
# Installe uniquement les APK officiels verrouillés qui servent au module demandé.
set -eu
module=$1
case "$module" in playstation|appletv|atelier3d) ;; *) exit 1 ;; esac
architecture=$(apk --print-arch)
case "$architecture" in x86_64|aarch64) ;; *) echo 'Architecture Alpine non prise en charge.' >&2; exit 1 ;; esac
verrou="$(dirname "$0")/verrous/alpine-$architecture.lock"
repertoire=$(mktemp -d)
trap 'rm -rf "$repertoire"' EXIT
while read -r empreinte canal fichier usages; do
  case ",$usages," in
    *",$module,"*)
      chemin="$repertoire/$fichier"
      wget -q -T 60 -O "$chemin" "https://dl-cdn.alpinelinux.org/alpine/v3.24/$canal/$architecture/$fichier"
      printf '%s  %s\n' "$empreinte" "$chemin" | sha256sum -c - >/dev/null
      ;;
  esac
done < "$verrou"
apk add --no-network --no-cache --repositories-file /dev/null "$repertoire"/*.apk
