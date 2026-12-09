# Origine et composants tiers

Le lecteur Python reprend et adapte des fichiers de l’ancienne application autonome du même auteur (Atelier 3D, GPL-3.0-or-later), désormais intégrés à Iportail sous AGPL-3.0-or-later. Cette application n’est pas publique : la provenance n’est donnée qu’à titre d’information.

## Client cloud Python

La bibliothèque `serveur/anycubic_cloud_api/` dérive de [hass-anycubic_cloud_v3](https://github.com/ljschmitt/hass-anycubic_cloud_v3), distribué sous GPL-3.0. Le texte de la licence est joint dans `serveur/LICENSE` et reste attaché à ce code dérivé. Les fichiers repris ou adaptés conservent leurs avis d’origine.

Le client n’est pas une API officielle Anycubic. Les adaptations comprennent la connexion en mode slicer, la compatibilité MQTT/TLS historique, le traitement de rapports de firmware récents et l’externalisation du matériel client. Le reste du lecteur et ces adaptations sont sous GPL-3.0-or-later à leur origine et sont distribués ici avec Iportail sous AGPL-3.0-or-later.

Les certificats, la constante de signature client et les identifiants ne sont **pas** distribués. Le script de préparation, `outils/preparer-materiel-client.py`, est adapté d’un script de l’ancienne application autonome. Il sert à la préparation manuelle et à l’installation depuis les Réglages. Il vérifie les empreintes SHA-256 du fichier source du profil et des trois fichiers MQTT de la révision amont `2051298aebb73bdc059e96dac638dc9424cfc8b1` de hass-anycubic_cloud_v3 avant d’écrire dans le volume privé d’exécution. L’URL et les empreintes du lot figurent dans la table `SOURCES` du script. Pour une rotation, comparer le nouveau lot à un paquet officiel Anycubic, contrôler les chaînes et la correspondance certificat-clé, puis mettre à jour explicitement la table et ses empreintes. L’installation utilise une seule source approuvée.

Les correctifs MQTT ciblés de la version amont **0.4.5** (`67c671a5aaa5415a84d075a3f16ebf14650337ce`) sont repris pour les rapports ACE partiels, les phases de préparation, la ventilation, les rapports informatifs et les échecs vidéo. Les adaptations de confidentialité et de routage d’Iportail sont conservées. L’interprétation de la pause et du nivellement suit les états documentés par ce client amont.

L’ordre de fermeture vidéo 1002 s’appuie sur le [changement RespawnDespair 53c406b](https://github.com/RespawnDespair/hass-anycubic_cloud_v3/commit/53c406b0244526c4244c42f75bce4d9ad933ca78), issu du client Anycubic sous GPL-3.0. Le rôle « host » sous lequel la visionneuse rejoint le canal vidéo Agora suit le lecteur de caméra de hass-anycubic_cloud_v3 (`camera_view.ts`, [commit étudié](https://github.com/ljschmitt/hass-anycubic_cloud_v3/blob/4f4057f996467b4be2c3bce6a38f5c5543cab86c/custom_components/anycubic_ha_integration/frontend_panel/src/components/printer_card/camera_view/camera_view.ts), GPL-3.0), avec reconnaissance du travail de ses contributeurs (#892). La qualification du champ de pourcentage ACE 2 Pro suit les critères employés dans `AnycubicSpoolInfo.consumables_percent` au [commit étudié](https://github.com/ljschmitt/hass-anycubic_cloud_v3/tree/bef29d737edf431fb78a3a0619a971a0eaff7fb8), avec reconnaissance du travail des contributeurs amont ; elle est réimplémentée dans un helper local. Aucun composant Home Assistant, bundle généré ou binaire tiers supplémentaire n’est embarqué.

La projection en lecture seule de l’historique et des compteurs reprend le protocole et les conventions de durée de l’ancienne application autonome du même auteur.

La lecture des emplacements ACE et du séchage suit les formats décrits dans la [documentation du protocole par Nino6689](https://github.com/Nino6689/anycubic-cloud-client/blob/7ad0e8a1016684a3875408b9dd928360288abe49/docs/PROTOCOL.md#b-cloud-http). La projection et les jeux de tests fictifs sont écrits pour Iportail.

Les dépendances Python installées sont épinglées dans `serveur/requirements.txt` et dans les fichiers `requirements-*.lock`. Les distributions livrent leurs avis de licence dans leurs métadonnées `.dist-info`.

Trois fonctions reprennent le principe de l’ancienne application autonome du même auteur (GPL-3.0-or-later), avec un code réécrit pour Iportail : `serveur/capture_rapports.py` (capture de la forme des rapports, sans valeur ; idée venue de `printer_capture.py` de hass-anycubic_cloud_v3, GPL-3.0), `serveur/constats_diagnostic.py` (constats d’incohérence et écart d’horloge MQTT) et `serveur/manque_filament.py` (avis de manque de filament au prévol). Aucun libellé d’erreur, texte ou donnée d’Anycubic n’y figure.

Anycubic, Kobra, ACE et Agora sont des marques de leurs titulaires. Le lecteur utilise le protocole du constructeur ; Iportail n’est ni affilié à ces sociétés ni présenté comme un service officiel. Aucune ressource d’Anycubic Slicer Next (code, catalogue de profils, traductions, textes ou visuels) n’est redistribuée.

## SDK vidéo Agora

La visionneuse utilise **Agora Web SDK 4.24.10**, copyright AgoraInc. L’archive [npm de cette version](https://registry.npmjs.org/agora-rtc-sdk-ng/-/agora-rtc-sdk-ng-4.24.10.tgz) déclare la licence MIT, jointe dans `tiers/agora/LICENSE`. Les [avis de composants tiers d’Agora](https://prod.agora.io/jp/third-party-licenses) complètent cette mention.

`tiers/agora/agora-4.24.10.js.gz` contient `AgoraRTC_N-production.js` compressé avec `gzip -n -9`, sans modification du JavaScript. Le fichier correspond octet pour octet au [fichier public de l’éditeur](https://download.agora.io/sdk/release/AgoraRTC_N-4.24.10.js). Le serveur vérifie l’empreinte SHA-384 du JavaScript avant de le servir. Le navigateur vérifie la même empreinte par SRI.

## Références de filaments Anycubic

La table `serveur/sku-filaments.json` provient de l’ancienne application autonome du même auteur, sous licence GNU GPL v3.
Les conseils de séchage repris dans les fiches sont sourcés dans le catalogue.
