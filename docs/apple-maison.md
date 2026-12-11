# Caméras dans Apple Maison (HomeKit)

Iportail peut présenter une caméra RTSP, déjà lue par le portail, comme un accessoire de l’app Maison d’Apple, avec l’image et le son. Le pont fonctionne dans le conteneur Iportail, sans conteneur supplémentaire : un second processus `go2rtc-portail`, distinct du relais vidéo, est réservé à HomeKit.

La fonction est **désactivée par défaut**. Elle n’existe qu’en rôle privé (`unique`, `prive` ou `tout`) et seulement avec l’image complète, qui contient go2rtc et ffmpeg.

## Ce qu’il faut

- Une caméra déclarée par `CAMERA_<NOM>_RTSP` (coffre ou environnement), en H.264. Le son AAC est converti en Opus, le seul format audio accepté côté HomeKit.
- Une **adresse libre sur le réseau de la maison**, réservée au pont. HomeKit exige une annonce Bonjour (mDNS) et un port joignable directement par l’iPhone : le réseau Docker habituel (bridge) ne le permet pas. Le conteneur reçoit donc une seconde interface, sur un réseau Docker `macvlan`.
- Un iPhone ou un iPad sur le même réseau local.

## Réseau macvlan

Le réseau s’active comme les autres options, sans modifier `compose.yaml` : le fichier `compose.homekit.yaml`, joint à chaque version (`deploiement/options/compose.homekit.yaml` dans le dépôt), le déclare. Téléchargez-le à côté de `compose.yaml` (voir [Options](../README.md#options)), puis renseignez dans `.env` :

| Variable | Rôle | Exemple fictif |
| --- | --- | --- |
| `IPORTAIL_HOMEKIT_ADRESSE` | Adresse libre réservée au pont, hors de la plage DHCP de la box. L’option s’active quand elle est renseignée. | `192.168.X.60` |
| `IPORTAIL_HOMEKIT_SOUS_RESEAU` | Réseau de la maison qui contient cette adresse. | `192.168.X.0/24` |
| `IPORTAIL_HOMEKIT_INTERFACE` | Interface de l’hôte qui porte ce réseau (`eth0` si vide). | `eth0` |

`X` est à remplacer par le troisième nombre de votre réseau. Relancez ensuite `docker compose up -d`. Le fichier n’utilise pas `gw_priority`, que Synology Container Manager ne connaît pas.

- Le réseau `default` reste listé : la route par défaut du conteneur doit rester sur le réseau Docker habituel. Avec macvlan, l’hôte et le conteneur ne se joignent pas par l’adresse macvlan. Si la route par défaut passait par `homekit`, le portail ne joindrait plus le NAS lui-même. Au démarrage du pont, Iportail vérifie `/proc/net/route` et signale ce cas dans le journal et dans l’app.
- **Trouver l’interface.** C’est celle qui porte l’adresse de l’hôte sur le réseau de la maison. Sur l’hôte, en SSH, `ip route show default` affiche son nom après `dev`. `ip -br link` liste toutes les interfaces. Sur Synology, ce n’est souvent pas `eth0` : avec Open vSwitch (activé notamment par Virtual Machine Manager) ou une agrégation de liens, l’interface est plutôt `ovs_eth0`, `bond0` ou `ovs_bond0`. Renseignez alors `IPORTAIL_HOMEKIT_INTERFACE`.
- **L’hôte ne joint pas l’adresse macvlan, c’est normal.** Depuis l’hôte lui-même (le NAS), un `ping` ou une connexion vers `IPORTAIL_HOMEKIT_ADRESSE` échoue : macvlan sépare volontairement l’hôte de cette adresse. Vérifiez depuis un autre appareil du réseau, par exemple l’iPhone ou le Mac, qui la joignent normalement.
- Sous Docker Desktop (Mac, Windows), macvlan ne donne pas accès au réseau de la maison : la fonction n’y est pas utilisable.

Variables facultatives dans `.env` : `IPORTAIL_HOMEKIT_PORT` (port HomeKit TCP, `51826` par défaut) et `IPORTAIL_HOMEKIT_PORT_SRTP` (port vidéo UDP, `51827` par défaut), transmises au portail sous les noms `HOMEKIT_PORT` et `HOMEKIT_PORT_SRTP`.

## Ajouter la caméra

1. Si une ancienne caméra de la même pièce (ancien pont Homebridge ou Home Assistant) figure encore dans l’app Maison, supprimez-la d’abord.
2. Dans Iportail, ouvrez **Maison > Caméras > Apple Maison**.
3. Activez **Afficher dans Apple Maison** pour la caméra.
4. Choisissez **Ajouter à Apple Maison…** puis confirmez votre mot de passe. Le code QR et le code à 8 chiffres restent affichés 10 minutes.
5. Sur l’iPhone, ouvrez Maison > Ajouter un accessoire, puis scannez le code, ou saisissez les 8 chiffres.

**Retirer de tous les appareils Apple…** efface les appairages et change l’identité de l’accessoire. La caméra devient inconnue de tous les iPhone, et il faut l’ajouter à nouveau.

## Sécurité

- Sur l’adresse macvlan, le pont n’expose que l’appairage HomeKit (`/pair-verify`, et `/pair-setup` pendant la fenêtre de 10 minutes). Il n’expose ni l’API go2rtc, ni le RTSP, ni le WebRTC. L’API du relais vidéo reste sur `127.0.0.1`.
- Le portail coupe toute connexion web reçue sur l’adresse HomeKit. Le proxy public ne connaît pas cette adresse.
- Le code d’ajout, l’identifiant et la clé de l’accessoire sont aléatoires et rangés dans le coffre (`HOMEKIT_<NOM>_KEY`). Ils passent à go2rtc par l’environnement de son processus, jamais par un fichier ou un argument, et ne sont jamais journalisés. Le code n’est montré qu’après le mot de passe.
- Les appairages des appareils Apple sont dans `DATA_DIR/modules/maison/homekit/` ou, avec le rangement v1, dans `DATA_DIR/v1/<génération>/reglages/modules/maison/homekit/`. Le dossier est en `0700` et les fichiers en `0600`. Au premier démarrage du pont sous v1, Iportail reprend l’état laissé à la racine après vérification de sa copie. Il conserve les fichiers d’origine et place l’éventuel état rangé antérieur dans `.homekit-avant-reprise`, à côté du dossier actif.
- Hors fenêtre d’ajout, `/pair-setup` n’existe pas. Cela compense l’absence de limite d’essais de go2rtc.
- Interrupteur, ajout et retrait exigent une vraie session, l’origine exacte et le jeton CSRF.

## Limites connues

- La caméra envoie du H.264 « High ». go2rtc annonce « Main » à l’iPhone et transmet le flux sans transcodage. Les iPhone récents le lisent, mais c’est à vérifier sur chaque modèle de caméra.
- Le nom présenté à Apple Maison vient de la clé : `CAMERA_ENTREE_RTSP` donne « Entree », sans accent. Vous pouvez renommer la caméra dans l’app Maison après l’ajout.
- Le pont ouvre sa propre connexion RTSP à la caméra, en plus de celle du relais vidéo du portail.
