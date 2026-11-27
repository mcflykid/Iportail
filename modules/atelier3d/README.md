# Atelier 3D

Module privé qui intègre une interface de pilotage et de suivi Anycubic au portail. Le moteur Python conserve ses fonctions de compte, MQTT, fichiers, caméra, historique et maintenance.

## Authentification en mode intégré

Dans Iportail, la session privée du portail protège toutes les routes de l’application. L’atelier n’ajoute ni compte web, ni mot de passe, ni cookie de session dans le navigateur. Le serveur Python ne reçoit que les requêtes du processus Node par un socket Unix temporaire. Node signe chaque requête avec une preuve HMAC courte, liée à la méthode et au chemin, valable 30 secondes et consommable une seule fois. Le secret de cette passerelle est créé au démarrage, transmis uniquement au processus Python et n’est jamais renvoyé au navigateur.

Les anciens chemins `/login` et `/logout` ne servent plus de formulaires en mode intégré. Le mode autonome du serveur conserve son authentification et ses options de sécurité, lorsqu’il est lancé hors d’Iportail.

## Associer le compte Anycubic

En mode intégré, l’administrateur associe le compte dans **Réglages > Compte**. Le formulaire est envoyé à la route privée du portail avec la session déjà ouverte et son jeton CSRF. Le navigateur ne contacte pas le centre utilisateur et ne reçoit ni identifiants ni jetons. Le serveur valide d’abord la connexion Anycubic, puis écrit les identifiants dans `private/anycubic-account` avec des permissions `0600`; une tentative refusée laisse le compte et la session précédents intacts. Les erreurs affichées restent générales et ne contiennent pas la réponse brute du fournisseur.

Une MFA, un CAPTCHA ou une étape interactive que le flux fournisseur ne prend pas en charge peut empêcher l’association; aucun de ces contrôles n’est contourné. Le mode autonome conserve sa méthode de configuration documentée dans le guide [Connexion au Cloud](docs/guides/CLOUD-CONNECTION.md).

## Modes

- `ATELIER3D_MODE=demo` lance des données fictives sans commande matérielle.
- `ATELIER3D_MODE=actif` lance le moteur avec ses données dans `<DATA_DIR>/atelier3d/`.
- `MODULES_DESACTIVES=atelier3d` ou une valeur `ATELIER3D_MODE` vide désactive le module.

Pour initialiser une appdata locale vierge en mode autonome, lancez `python3 modules/atelier3d/outils/preparer_appdata.py <dossier-atelier3d>`. L’outil demande et confirme le mot de passe web du serveur autonome, crée `private/` et `state/` avec des permissions privées et ne remplace aucun fichier existant. Le mode intégré n’en a pas besoin.

Cette préparation ne configure pas le compte Anycubic. En mode autonome, les identifiants et fichiers fournisseur nécessaires au mode actif doivent être fournis légitimement par l’administrateur dans les emplacements privés déjà prévus; aucune clé ni aucun certificat n’est généré ou récupéré.

Les licences et notices de redistribution sont dans [LICENSE](LICENSE) et [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Le code de l’atelier est adapté du projet Anycubic Cloud Page Next; voir ces notices pour l’attribution et les composants tiers.
