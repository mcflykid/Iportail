# Musique

App qui parcourt la bibliothèque musicale Plex (artistes → albums → titres) et lit un titre dans le navigateur : lecture, pause, reprise, précédent et suivant, position réglable, piste active signalée dans la liste et sur la pochette. Issue de qualification : #704.

Depuis #887 : vue « Titres » (toute la bibliothèque à plat, recherche par titre, artiste ou album, tri par nom, artiste ou date d’ajout, « Tout lire » et « Aléatoire »), lecture aléatoire, répétition (non, tout, un titre) et widget « Musique » en trois tailles : derniers albums ajoutés au repos, commandes pendant une écoute.

## Accès

- `portee: publique` : l’app figure au catalogue public et sur la page d’accueil visiteur par défaut (`data/disposition.defaut.json`).
- **Écoute sans connexion : toujours permise** (décision du propriétaire, 8 décembre 2026). Il n’y a plus de réglage pour l’activer ou la désactiver : connecté ou non, on parcourt et on écoute toutes les bibliothèques musicales Plex. Toute personne qui ouvre le portail peut donc écouter, et enregistrer ou rediffuser, les morceaux.
- Un ancien fichier `DATA_DIR/reglages/modules/musique/reglages.json` (réglage retiré) n’est plus lu ; il peut rester sur le disque sans effet.
- **Rôle public séparé** : il ne charge aucun `module.mjs` (règle du dépôt). L’app y reste une vitrine. L’écoute publique fonctionne en rôle `unique` (un seul serveur pour l’administration et les visiteurs). Tant que Plex n’est pas configuré, le visiteur voit aussi la vitrine.
- Sur une page publique, le widget lit les albums et ouvre leurs fiches avec les identifiants publics, même en session. Une écoute privée en cours reste réservée à la page privée et bloque le lancement aléatoire depuis le widget public. Le verrouillage et la déconnexion arrêtent le lecteur privé et annulent ses tirages en attente.
- `MODULES_DESACTIVES=musique` retire l’app et toutes ses routes sans toucher aux autres apps.

## Routes

- Privées, sous `/admin/api/prive/musique/` : `bibliotheque`, `artistes/<id>`, `albums/<id>`, `titres`, `aleatoire`, `recents`, `images/<id>` et `images/<id>/petite`, `titres/<id>/flux` en lecture (`GET`, `HEAD`). Toute autre méthode reçoit 405. Sans session : 401. Aucune route d’écriture.
- Publiques, sous `/api/musique/` : les mêmes, en `GET` et `HEAD` seulement (405 sinon). Tant que Plex n’est pas configuré : 404, sans aucun appel réseau.

- `titres` : paramètres `tri` (`nom`, `artiste`, `ajout`), `debut` et `q` (100 caractères au plus) seulement, 100 titres par réponse ; `aleatoire` : 500 titres au plus ; `recents` : 12 albums au plus.
- La liste des titres est un index gardé en mémoire du serveur : 30 000 titres au plus, relu chez Plex au plus une fois par minute à la demande d’« Actualiser ».

## Sécurité

- Le jeton Plex vient de la configuration du portail (coffre ou variables `PLEX_URL`, `PLEX_TOKEN`, `PLEX_TOKEN_FILE`). Il part seulement dans l’en-tête `X-Plex-Token` vers le serveur Plex configuré : jamais dans une URL, une réponse, un journal ou un cache.
- Destination : l’origine exacte de `PLEX_URL`, adresses résolues vérifiées et épinglées, aucune redirection, TLS vérifié (transport privé commun).
- Périmètre : seules les bibliothèques de type musique sont lues, en privé comme en public. Un identifiant n’est accepté que s’il a été listé, avec le type attendu (artiste, album, titre) ; le flux est relu dans les métadonnées Plex et doit appartenir à une bibliothèque musicale.
- Identifiants publics **opaques** : signés par le serveur (clé aléatoire tirée au démarrage), ils ne révèlent pas les numéros internes de Plex et ne servent que pour l’écoute publique.
- Flux privé : une seule plage simple (`Range`), 1 Gio au plus par réponse, coupure après 60 s sans transfert (le navigateur reprend par une plage), 1 h au plus par réponse, 6 flux simultanés.
- Flux public : plage **obligatoire** (416 sinon, aucun fichier complet d’un seul tenant), réduite à 2 Mio par réponse, 2 min au plus, 4 flux simultanés en tout et 2 par adresse (503 au-delà) ; 600 requêtes publiques par adresse et par tranche de 10 min (429 au-delà). Paramètres d’URL refusés, hormis ceux de `titres`.
- Jaquettes : le navigateur ne les demande qu’une fois la liste arrêtée sur elles (150 ms), 4 à la fois (Safari ignore `loading="lazy"` dans une liste qui défile) ; le serveur en transmet 4 au plus à Plex, 32 en file, 503 avec `Retry-After` au-delà. Une liste qui ne répond pas devient une erreur avec « Réessayer » après 15 s. En visiteur, les jaquettes prennent au plus 400 des 600 requêtes publiques de la tranche de 10 min (une jaquette déjà reçue ne compte pas) : un long défilement ne bloque ni les listes ni le son ; au-delà, les jaquettes visibles attendent qu’une place se libère.
- Cache des listes (artistes, albums, titres) : en mémoire du serveur, 30 min, 64 listes et 16 Mio au plus, partagé par les vues privée et publique (même bibliothèque musicale). Jamais de flux, de jaquette ni de jeton : une réponse Plex qui contiendrait le jeton n’est pas gardée. « Actualiser » envoie `Cache-Control: no-cache` et relit Plex. Les identifiants restent vérifiés à chaque requête.
- Jaquettes en deux tailles demandées au transcodeur photo de Plex : `images/<id>/petite` (128 px, vignettes de la liste d’artistes) et `images/<id>` (480 px, pochettes et lecteur). Cache du navigateur seulement (`private, max-age=86400`).
- Type audio fixé par le portail d’après le conteneur déclaré (mp3, flac, m4a, aac, ogg, opus, wav) ; un autre format reçoit 415.
- Réponses `private, no-store` ; jaquettes `private, max-age=86400` (cache du navigateur seulement, jamais d’un intermédiaire). Aucune donnée personnelle dans les réponses publiques.

## Tests

- `node --test modules/musique/tests/*.test.js` : refus sans session, rôle public, désactivation, écritures refusées (405) avec ou sans session, écoute publique ouverte sans réglage, ancien réglage ignoré, Plex non configuré sans appel réseau, bibliothèque non musicale refusée, identifiants bruts ou forgés refusés, plages publiques bornées, flux simultanés et débit bornés, parcours privé complet, interruption, bibliothèque vide, destinations refusées, absence du jeton dans les réponses et le journal, jaquettes bornées chez Plex sans bloquer les listes.
- `PLAYWRIGHT_MODULE=… node modules/musique/tests/jaquettes-rendu.mjs` : 700 artistes fictifs, connecté puis visiteur, Chromium et WebKit ; peu de jaquettes à l’ouverture, la suite au défilement, 4 au plus chez Plex, « Aucun album » sans attente ; en visiteur, toute la liste parcourue lentement en 400 jaquettes au plus, sans refus.
- `PLAYWRIGHT_MODULE=… node modules/musique/tests/lecteur-rendu.mjs` (`MOTEURS=chromium|webkit`, `CAPTURES=/dossier/hors/depot`) : téléphone, iPad portrait et paysage, bureau, clair et sombre ; clavier et toucher ; lecture, pause, reprise, interruption et reprise ; icône Musique sur l’accueil visiteur, écoute du visiteur sans réglage, absence du panneau d’écoute publique, fermeture de la fenêtre. La recette est **muette** : sons fictifs silencieux et lecteurs en sourdine.
- Le faux serveur Plex (`tests/plex-fictif.mjs`) génère des sons silencieux et des jaquettes fictives : aucun média ni nom réel.

## Reste à qualifier sur un vrai serveur Plex (sur accord)

Aucun essai n’a eu lieu avec un vrai serveur Plex. À vérifier : formats réels de la bibliothèque (FLAC et Opus sous Safari, transcodage éventuel), grandes bibliothèques (temps de chargement au-delà de quelques milliers d’artistes), lecture longue en arrière-plan et fenêtre réduite dans le Dock, comportement sur iPad réel et écran verrouillé (commandes système), écoute publique derrière le proxy réel (adresse du visiteur, plafonds adaptés au débit de la connexion).
