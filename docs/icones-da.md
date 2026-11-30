# Direction artistique des icônes d’apps

## Périmètre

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

## Reste à faire hors de ce périmètre

Actualités, Calendrier, Météo, Horloge, Serveur, Réseau, PlayStation, Xbox, Apple TV et HP DeskJet restent dessinés en SVG par `web/public/affichage.js` (`SYSTEME`, `APPS_SOURCES`) sur les fonds de `web/public/style.css`. Les décliner dans cette famille demande de brancher des PNG dans `cheminIconeSysteme()` et `tuileSysteme()` : fichiers partagés par la refonte « Harmoniser la direction artistique des apps iPortail ». À faire une fois cette branche intégrée ; les entrées se déclarent dans `ICONES` de `outils/icones/famille.mjs`.

## Kavita, Seerr et TV (reconnaissance)

Les logos de Kavita et de Seerr ne permettaient pas d’identifier les apps ; ils sont remplacés par des pictogrammes originaux de la famille (les anciens SVG restent comme solution de secours) :

| Icône | Rôle | Dessin | Signature |
| --- | --- | --- | --- |
| Kavita | contenu (violet) | livre ouvert | signet plein |
| Seerr (alias Jellyseerr) | gestion (bleu) | écran sur pied | signe « + » (demande d’ajout) |
| TV | équipement (sarcelle) | téléviseur à antenne et pieds | voyant plein |

L’antenne distingue TV d’un moniteur (Seerr) et de l’Apple TV, qui reste un appareil séparé. Les alias sans fichier (`jellyseerr.svg`) sont résolus par leur chemin, quel que soit l’identifiant de l’app ; les choix personnalisés d’une autre icône ne sont jamais remplacés.
