# Musique

App qui parcourt la bibliothèque musicale Plex (artistes → albums → titres) et lit un titre dans le navigateur : lecture, pause, reprise, précédent et suivant, position réglable, piste active signalée dans la liste et sur la pochette. Issue de qualification : #704.

## Accès

- `portee: publique` : l’app figure au catalogue public. Connecté, l’administrateur voit toutes les bibliothèques musicales. Un visiteur sans compte ne voit qu’une **vitrine**, sauf si l’administrateur a autorisé l’écoute sans connexion.
- **Écoute sans connexion : désactivée par défaut.** Elle s’active dans l’app (barre d’outils, « Écoute publique ») : case « Autoriser l’écoute sans connexion » et choix des bibliothèques ouvertes. Le réglage s’écrit par `PUT /admin/api/prive/musique/reglages` (vraie session, origine exacte, jeton CSRF) dans `DATA_DIR/reglages/modules/musique/reglages.json` (fichier 0600, dossiers 0700). Un fichier absent ou illisible laisse l’écoute fermée.
- Une fois l’écoute autorisée, toute personne qui ouvre le portail peut écouter les bibliothèques choisies, et donc enregistrer ou rediffuser les morceaux. Le panneau le rappelle.
- **Rôle public séparé** : il ne charge aucun `module.mjs` (règle du dépôt). L’app y reste une vitrine, même si l’écoute est autorisée. L’écoute publique fonctionne en rôle `unique` (un seul serveur pour l’administration et les visiteurs).
- `MODULES_DESACTIVES=musique` retire l’app et toutes ses routes sans toucher aux autres apps.

## Routes

- Privées, sous `/admin/api/prive/musique/` : `bibliotheque`, `artistes/<id>`, `albums/<id>`, `images/<id>`, `titres/<id>/flux` en lecture (`GET`, `HEAD`) ; `reglages` en lecture et `PUT`. Toute autre méthode reçoit 405. Sans session : 401.
- Publiques, sous `/api/musique/` : `bibliotheque`, `artistes/<id>`, `albums/<id>`, `images/<id>`, `titres/<id>/flux`, en `GET` et `HEAD` seulement (405 sinon). Tant que l’écoute est fermée, ou qu’aucune bibliothèque n’est choisie : 404, sans aucun appel à Plex.

## Sécurité

- Le jeton Plex vient de la configuration du portail (coffre ou variables `PLEX_URL`, `PLEX_TOKEN`, `PLEX_TOKEN_FILE`). Il part seulement dans l’en-tête `X-Plex-Token` vers le serveur Plex configuré : jamais dans une URL, une réponse, un journal ou un cache.
- Destination : l’origine exacte de `PLEX_URL`, adresses résolues vérifiées et épinglées, aucune redirection, TLS vérifié (transport privé commun).
- Périmètre : seules les bibliothèques de type musique sont lues ; en public, seulement celles choisies par l’administrateur. Un identifiant n’est accepté que s’il a été listé, avec le type attendu (artiste, album, titre) ; le flux est relu dans les métadonnées Plex et doit appartenir à une bibliothèque permise. Retirer une bibliothèque du choix ferme aussitôt ses titres.
- Identifiants publics **opaques** : signés par le serveur (clé aléatoire tirée au démarrage), ils ne révèlent pas les numéros internes de Plex et ne servent que pour l’écoute publique.
- Flux privé : une seule plage simple (`Range`), 1 Gio au plus par réponse, coupure après 60 s sans transfert (le navigateur reprend par une plage), 1 h au plus par réponse, 6 flux simultanés.
- Flux public : plage **obligatoire** (416 sinon, aucun fichier complet d’un seul tenant), réduite à 2 Mio par réponse, 2 min au plus, 4 flux simultanés en tout et 2 par adresse (503 au-delà) ; 600 requêtes publiques par adresse et par tranche de 10 min (429 au-delà). Paramètres d’URL refusés.
- Type audio fixé par le portail d’après le conteneur déclaré (mp3, flac, m4a, aac, ogg, opus, wav) ; un autre format reçoit 415.
- Réponses `private, no-store` ; jaquettes `private, max-age=600` (cache du navigateur seulement, jamais d’un intermédiaire). Aucune donnée personnelle dans les réponses publiques.

## Tests

- `node --test modules/musique/tests/*.test.js` : refus sans session, rôle public, désactivation, écritures et réglage refusés sans session, origine ou CSRF, écoute fermée par défaut sans appel Plex, bibliothèque non choisie refusée, identifiants bruts ou forgés refusés, plages publiques bornées, flux simultanés et débit bornés, parcours privé complet, interruption, bibliothèque vide, destinations refusées, absence du jeton dans les réponses et le journal.
- `PLAYWRIGHT_MODULE=… node modules/musique/tests/lecteur-rendu.mjs` (`MOTEURS=chromium|webkit`, `CAPTURES=/dossier/hors/depot`) : téléphone, iPad portrait et paysage, bureau, clair et sombre ; clavier et toucher ; lecture, pause, reprise, interruption et reprise ; vitrine du visiteur, activation dans le panneau, écoute du visiteur, fermeture. La recette est **muette** : sons fictifs silencieux et lecteurs en sourdine.
- Le faux serveur Plex (`tests/plex-fictif.mjs`) génère des sons silencieux et des jaquettes fictives : aucun média ni nom réel.

## Reste à qualifier sur un vrai serveur Plex (sur accord)

Aucun essai n’a eu lieu avec un vrai serveur Plex. À vérifier : formats réels de la bibliothèque (FLAC et Opus sous Safari, transcodage éventuel), grandes bibliothèques (temps de chargement au-delà de quelques milliers d’artistes), lecture longue en arrière-plan et fenêtre réduite dans le Dock, comportement sur iPad réel et écran verrouillé (commandes système), écoute publique derrière le proxy réel (adresse du visiteur, plafonds adaptés au débit de la connexion).
