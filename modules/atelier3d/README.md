# Atelier 3D

Module privé qui intègre une interface de pilotage et de suivi Anycubic au portail. Le moteur Python conserve ses fonctions de compte, MQTT, fichiers, caméra, historique et maintenance.

## Modes

- `ATELIER3D_MODE=demo` lance des données fictives sans commande matérielle.
- `ATELIER3D_MODE=actif` lance le moteur avec ses données dans `<DATA_DIR>/atelier3d/`.
- `MODULES_DESACTIVES=atelier3d` ou une valeur `ATELIER3D_MODE` vide désactive le module.

Pour initialiser une appdata locale vierge, lancez `python3 modules/atelier3d/outils/preparer_appdata.py <dossier-atelier3d>`. L’outil demande et confirme le mot de passe web, crée `private/` et `state/` avec des permissions privées et ne remplace aucun fichier existant. Il n’accède à aucun service.

Cette préparation ne configure pas le compte Anycubic. Les identifiants et fichiers fournisseur nécessaires au mode actif doivent être fournis légitimement par l’administrateur dans les emplacements privés déjà prévus; aucune clé ni aucun certificat n’est généré ou récupéré.

Le nom web est `admin` par défaut et peut être remplacé par `ATELIER3D_UTILISATEUR`. L’authentification de l’atelier reste distincte de celle du portail et conserve la prise en charge du second facteur.

Les licences et notices de redistribution sont dans [LICENSE](LICENSE) et [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Le code de l’atelier est adapté du projet Anycubic Cloud Page Next; voir ces notices pour l’attribution et les composants tiers.
