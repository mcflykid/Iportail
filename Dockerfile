# Node 24 charge node:sqlite sans option. Alpine 3.24 reste la distribution, car les verrous APK (outils/verrous) en dépendent.
# Empreinte de l’index officiel Node, commune à Linux amd64 et arm64.
ARG NODE_BASE_IMAGE=node:24-alpine3.24@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c
FROM ${NODE_BASE_IMAGE} AS selection-modules
ARG AVEC_APPLETV=1
ARG AVEC_ATELIER3D=1
ARG AVEC_PLAYSTATION=1
COPY modules /selection/modules
COPY outils/selectionner-modules-image.sh /selection/selectionner-modules-image.sh
COPY outils/generer-routes-reservees.mjs /selection/outils/generer-routes-reservees.mjs
COPY server/prive/index-routes-modules.js /selection/server/prive/index-routes-modules.js
WORKDIR /selection/modules
RUN node /selection/outils/generer-routes-reservees.mjs /selection/modules > /selection/routes-reservees.js \
    && sh /selection/selectionner-modules-image.sh "$AVEC_APPLETV" "$AVEC_ATELIER3D" "$AVEC_PLAYSTATION"

# La cible sans relais doit précéder les étapes Go, y compris pour le constructeur Docker classique.
FROM ${NODE_BASE_IMAGE} AS sans-go2rtc
# Étiquettes OCI : la publication (workflow Release) les complète avec la version et l'adresse du dépôt.
LABEL org.opencontainers.image.title="Iportail" \
      org.opencontainers.image.description="Portail web façon tablette : pages publiques, administration protégée, un seul conteneur et des applications modulaires." \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"
# Node signale SQLite comme expérimental sur stderr : cette ligne hors format casserait le journal JSON du conteneur (#647).
ENV PSNAWP_PYTHON=/opt/playstation/bin/python NODE_ENV=production ROLE=unique DATA_DIR=/donnees PORT_ADMIN=8081 \
    NODE_OPTIONS=--disable-warning=ExperimentalWarning
WORKDIR /app

# Vérifie le module présent dans l’image sélectionnée, sans installer de paquet.
RUN node -e "const db = new (require('node:sqlite').DatabaseSync)(':memory:'); db.close()" \
    && mkdir -p /donnees /docker-lecture && chown 1000:1000 /donnees /docker-lecture

COPY package.json ./
COPY --from=selection-modules /selection/modules/ ./modules
# Collection immuable des modules optionnels : le catalogue d’apps n’y ajoute rien, il enregistre seulement leur installation dans /donnees.
COPY distribution ./distribution
COPY outils/installer-apk-image.sh ./outils/
COPY outils/verrous ./outils/verrous
RUN for script in modules/*/installer-image.sh; do if [ -f "$script" ]; then sh "$script" || exit 1; fi; done
# Santé SMART (#753) : smartctl (smartmontools, GPL-2.0-or-later), lancé seulement avec l’option compose.smart.yaml.
RUN sh ./outils/installer-apk-image.sh smart
COPY licences/smartmontools/COPYING /usr/share/licenses/smartmontools/COPYING
# Inventaires comparables sur deux constructions d’une même architecture.
RUN mkdir -p /usr/share/iportail/inventaires \
    && apk info -v | LC_ALL=C sort > /usr/share/iportail/inventaires/alpine.txt \
    && for module in appletv atelier3d playstation; do \
      python="/opt/$module/bin/python"; \
      if [ -x "$python" ]; then \
        "$python" -m pip --disable-pip-version-check list --format=freeze > "/usr/share/iportail/inventaires/$module.txt" || exit 1; \
      fi; \
    done
COPY server ./server
COPY --from=selection-modules /selection/routes-reservees.js ./server/prive/routes-reservees.js
COPY web ./web
COPY assets ./assets
COPY data/disposition.defaut.json ./data/disposition.defaut.json
COPY outils/importer-flux-go2rtc.mjs ./outils/
COPY outils/atelier3d-certificats.mjs outils/diagnostic-installation.mjs outils/verifier-isolation-docker.mjs ./outils/
COPY outils/migrer-volume.mjs outils/sauvegarde-volume.mjs outils/coffre-portable.mjs outils/preparer-rangement.mjs outils/verifier-journal.mjs ./outils/

# Contrôle des fichiers de l'image, en root avant de passer à l'utilisateur sans privilège.
COPY outils/verifier-image.mjs outils/etat-prive.mjs /tmp/
# Les répertoires d'un contexte extrait sous umask 077 doivent rester traversables par le processus.
RUN node /tmp/verifier-image.mjs /app && rm /tmp/verifier-image.mjs /tmp/etat-prive.mjs \
    && find /app -type d -exec chmod a+rx {} +
# Lecture de Docker (server/superviseur.js) : la socket du moteur est montée dans /iportail-moteur, que seul le groupe 1001
# du proxy peut traverser ; la socket filtrée vit dans /run/iportail-docker (compte 1001, groupe 1002 partagé avec le portail).
RUN install -d -o 0 -g 1001 -m 0750 /iportail-moteur \
    && install -d -o 1001 -g 1002 -m 0750 /run/iportail-docker

USER 1000:1000
RUN node --input-type=module -e "await import('./server/disposition.js')"
EXPOSE 8081
# Sans user ni capacité (ancienne configuration), le superviseur démarre le portail directement sous ce compte.
HEALTHCHECK --interval=30s --timeout=5s --retries=3 --start-period=10s CMD ["node", "server/sante.js"]
CMD ["node", "server/superviseur.js"]

FROM ${NODE_BASE_IMAGE} AS sources-go2rtc
COPY outils/telecharger-sources-go2rtc.mjs /telecharger-sources-go2rtc.mjs
COPY outils/corriger-go2rtc-rtsp.mjs /corriger-go2rtc-rtsp.mjs
WORKDIR /sources
RUN node /telecharger-sources-go2rtc.mjs \
    && tar -xzf /go2rtc-1.9.15.tar.gz --strip-components=1 \
    && echo '31d7520f98478f37e222a2adbbddc73bdd1ea61605b58790e27b00fe183f10b5  pkg/rtsp/client.go' | sha256sum -c - \
    && node /corriger-go2rtc-rtsp.mjs pkg/rtsp/client.go pkg/tcp/dial.go

# Index officiel Go commun à Linux amd64 et arm64. Construction classique de Docker.
FROM golang:1.27-alpine@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 AS compilation-go2rtc
WORKDIR /sources
COPY --from=sources-go2rtc /sources/ ./
RUN cp go.sum /go.sum.orig \
    && GOTOOLCHAIN=local GOPROXY=https://proxy.golang.org GOVCS=*:off timeout 180 go mod vendor \
    && cmp /go.sum.orig go.sum \
    && CGO_ENABLED=0 go build -mod=vendor -buildvcs=false -trimpath -ldflags '-s -w' -o /go2rtc-portail . \
    && install -D -m 644 LICENSE /licences-go2rtc/LICENSE \
    && install -D -m 644 /usr/local/go/LICENSE /licences-go2rtc/Go/LICENSE \
    && install -D -m 644 /usr/local/go/PATENTS /licences-go2rtc/Go/PATENTS \
    && find vendor -type f \( -iname 'license*' -o -iname 'licence*' -o -iname 'copying*' -o -iname 'notice*' -o -iname 'patents*' \) \
        -exec sh -c 'for fichier do install -D -m 644 "$fichier" "/licences-go2rtc/$fichier" || exit 1; done' sh {} +

# La construction sans --target livre toujours le relais et ses licences.
FROM sans-go2rtc AS complet
# Les instantanés JPEG go2rtc doivent décoder les caméras H.264/H.265.
USER 0
RUN sh ./outils/installer-apk-image.sh camera
COPY licences/ffmpeg/COPYING.GPLv2 licences/ffmpeg/COPYING.LGPLv2.1 /usr/share/licenses/ffmpeg/
COPY --from=compilation-go2rtc /go2rtc-portail /usr/local/bin/go2rtc-portail
COPY --from=compilation-go2rtc /licences-go2rtc/ /usr/share/licenses/go2rtc/
USER 1000:1000
# Version affichée dans Réglages (#680), fournie par les workflows Développement et Release.
# En dernier : un numéro qui change à chaque construction n'invalide aucune couche précédente.
ARG IPORTAIL_CANAL= IPORTAIL_VERSION_DEVELOPPEMENT= IPORTAIL_REVISION=
ENV IPORTAIL_CANAL=$IPORTAIL_CANAL IPORTAIL_VERSION_DEVELOPPEMENT=$IPORTAIL_VERSION_DEVELOPPEMENT IPORTAIL_REVISION=$IPORTAIL_REVISION
