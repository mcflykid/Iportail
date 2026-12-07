# Direction artistique des icônes d’apps

## Logos officiels · décision du 1er décembre 2026

Utiliser le logo d’origine pour identifier une marque ou un service quand ses conditions couvrent l’usage. Partir d’un fichier publié par la marque ou le projet, conserver les formes et prévoir la marge du gabarit. Reporter la provenance, les conditions d’usage et les adaptations dans les crédits à côté des icônes. Les fonctions propres à Iportail et les cas où les conditions excluent l’intégration utilisent un dessin Iportail.

Ces règles ont été fixées pour un dépôt privé à usage personnel. Le dépôt et l’image sont publics depuis le 7 décembre 2026 : les icônes de `assets/icons-v2/apps/` ont été réexaminées une par une (#725). Le détail et les sources sont dans `CREDITS-SERVICES.md` et `CREDITS-NATIVES.md`.

Sur 53 icônes liées à une marque ou à un projet : 14 conservées, 27 conservées avec mention, 3 à redessiner (Emby, Grafana, Nextcloud) et 9 douteuses (AdGuard Home, Home Assistant, Komga, OctoPrint, Plex, Profilarr Parser, Prometheus, Prowlarr, Proxmox). Ce lot est un état des lieux : aucune icône n’est redessinée ni supprimée.

Pour toute nouvelle icône : la licence d’un dépôt ne suffit pas à elle seule, il faut aussi lire la page de marque ; un dessin Iportail ne doit reprendre ni la forme ni la composition d’un logo.

Restent à traiter : les textes de licence manquants dans `licences/` et les anciens fichiers placés directement dans `assets/icons-v2/`, non couverts par ce relevé, dont certains reprennent des logos (par exemple `appletv.svg`, `playstation.svg`, `hp.svg`).

Le lot natif reprend l’étude de la session iportail-7. Le Guide a une couverture fermée pour le distinguer de Kavita. Le Calendrier superpose la date calculée au nouveau fond. Générer les PNG des deux thèmes avec `node outils/icones/generer.mjs`. [Crédits des icônes natives](../assets/icons-v2/apps/CREDITS-NATIVES.md).

## Historique de la première famille

### Périmètre

- **Famille Iportail** (dessinée ici) : Réglages, Bibliothèque, Fichiers, Maison, TV, Kavita, Seerr, Plex (icône générique de lecture) et Home Assistant (icône générique de domotique). Ces neuf entrées n’avaient qu’un gabarit « + » identique ; elles ont maintenant chacune leur pictogramme.
- **Logos de services tiers** : Sonarr, Radarr, qBittorrent, Synology, Freebox, HP, NetGear, etc. gardent leurs fichiers, leurs usages et leurs droits. Ils ne sont pas redessinés. Plex et Home Assistant n’affichent pas le logo de la marque : le pictogramme est original.
- **Icônes de navigation** (pictogrammes `pictos/`, familles, dossiers) : inchangées.
- Les identifiants, alias et chemins (`web/public/icones-apps.js`, dispositions existantes) sont inchangés ; seuls les contenus des PNG changent.

## Règles communes

| Règle | Valeur |
| --- | --- |
| Cadre | carré plein et opaque de 1024 px ; l’arrondi (23 %, courbe continue) est appliqué par l’interface |
| Zone de sécurité | pictogramme dans 58 % du carré, centré (marge de 21 %) |
| Trait | 8 unités sur 100, soit environ 4,7 %, bouts et jointures arrondis |
| Surface | remplissage translucide à 26 % du même ton que le trait |
| Signature | une forme pleine d’accent par icône (centre de la roue, porte, lecture…) |
| Fond | dégradé vertical d’un seul ton par rôle, léger reflet en haut |
| Rôles | système : ardoise · gestion : bleu · maison : orange · contenu : violet · équipement : sarcelle · domotique : cyan |
| Variante claire | pictogramme blanc ; contraste ≥ 3,2:1 sur les deux extrémités du fond |
| Variante sombre | fond sombre teinté, trait clair du ton du rôle (≥ 7:1), accent saturé (≥ 5:1) |

Le style Teinté de l’interface passe l’image en niveaux de gris : la lisibilité repose donc sur l’écart de luminosité entre pictogramme et fond, vérifié par les rapports ci-dessus, et non sur la couleur.

## Origine et génération

Tous les dessins sont originaux (aucune icône Apple, aucune capture, aucun logo tiers). Les définitions, la palette et le constructeur SVG sont dans `outils/icones/famille.mjs`. Les PNG sont des produits dérivés :

```
node outils/icones/generer.mjs            # toute la famille : 4 PNG par icône (1024 et 180 px, clair et sombre)
node outils/icones/generer.mjs maison tv  # certaines icônes seulement
node outils/icones/generer.mjs --svg      # SVG seuls, sans Chromium
```

Le rendu utilise Chromium sans interface (variable `CHROMIUM`, sinon celui de Playwright). Les octets des PNG peuvent différer d’une version de Chromium à l’autre ; `test/icones-famille.test.js` vérifie donc les sources (contrastes, plein cadre, déterminisme du SVG) et l’unicité des PNG, pas leur empreinte.

### Périmètre initial du Calendrier et de HP

Calendrier (tuile datée dynamique) et HP DeskJet restent dessinés par `web/public/affichage.js` (`SYSTEME`, `APPS_SOURCES`) ou par leur logo. Une app native entre dans la famille en trois gestes : une entrée dans `ICONES` (`outils/icones/famille.mjs`), les PNG générés, puis son identifiant dans `ICONES_SYSTEME` (`web/public/icones-apps.js`), qui sert à `cheminIconeSysteme()` et `tuileSysteme()`. Le tracé SVG d’origine reste le repli si le PNG ne charge pas.

## Huit apps natives redessinées

Apple TV, Atelier 3D, PlayStation, Serveur, Xbox, Actualités, Météo et Horloge ont leur pictogramme dans la famille. Les silhouettes s’inspirent des repères d’usage de chaque appareil ou service, sans reprendre de logo ni de visuel de marque (références consultées en lecture seule, aucun fichier copié).

| Icône | Rôle (fond) | Dessin | Signature | Dossier |
| --- | --- | --- | --- | --- |
| Apple TV | contenu (violet) | boîtier plat + télécommande à pavé tactile | lecture + pavé plein | `apps` |
| Atelier 3D | fabrique (cuivre) | portique d’imprimante, buse et couches empilées | buse pleine | `apps` |
| PlayStation | console (bleu) | manette large, croix directionnelle | quatre symboles de face | `apps` |
| Serveur | système (ardoise) | deux unités de rack et socle | voyants de supervision | `apps` |
| Xbox | jeu (vert) | sphère barrée d’un X courbe | X plein | `apps` |
| Actualités | édition (rouge) | journal plié, manchette et colonnes | manchette pleine | `systeme` |
| Météo | ciel (bleu) | soleil derrière un nuage | soleil plein | `apps` |
| Horloge | temps (graphite) | cadran 10 h 10, quatre repères | axe plein orange | `apps` |

PlayStation (manette, bleu) et Xbox (sphère, vert) diffèrent par la silhouette et le ton ; Apple TV (boîtier + télécommande, violet) ne se confond pas avec TV (antenne, sarcelle). Six rôles ont été ajoutés à `PALETTE` : `console`, `jeu`, `edition`, `ciel`, `temps`, `fabrique`, avec les mêmes seuils de contraste. Les identifiants, libellés, dispositions et choix d’icônes enregistrés sont inchangés.

## Kavita, Seerr et TV (reconnaissance)

Les logos de Kavita et de Seerr ne permettaient pas d’identifier les apps ; ils sont remplacés par des pictogrammes originaux de la famille (les anciens SVG restent comme solution de secours) :

| Icône | Rôle | Dessin | Signature |
| --- | --- | --- | --- |
| Kavita | contenu (violet) | livre ouvert | signet plein |
| Seerr (alias Jellyseerr) | gestion (bleu) | écran sur pied | signe « + » (demande d’ajout) |
| TV | équipement (sarcelle) | téléviseur à antenne et pieds | voyant plein |

L’antenne distingue TV d’un moniteur (Seerr) et de l’Apple TV, qui reste un appareil séparé. Les alias sans fichier (`jellyseerr.svg`) sont résolus par leur chemin, quel que soit l’identifiant de l’app ; les choix personnalisés d’une autre icône ne sont jamais remplacés.
