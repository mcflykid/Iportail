#!/bin/sh
set -eu

usage() {
  printf '%s\n' 'Usage : sh outils/iportail-compose.sh stable vX.Y.Z [config|build|up|diagnostic|down]' \
    '        sh outils/iportail-compose.sh developpement <référence Git> [config|build|up|diagnostic|down]' \
    '        sh outils/iportail-compose.sh plan vX.Y.Z <SHA Git complet>'
}

refuser() {
  printf '%s\n' "$*" >&2
  exit 1
}

if [ "${1:-}" = '--help' ] || [ "${1:-}" = '-h' ]; then usage; exit 0; fi
if [ "$#" -lt 2 ] || [ "$#" -gt 3 ]; then usage >&2; exit 1; fi
resoudre_canal() {
  IPORTAIL_CANAL=$1
  reference=$2
  case "$IPORTAIL_CANAL" in
    stable)
      printf '%s\n' "$reference" | grep -Eq '^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' ||
        refuser 'Choisissez un tag stable vX.Y.Z publié (liste : git tag --list "v*").'
      ref_git=refs/tags/$reference
      port_defaut=8081
      IPORTAIL_HOTE_ADMIN=127.0.0.1
      ;;
    developpement)
      case "$reference" in ''|-*) refuser 'Indiquez une référence Git explicite, de préférence un SHA.';; esac
      ref_git=$reference
      port_defaut=8082
      IPORTAIL_HOTE_ADMIN=localhost
      ;;
    *) usage >&2; exit 1;;
  esac

  IPORTAIL_REVISION=$(git rev-parse --verify --end-of-options "$ref_git^{commit}" 2>/dev/null) ||
    refuser 'Référence Git introuvable. Récupérez les tags et branches avec : git fetch --tags origin'
  paquet=$(git show "$IPORTAIL_REVISION:package.json") || refuser 'La référence ne contient pas package.json.'
  IPORTAIL_VERSION=$(printf '%s\n' "$paquet" | sed -nE 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"([0-9A-Za-z.+-]+)"[[:space:]]*,?[[:space:]]*$/\1/p')
  printf '%s\n' "$IPORTAIL_VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+([+-][A-Za-z0-9.+-]+)?$' ||
    refuser 'Version applicative non reconnue dans package.json.'
  if [ "$IPORTAIL_CANAL" = stable ]; then
    [ "$reference" = "v$IPORTAIL_VERSION" ] || refuser 'Le tag et la version de package.json diffèrent.'
    git merge-base --is-ancestor "$IPORTAIL_REVISION" refs/remotes/origin/main 2>/dev/null ||
      refuser 'Ce tag stable doit être issu de origin/main. Actualisez la référence distante.'
    IPORTAIL_IMAGE=iportail:stable-$reference-$IPORTAIL_REVISION
  else
    IPORTAIL_IMAGE=iportail:developpement-$IPORTAIL_REVISION
  fi
}

ligne_plan() {
  printf '{"canal":"%s","reference":"%s","sha":"%s","image":"%s","architecture":"%s","locale":"%s","fuseau":"%s","resultat":"inconnu"}\n' \
    "$IPORTAIL_CANAL" "$reference" "$IPORTAIL_REVISION" "$IPORTAIL_IMAGE" "$1" "$2" "$3"
}

plan_canal() (
  resoudre_canal "$@"
  if [ "$IPORTAIL_CANAL" = developpement ] && [ "$reference" != "$IPORTAIL_REVISION" ]; then
    refuser 'Le plan exige le SHA complet du canal développement.'
  fi
  for architecture in amd64 arm64; do
    ligne_plan "$architecture" fr-FR Europe/Paris
    ligne_plan "$architecture" en-US America/New_York
  done
)

cd -P "$(dirname "$0")/.."
if [ "$1" = plan ]; then
  [ "$#" -eq 3 ] || { usage >&2; exit 1; }
  plan_stable=$(plan_canal stable "$2")
  plan_developpement=$(plan_canal developpement "$3")
  printf '%s\n' "$plan_stable" "$plan_developpement"
  exit 0
fi

action=${3:-up}
case "$action" in config|build|up|diagnostic|down) ;; *) usage >&2; exit 1;; esac
resoudre_canal "$1" "$2"

PORTAIL_PORT_ADMIN=${PORTAIL_PORT_ADMIN:-$port_defaut}
case "$PORTAIL_PORT_ADMIN" in 0*|*[!0-9]*) refuser 'PORTAIL_PORT_ADMIN doit être un port entre 1 et 65535.';; esac
if [ "${#PORTAIL_PORT_ADMIN}" -gt 5 ] || [ "$PORTAIL_PORT_ADMIN" -gt 65535 ]; then
  refuser 'PORTAIL_PORT_ADMIN doit être un port entre 1 et 65535.'
fi

projet=iportail-$IPORTAIL_CANAL
IPORTAIL_CONTEXTE=$PWD
export IPORTAIL_CANAL IPORTAIL_REVISION IPORTAIL_VERSION IPORTAIL_IMAGE IPORTAIL_CONTEXTE IPORTAIL_HOTE_ADMIN PORTAIL_PORT_ADMIN

compose() {
  docker compose --env-file /dev/null -f compose.yaml -f deploiement/developpement/canaux.yaml -p "$projet" "$@"
}

verifier_image() {
  metadata=$(docker image inspect --format '{{index .Config.Labels "io.iportail.canal"}} {{index .Config.Labels "org.opencontainers.image.revision"}} {{index .Config.Labels "org.opencontainers.image.version"}}' "$IPORTAIL_IMAGE") ||
    refuser 'Image locale introuvable. Construisez-la avec l’action build.'
  [ "$metadata" = "$IPORTAIL_CANAL $IPORTAIL_REVISION $IPORTAIL_VERSION" ] ||
    refuser 'Les labels de l’image locale ne correspondent pas au canal, au SHA et à la version demandés.'
  image_id=$(docker image inspect --format '{{.Id}}' "$IPORTAIL_IMAGE")
}

construire() (
  umask 077
  travail=$(mktemp -d)
  trap 'rm -rf -- "$travail"' EXIT
  trap 'exit 1' HUP INT TERM
  IPORTAIL_CONTEXTE=$travail/contexte
  mkdir "$IPORTAIL_CONTEXTE"
  git archive --format=tar --output="$travail/source.tar" "$IPORTAIL_REVISION"
  tar -xpf "$travail/source.tar" -C "$IPORTAIL_CONTEXTE"
  # Les versions antérieures contiennent des classes refusées par le moteur classique.
  ignore=$IPORTAIL_CONTEXTE/.dockerignore
  if grep -Fq '[._-]' "$ignore"; then
    awk '
      /^\*\*\/[a-z-]+\[\._-\]\*\.json\*$/ {
        for (i=1; i<=3; i++) {
          ligne=$0
          sub(/\[\._-\]/, substr("._-", i, 1), ligne)
          print ligne
        }
        next
      }
      {print}
    ' "$ignore" > "$travail/dockerignore"
    cat "$travail/dockerignore" > "$ignore"
  fi
  compose build portail
)

verifier_conteneur() {
  conteneur=$(compose ps -q portail)
  [ -n "$conteneur" ] || refuser 'Le portail de ce canal ne tourne pas.'
  active=$(docker inspect --type container --format '{{.Image}}' "$conteneur")
  [ "$active" = "$image_id" ] || refuser 'Le portail ne tourne pas avec l’image de cette référence.'
}

afficher_image() {
  printf '%s\n' "Canal $IPORTAIL_CANAL · version $IPORTAIL_VERSION · révision $IPORTAIL_REVISION" \
    "Image $IPORTAIL_IMAGE · $image_id"
}

case "$action" in
  config) compose config;;
  build|up)
    if ! docker image inspect "$IPORTAIL_IMAGE" >/dev/null 2>&1; then construire; fi
    verifier_image
    afficher_image
    if [ "$action" = up ]; then
      compose up -d --no-build --pull never --wait portail
      verifier_conteneur
      printf '%s\n' "Administration http://$IPORTAIL_HOTE_ADMIN:$PORTAIL_PORT_ADMIN/admin/"
    fi
    ;;
  diagnostic)
    verifier_image
    verifier_conteneur
    afficher_image
    compose exec -T portail node outils/diagnostic-installation.mjs unique
    ;;
  down) compose down;;
esac
