# Installer Iportail avec Docker Compose

Il faut Git et Docker avec le plugin Compose v2. Depuis un clone du dépôt, placez-vous dans son dossier. Le lanceur utilise un seul service portail par instance et publie l’administration sur la boucle locale. Il n’utilise aucun fichier `.env` d’une installation existante.

## Images publiées

Deux canaux d’images sont publiés sur le registre GitHub, sans compte nécessaire :

| Canal | Image | Mise à jour | Architectures |
|---|---|---|---|
| Stable | `ghcr.io/mcflykid/iportail:X.Y.Z`, `latest` | à chaque release `vX.Y.Z` | amd64, arm64 |
| Développement | `ghcr.io/mcflykid/iportail:dev`, `dev-<SHA court>`, `<version>-dev.<N>` | à chaque intégration sur `main` | amd64 |

Pour une installation courante, utilisez le Compose joint à la dernière release ([guide d’installation](installation.md)). Le canal développement sert aux essais avant une release : épinglez l’image par son empreinte (`@sha256:…`, affichée dans le résumé du workflow « Développement ») et préparez une sauvegarde avant chaque changement de version. Les commandes ci-dessous construisent au contraire l’image localement depuis un clone.

Réglages › Général › Informations du portail affiche la version de l’image réellement exécutée : `0.2.45 · Stable` pour une release, `0.2.46-dev.7 · Développement` pour une image publiée par le workflow « Développement » (le numéro `N` augmente à chaque construction, même si `package.json` ne change pas), `Développement · révision …` pour une construction locale du canal développement et « Version de construction inconnue » sans ces informations.

## Choisir une version

### Stable, recommandé

Choisissez un tag stable publié dans le dépôt. Récupérez les tags depuis le dépôt, puis remplacez `vX.Y.Z` par le tag choisi.

~~~sh
git fetch origin main --tags
sh outils/iportail-compose.sh stable vX.Y.Z
~~~

Le lanceur vérifie que le tag correspond à la version du paquet et désigne un commit issu de `origin/main`. Il construit l’image localement depuis une archive de ce commit. Si aucun tag stable n’est disponible, le canal développement permet une installation depuis un commit explicite.

Ouvrez `http://127.0.0.1:8081/admin/` pour créer le compte et configurer le second facteur.

### Développement, sur une référence explicite

Depuis le clone, sélectionnez le SHA complet de la révision à essayer. Dans cet exemple, `SHA_GIT` désigne la révision courante. Conservez sa valeur pour retrouver cette version.

~~~sh
SHA_GIT=$(git rev-parse HEAD)
sh outils/iportail-compose.sh developpement "$SHA_GIT"
~~~

Ouvrez `http://localhost:8082/admin/`. Le contenu de l’image vient de l’archive du commit sélectionné. Les changements locaux du clone ne font pas partie de cette archive. Les versions anciennes qui contiennent les motifs `[._-]` compatibles avec la règle historique reçoivent leur écriture équivalente dans le contexte temporaire pour le constructeur classique.

### Nommer un lot de développement

Une image de développement destinée à être essayée sur un hôte Docker porte le nom `iportail:<version-cible>-dev.<numéro-de-lot>`. Par exemple, `iportail:0.2.41-dev.1` désigne le premier lot testé avant la 0.2.41. Attribuez un nouveau numéro à chaque contenu différent et conservez le SHA complet dans le relevé de test. L’étiquette `iportail:developpement` permet de retrouver le dernier lot installé dans le moteur local.

Construisez l’image de test sur le moteur qui l’utilisera. L’action `build` ci-dessous crée une image locale sans démarrer le service et sans lancer GitHub Actions. Pour tester un lot dans un Compose existant, renseignez le nom précis de l’image dans `image:` ou dans la variable déjà utilisée par ce Compose. Démarrez avec `docker compose up -d --pull never` pour employer l’image chargée dans ce moteur. Pour une installation stable depuis la dernière release, utilisez le [guide d’installation](installation.md).

## Construire, vérifier et retirer une instance

Ajoutez le nom d’une action à la commande du canal choisi.

| Action | Effet |
|---|---|
| `config` | Affiche la configuration Compose résolue pour le canal. |
| `build` | Construit l’image si elle manque et affiche sa version, sa révision et son identifiant local. |
| `up`, par défaut | Utilise l’image vérifiée, démarre le portail et attend son état sain. |
| `diagnostic` | Vérifie l’identité de l’image en cours, la réponse HTTP interne, le rôle et l’accès au volume. |
| `down` | Retire le conteneur et le réseau du projet et conserve le volume et l’image locale. |

Par exemple, une fois le canal développement démarré, utilisez la même valeur de `SHA_GIT`.

~~~sh
curl -fsS http://localhost:8082/health
sh outils/iportail-compose.sh developpement "$SHA_GIT" diagnostic
~~~

L’adresse de santé doit répondre HTTP 200 avec `{"ok":true}`. Le diagnostic doit confirmer que l’instance répond et que le volume est accessible. Pour inspecter une image construite, utilisez la référence affichée avec `docker image inspect`. Les labels `io.iportail.canal`, `org.opencontainers.image.version` et `org.opencontainers.image.revision` identifient le canal, la version et le commit. L’identifiant `sha256:…` identifie l’image locale utilisée par le conteneur.

## Faire tourner les deux canaux côte à côte

Lancez les deux commandes depuis le même clone ou depuis deux clones. Compose isole chaque déploiement par son nom de projet. Les volumes restent attachés au canal lors d’un changement de révision.

| Canal | Projet Compose | Adresse locale | Volume nommé |
|---|---|---:|---|
| Stable | `iportail-stable` | `127.0.0.1:8081` | `iportail-stable_donnees-portail` |
| Développement | `iportail-developpement` | `localhost:8082` | `iportail-developpement_donnees-portail` |

Utilisez les deux noms d’hôte indiqués pour séparer les cookies de session dans un même navigateur. Les deux ports sont publiés sur `127.0.0.1`. Si un port est pris, utilisez par exemple `PORTAIL_PORT_ADMIN=18082 sh outils/iportail-compose.sh developpement "$SHA_GIT"`, puis ouvrez `http://localhost:18082/admin/`. Réutilisez la même valeur pour les actions suivantes sur ce canal. Les deux instances se configurent séparément avec leurs comptes et leurs données. Pour changer de canal sur une installation existante, préparez une reprise distincte.

## Mettre à jour et revenir à une version précédente

1. Relevez le canal, la référence Git, le nom de l’image et l’ID immuable affichés par `diagnostic`. Conservez l’ancienne image localement ou exportez-la avec `docker image save` vers un stockage protégé. Enregistrez aussi la sortie de l’action `config` dans un fichier Compose privé avec le même canal, la même référence et le même port. Ce fichier sera `CONFIG_ORIGINE`.
2. Arrêtez le canal avec `down` et préparez une copie à froid de son volume nommé. Utilisez [la procédure de sauvegarde chiffrée](sauvegarde-volume.md#préparer-la-copie) avec l’ID relevé. Sur un moteur dont le chemin du volume est accessible, `docker volume inspect` fournit son emplacement. Sur Docker Desktop, exécutez l’outil de sauvegarde depuis l’image d’origine dans un conteneur temporaire sans réseau. Montez le volume source en lecture seule sur `/donnees` et fournissez des dossiers séparés pour l’archive et la clé. Donnez au compte UID 1000 les droits nécessaires sur ces seuls dossiers.
3. Démarrez la nouvelle référence avec le même canal et le même port. Compose réutilise le volume nommé. Vérifiez la santé, le diagnostic et les données attendues.
4. Si vous devez revenir en arrière, arrêtez le canal et restaurez l’archive d’avant mise à jour dans une destination distincte. La [procédure de restauration](sauvegarde-volume.md#restaurer-et-reprendre-avec-limage-dorigine) détaille les clés et contrôles. Conservez le volume mis à l’écart jusqu’à validation de la reprise.

Depuis la racine du clone, renseignez `CONFIG_ORIGINE` avec le chemin absolu du fichier Compose enregistré, `PROJET` avec le projet d’origine, `IMAGE_REFERENCE` et `IMAGE_ID` avec le nom et l’ID relevés, et `PORTAIL_VOLUME_RESTAURE` avec le chemin absolu de la destination restaurée sur l’hôte Docker. Ce dossier doit déjà exister. Si l’image a été exportée, rechargez-la avant de vérifier son identité.

~~~sh
export PORTAIL_VOLUME_RESTAURE
compose_retour() {
  docker compose --env-file /dev/null -p "$PROJET" \
    -f "$CONFIG_ORIGINE" -f "$PWD/deploiement/maintenance/restauration.yaml" "$@"
}
compose_retour config
~~~

Vérifiez dans le résultat que le montage `/donnees` désigne la destination restaurée avec le coffre et le journal. Gardez cette superposition dans les commandes de gestion du portail tant que cette destination est utilisée. Démarrez seulement si la configuration choisit bien l’image d’origine.

~~~sh
test "$(compose_retour config --images)" = "$IMAGE_REFERENCE" &&
  test "$(docker image inspect --format '{{.Id}}' "$IMAGE_REFERENCE")" = "$IMAGE_ID" &&
  compose_retour up -d --no-build --pull never --wait portail
~~~

Contrôlez ensuite `/health` à l’adresse d’origine du canal et le diagnostic avec `compose_retour exec -T portail node outils/diagnostic-installation.mjs unique`.

Pour retirer une instance sans effacer ses données, utilisez `down` sans option de suppression de volumes. Pour une suppression définitive, sauvegardez et vérifiez d’abord le volume du canal, puis identifiez son nom exact avec `docker volume inspect` avant de le retirer volontairement.

## Fichiers Compose

L’utilisateur n’a besoin que de `compose.yaml`, à la racine : c’est le bloc du README : un seul conteneur, lecture de Docker comprise. La release le publie avec l’image épinglée par empreinte, à côté des fichiers d’options et de `iportail.env.exemple`. Les autres fichiers servent aux options avancées, au développement ou à la maintenance, et vivent dans `deploiement/`.

| Fichier | À quoi il sert | Utilisation |
|---|---|---|
| `compose.yaml` | Installation : le conteneur Iportail, lecture de Docker comprise, image publiée de la version. | `docker compose up -d` |
| `deploiement/options/compose.docker-amont.yaml` | Lecture de Docker par un socket-proxy existant (`IPORTAIL_DOCKER_AMONT`), sans socket du moteur montée. | Variable du `.env` (release) |
| `deploiement/options/compose.domaine.yaml` | HTTPS sur un nom de domaine (`IPORTAIL_DOMAINE`). | Variable du `.env` (release) |
| `deploiement/options/compose.fichiers.yaml` | Dossier partagé de l’app Fichiers (`IPORTAIL_DOSSIER_FICHIERS`). | Variable du `.env` (release) |
| `deploiement/options/compose.homekit.yaml` | Adresse propre sur le réseau de la maison (macvlan) pour Apple Maison (`IPORTAIL_HOMEKIT_ADRESSE`). | Variable du `.env` (release) |
| `deploiement/options/compose.reseau-media.yaml` | Rejoint un réseau Docker existant (`IPORTAIL_RESEAU_MEDIA`). | Variable du `.env` (release) |
| `deploiement/options/compose.smart.yaml` | Santé SMART des disques partagés en lecture seule (`IPORTAIL_SMART`), capacité `SYS_RAWIO`. | Variable du `.env` (release) |
| `deploiement/options/compose.supervision-hote.yaml` | Mesures d’un hôte Linux, en lecture seule (`IPORTAIL_MESURES_HOTE`). | Variable du `.env` (release) |
| `deploiement/developpement/construction.yaml` | Construit l’image depuis le clone. | `-f compose.yaml -f deploiement/developpement/construction.yaml up -d --build` |
| `deploiement/developpement/image.yaml` | Démarre une autre image (`IPORTAIL_IMAGE`), par exemple `dev-<SHA court>`. | `-f compose.yaml -f deploiement/developpement/image.yaml` |
| `deploiement/developpement/canaux.yaml` | Réservé au lanceur `outils/iportail-compose.sh`. Lance le canal sous le compte 1000, sans socket Docker : une référence ancienne n’a pas le superviseur. | Aucune utilisation directe. |
| `deploiement/https/compose.yaml` | Profil autonome : HTTPS local avec Caddy. Il s’utilise seul. | `-f deploiement/https/compose.yaml` |
| `deploiement/maintenance/restauration.yaml` | Retour sur un volume restauré (`PORTAIL_VOLUME_RESTAURE`). | Voir la procédure de retour de ce guide. |
| `deploiement/maintenance/rangement-v1.yaml` | Essai du nouveau rangement des données. | Voir [la migration du volume](migration-volume.md). |

Les options restent des fichiers séparés : chacune ajoute un service, un réseau ou des montages que Compose ne sait pas activer par une simple variable. Dans le dossier d’une release, elles sont à plat à côté de `compose.yaml` et `.env` les sélectionne. Depuis un clone, ajoutez-les avec `-f deploiement/options/<fichier>`.

## Distribution et vérifications à la demande

Pour préparer la qualification sur des hôtes natifs amd64 et arm64, renseignez le tag stable et le SHA complet du candidat dans les variables `TAG_STABLE` et `SHA_GIT`, puis générez le plan.

~~~sh
sh outils/iportail-compose.sh plan "$TAG_STABLE" "$SHA_GIT"
~~~

La sortie JSON Lines décrit huit cas, un par ligne. Elle indique les références Git résolues, les tags d’images locales prévus par le lanceur et les couples langue et fuseau à appliquer sur l’hôte et dans le navigateur. La commande utilise uniquement les références Git locales et marque chaque résultat `inconnu`. À chaque démarrage observé, relevez l’identifiant d’image affiché par `diagnostic` et consignez le résultat de la recette.

Les deux parcours construisent localement depuis les sources du dépôt. Le canal développement est prévu pour les installations qui suivent une révision précise, avec un retour préparé avant chaque changement de version. Les commandes de ce guide utilisent des réglages neufs.

Les vérifications se lancent à la demande avec les outils du dépôt. Aucune construction planifiée ou publication automatique n’est nécessaire à ce parcours.
