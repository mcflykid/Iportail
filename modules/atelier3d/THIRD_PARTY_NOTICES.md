# Origine et composants tiers

Le lecteur Python reprend des fichiers du module Atelier 3D de la révision iPortail `29ac07e`. La bibliothèque historique `serveur/anycubic_cloud_api/` dérive de [hass-anycubic_cloud_v3](https://github.com/ljschmitt/hass-anycubic_cloud_v3), distribué sous GPL-3.0. La licence est jointe dans `LICENSE` et `serveur/LICENSE`. Le lecteur et les adaptations Python sont sous GPL-3.0-or-later.

Le script de préparation du client est adapté du fichier `outils/prepare_vendor.py` du projet historique Anycubic Cloud Page Next, blob Git `bf14e39b00d5da1da2def80cd8c87fdc92636bdf`. Il récupère le matériel client de la révision amont `2051298aebb73bdc059e96dac638dc9424cfc8b1` dans le volume privé d’exécution. Le matériel, les certificats client et les identifiants ne sont pas distribués avec iPortail.

Les dépendances installées sont épinglées dans `serveur/requirements.txt`. Les distributions Python livrent leurs avis de licence dans leurs métadonnées `.dist-info`. `THIRD_PARTY_NOTICES-historique.md` conserve la provenance et les avis relatifs à l’ancien Atelier, dont les éléments d’interface et de caméra ne font pas partie de cette intégration.

Anycubic, Kobra et ACE sont des marques de leurs titulaires. Le lecteur utilise le protocole du constructeur et ne constitue pas un service officiel.
