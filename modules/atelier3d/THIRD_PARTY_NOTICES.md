# Origine et composants tiers

Le lecteur Python reprend des fichiers du module Atelier 3D de la révision iPortail `29ac07e`. La bibliothèque historique `serveur/anycubic_cloud_api/` dérive de [hass-anycubic_cloud_v3](https://github.com/ljschmitt/hass-anycubic_cloud_v3), distribué sous GPL-3.0. La licence est jointe dans `LICENSE` et `serveur/LICENSE`. Le lecteur et les adaptations Python sont sous GPL-3.0-or-later.

Le script de préparation du client est adapté du fichier `outils/prepare_vendor.py` du projet historique Anycubic Cloud Page Next, blob Git `bf14e39b00d5da1da2def80cd8c87fdc92636bdf`. Le script sert à la préparation manuelle et à l’installation depuis les Réglages. Il vérifie les empreintes SHA-256 du fichier source du profil et des trois fichiers MQTT de la révision amont `2051298aebb73bdc059e96dac638dc9424cfc8b1` avant d’écrire dans le volume privé d’exécution. Le matériel, les certificats client et les identifiants ne sont pas distribués avec iPortail.

La projection en lecture seule de l’historique et des compteurs reprend le protocole et les conventions de durée d’Anycubic Cloud Page Next (révision `23027c244c9825fc729e4d3a6317ef4b66ce5701`, GPL-3.0-or-later).

La lecture des emplacements ACE et du séchage suit les formats décrits dans la [documentation du protocole par Nino6689](https://github.com/Nino6689/anycubic-cloud-client/blob/7ad0e8a1016684a3875408b9dd928360288abe49/docs/PROTOCOL.md#b-cloud-http). La projection et les jeux de tests fictifs sont écrits pour iPortail.

L’URL et les empreintes du lot figurent dans la table `SOURCES` du script. Pour une future rotation, comparer le nouveau lot à un paquet officiel Anycubic, contrôler les chaînes et la correspondance certificat-clé, puis mettre à jour explicitement la table et ses empreintes. L’installation utilise une seule source approuvée.

Les dépendances installées sont épinglées dans `serveur/requirements.txt`. Les distributions Python livrent leurs avis de licence dans leurs métadonnées `.dist-info`. `THIRD_PARTY_NOTICES-historique.md` conserve la provenance et les avis relatifs à l’ancien Atelier.

Trois fonctions reprennent le principe de l’ancienne application privée de l’Atelier (même auteur, révision `23027c2`, GPL-3.0-or-later), avec un code réécrit pour Iportail : `serveur/capture_rapports.py` (capture de la forme des rapports, sans valeur ; idée venue de `printer_capture.py` de hass-anycubic_cloud_v3, GPL-3.0), `serveur/constats_diagnostic.py` (constats d’incohérence et écart d’horloge MQTT) et `serveur/manque_filament.py` (avis de manque de filament au prévol). Aucun libellé d’erreur, texte ou donnée d’Anycubic n’y figure.

Anycubic, Kobra et ACE sont des marques de leurs titulaires. Le lecteur utilise le protocole du constructeur et ne constitue pas un service officiel.

## SDK vidéo Agora

La visionneuse utilise **Agora Web SDK 4.24.10**, copyright AgoraInc. L’archive [npm de cette version](https://registry.npmjs.org/agora-rtc-sdk-ng/-/agora-rtc-sdk-ng-4.24.10.tgz) déclare la licence MIT, jointe dans `tiers/agora/LICENSE`. Les [avis de composants tiers d’Agora](https://prod.agora.io/jp/third-party-licenses) complètent cette mention.

`tiers/agora/agora-4.24.10.js.gz` contient `AgoraRTC_N-production.js` compressé avec `gzip -n -9`, sans modification du JavaScript. Le fichier correspond octet pour octet au [fichier public de l’éditeur](https://download.agora.io/sdk/release/AgoraRTC_N-4.24.10.js). Le serveur vérifie l’empreinte SHA-384 du JavaScript avant de le servir. Le navigateur vérifie la même empreinte par SRI.

## Références de filaments Anycubic

La table `serveur/sku-filaments.json` provient d’Anycubic Cloud Page Next
(`mcflykid/anycubic-cloud-page-next`, révision `23027c244c9825fc729e4d3a6317ef4b66ce5701`,
chemin `serveur/imprimante/filament-profile-skus.json`), sous licence GNU GPL v3.
Les conseils de séchage repris dans les fiches sont sourcés dans le catalogue.
