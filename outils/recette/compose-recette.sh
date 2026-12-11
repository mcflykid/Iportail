#!/usr/bin/env bash
# Exécuté par compose-recette.mjs sur l’instance de recette sous Linux.
set -Eeuo pipefail
shopt -s nullglob
umask 077

dossier=$1 actif=$2 projet=$3 profil=$4 points=$5 action=$6 cible=$7
service=portail

echec() { printf '%s\n' "$*" >&2; exit 1; }

cd -- "$dossier" 2>/dev/null || echec "Dossier de recette indisponible."
[[ -f "$actif" && ! -L "$actif" ]] || echec "Compose en service introuvable."
compose() { docker compose --project-name "$projet" --project-directory "$PWD" --profile "$profil" "$@"; }

if [[ "$action" == journal ]]; then
  compose -f "$actif" logs --since 1h --tail 200 --no-color --no-log-prefix "$service" 2>&1
  exit
fi

[[ ! -L "$points" ]] || echec "Dossier des points de restauration indisponible."
if [[ "$action" == verifier && ! -e "$points" ]]; then
  printf '%s\n' "0 point de restauration."
  exit
fi
if [[ "$action" != verifier ]]; then
  mkdir -p -- "$points" 2>/dev/null && [[ -O "$points" ]] && chmod 700 "$points" 2>/dev/null ||
    echec "Dossier des points de restauration indisponible."
fi
[[ -d "$points" && -O "$points" ]] || echec "Dossier des points de restauration indisponible."
exec 9<"$points"
flock -n 9 || echec "Une opération de recette est déjà en cours."

tag() { printf 'iportail-retour-%s:%s\n' "$projet" "$1"; }
sur() { [[ -f "$1" && ! -L "$1" ]]; }
point_valide() (
  [[ -d "$1" && ! -L "$1" ]] || exit 1
  cd -- "$1" || exit 1
  sur compose.yaml && sur image && sur empreintes &&
    [[ $(sha256sum compose.yaml image) == "$(<empreintes)" ]] &&
    [[ $(<image) =~ ^sha256:[a-f0-9]{64}$ ]] &&
    [[ $(docker image inspect --format '{{.Id}}' "$(tag "$2")") == "$(<image)" ]]
) 2>/dev/null

export LC_ALL=C
archives=("$points"/point-[0-9][0-9][0-9][0-9][0-9][0-9])
nombre=${#archives[@]}
(( nombre <= 5 )) || echec "Trop de points de restauration."
if [[ "$action" == verifier ]]; then
  for ((i = 0; i < nombre; i++)); do
    archive=${archives[i]}
    point_valide "$archive" "${archive##*/}" || echec "${archive##*/} : point inutilisable."
    printf '%s : vérifié\n' "${archive##*/}"
  done
  printf '%s point(s) de restauration.\n' "$nombre"
  exit
fi

ancien=
if (( nombre == 5 )); then
  ancien=${archives[0]}
  for archive in "${archives[@]:1}"; do
    point_valide "$archive" "${archive##*/}" || echec "${archive##*/} : rotation refusée."
  done
fi
if [[ "$action" == restaurer ]]; then
  point_valide "$points/$cible" "$cible" || echec "Point demandé inutilisable."
fi

dernier=0
if (( nombre )); then
  archive=${archives[nombre-1]}
  dernier=$((10#${archive##*-}))
fi
(( dernier < 999999 )) || echec "Numérotation des points épuisée."
printf -v identifiant 'point-%06d' "$((dernier + 1))"
point=$points/$identifiant
travail=$(mktemp -d .recette.XXXXXXXX) || echec "Préparation de la bascule impossible."

demarrer() {
  local contenu=$1 nom_point=${2:-} image_attendue=${3:-} id
  local options=(-f "$contenu")
  if [[ -n "$nom_point" ]]; then
    printf 'services:\n  portail:\n    image: %s\n' "$(tag "$nom_point")" > "$travail/image.yaml" || return 1
    options+=(-f "$travail/image.yaml")
  fi
  compose "${options[@]}" up -d --no-deps --no-build --pull never --wait --wait-timeout 60 "$service" || return 1
  id=$(compose -f "$contenu" ps -q "$service") && [[ -n "$id" ]] &&
    [[ $(docker container inspect --format '{{.State.Health.Status}}' "$id") == healthy ]] &&
    { [[ -z "$image_attendue" ]] || [[ $(docker container inspect --format '{{.Image}}' "$id") == "$image_attendue" ]]; }
}

nettoyer_point() {
  rm -- "$1/compose.yaml" "$1/image" "$1/empreintes" && rmdir -- "$1"
}

retour=0 tag_cree=0 archive_retiree=0
terminer() {
  local resultat=$?
  trap - EXIT
  if (( retour )); then
    if cp -p -- "$point/compose.yaml" "$travail/retour.yaml" && mv -f -- "$travail/retour.yaml" "$actif" &&
       demarrer "$actif" "$identifiant" "$(<"$point/image")"; then
      printf '%s\n' "Configuration précédente rétablie." >&3
    else
      printf 'Retour automatique impossible. Point disponible : %s.\n' "$identifiant" >&3
    fi
  fi
  if (( tag_cree )) && [[ ! -d "$point" ]]; then docker image rm "$(tag "$identifiant")" || :; fi
  if (( archive_retiree )); then
    docker image rm "$(tag "${ancien##*/}")" || :
    nettoyer_point "$travail/ancien" || :
  fi
  rm -f -- "$travail/candidat.yaml" "$travail/image.yaml" "$travail/retour.yaml"
  if [[ -d "$travail/point" ]]; then
    rm -f -- "$travail/point/compose.yaml" "$travail/point/image" "$travail/point/empreintes"
    rmdir -- "$travail/point"
  fi
  rmdir -- "$travail" || :
  exit "$resultat"
}
# Les sorties de Compose peuvent contenir des chemins ou des valeurs d’installation.
exec 3>&2 4>&1 >/dev/null 2>&1
trap terminer EXIT
trap 'exit 1' HUP INT TERM
arreter() { printf '%s\n' "$*" >&3; exit 1; }

if [[ "$action" == basculer ]]; then
  cp -p -- "$actif" "$travail/candidat.yaml" &&
    cat > "$travail/candidat.yaml" || arreter "Lecture du Compose candidat impossible."
else
  cp -p -- "$points/$cible/compose.yaml" "$travail/candidat.yaml" ||
    arreter "Lecture du Compose à restaurer impossible."
  image_cible=$(<"$points/$cible/image")
fi
compose -f "$travail/candidat.yaml" config --quiet "$service" || arreter "Compose candidat invalide."

conteneur=$(compose -f "$actif" ps -q "$service") && [[ -n "$conteneur" ]] &&
  image=$(docker container inspect --format '{{.Image}}' "$conteneur") && [[ "$image" =~ ^sha256:[a-f0-9]{64}$ ]] ||
  arreter "Image en service introuvable."
mkdir -- "$travail/point" &&
  cp -p -- "$actif" "$travail/point/compose.yaml" &&
  printf '%s\n' "$image" > "$travail/point/image" &&
  (cd -- "$travail/point" && sha256sum compose.yaml image > empreintes) &&
  docker image tag "$image" "$(tag "$identifiant")" || arreter "Création du point de restauration impossible."
tag_cree=1
point_valide "$travail/point" "$identifiant" || arreter "Point de restauration inutilisable."
if [[ "$action" == basculer ]]; then
  compose -f "$travail/candidat.yaml" pull --policy always "$service" || arreter "Téléchargement de l’image impossible."
fi

if [[ -n "$ancien" ]]; then
  mv -- "$ancien" "$travail/ancien" || arreter "Rotation des points impossible."
  archive_retiree=1
fi
if ! mv -- "$travail/point" "$point"; then
  if (( archive_retiree )) && mv -- "$travail/ancien" "$ancien"; then archive_retiree=0; fi
  arreter "Enregistrement du point de restauration impossible."
fi

retour=1
mv -f -- "$travail/candidat.yaml" "$actif" &&
  demarrer "$actif" "$cible" "${image_cible:-}" || arreter "Le portail n’a pas démarré."
retour=0
printf 'Portail disponible. Point de restauration : %s.\n' "$identifiant" >&4
