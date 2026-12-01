# Catalogue d’apps

L’**App Store d’Iportail** se trouve dans **Réglages > Apps**, au même endroit que la gestion des raccourcis. Découvrir présente une sélection, Catégories permet de filtrer par famille, Recherche trouve les modules et les liens personnels, Installées indique l’état des modules présents et Nouveautés présente les versions livrées. Le code arrive avec la mise à jour d’Iportail. La fiche décrit le rôle, la portée, la compatibilité, les prérequis, les widgets, les dépendances, les données, le réseau et la taille du code mesurée lorsque le paquet est lisible.

Les services et raccourcis restent accessibles dans Découvrir et Recherche. Retour rend le focus à la commande qui a ouvert la fiche ou à la ligne Raccourcis en revenant d’un réglage de placement.

## Vocabulaire

| Action | Effet | Où c’est enregistré |
| --- | --- | --- |
| Installer | Rend présent un module optionnel livré avec l’image | `/donnees/modules-catalogue.json` (`installes`) |
| Activer / Désactiver | Rend l’app disponible ou la retire de la recherche, de l’accueil, de la bibliothèque et des routes | même fichier (`desactives`) |
| Désinstaller | Retire un module optionnel et conserve ses réglages et ses données | même fichier (retrait de `installes`) |
| Supprimer les données | Efface séparément les réglages exclusifs d’une app optionnelle désinstallée, lorsque l’app le permet | fichier dédié du module |
| Ouvrir | Lance une app active et accessible | — |
| Raccourcis (accueil, Dock) | Réglage de présentation distinct, dans la disposition | disposition |

Une désactivation est réversible : réglages, disposition et données restent en place. Les widgets lisent des sources partagées et gardent leurs mesures ; seul leur lien vers l’app est retiré.

## Modèle de distribution

- Le code exécutable vient toujours de l’image : `modules/` (intégré, toujours présent) ou `distribution/` (collection immuable de modules optionnels). Le conteneur tourne en UID 1000 avec un système de fichiers racine en lecture seule : le catalogue n’écrit que dans `/donnees`, ne copie aucun code et ne demande aucun montage supplémentaire.
- `distribution/catalogue.json` liste chaque paquet avec une empreinte SHA-256 de son dossier. Il est produit par `node outils/empreintes-distribution.mjs --ecrire` et vérifié par un test. Un paquet est chargé seulement s’il est installé **et** si son contenu correspond à l’empreinte, au démarrage comme à l’installation. Liens symboliques et fichiers spéciaux sont refusés.
- `.dockerignore` écarte `*.md`, les bases et les clés : un paquet ne doit contenir aucun fichier ainsi exclu, sinon son contenu dans l’image ne correspondrait plus à l’empreinte et il serait refusé.
- Aucun téléchargement, aucune URL libre, aucun accès au moteur Docker.
- Ajouter un module optionnel = ajouter son dossier à `distribution/`, régénérer le catalogue et reconstruire l’image. Premier module officiel : **Guide iPortail** (`distribution/guide`), disponible au départ, non installé.
- Un module référencé mais absent de l’image, d’une version d’iPortail trop ancienne (`iportailMin`) ou altéré apparaît « Indisponible » avec son motif.

## Manifeste (champs facultatifs ajoutés)

`id`, `nom`, `portee` et `sessionReelle` ne changent pas. Facultatifs : `libelle`, `categorie`, `description`, `version`, `iportailMin`, `prerequis[]`, `widgets[]`, `dependances[]` (identifiants de modules), `indispensable`. Un champ invalide est ignoré, jamais bloquant. La version d’Iportail est affichée quand l’app suit la version de l’image.

| Champ facultatif | Contenu |
| --- | --- |
| `sousTitre` | Résumé court de l’usage, 90 caractères au plus |
| `aLaUne` | Booléen qui propose le module en mise en avant |
| `nouveautes[]` | Jusqu’à 8 notes de la version livrée |
| `donnees[]`, `emplacementDonnees` | Types de données et description générale de leur emplacement |
| `accesReseau[]` | Types de services ou d’appareils consultés |
| `reglagesEffacables` | Booléen réservé aux modules optionnels qui possèdent exclusivement `DATA_DIR/modules/<id>/reglages.json` |

Les champs descriptifs sont du texte. Garder les adresses privées, identifiants et chemins personnels dans la configuration. Aucune valeur descriptive ne donne de droit d’accès.

## Articulation avec le serveur

1. `MODULES_DESACTIVES` reste prioritaire : l’app est « Indisponible » (motif serveur) et le catalogue ne peut ni l’activer ni l’installer. Un module optionnel déjà inscrit peut toujours être désinstallé.
2. Le socle (Réglages, accueil, bibliothèque, sécurité) n’est pas un module et n’est pas listé. `indispensable: true` dans un manifeste interdit la désactivation.
3. Au démarrage : modules intégrés + paquets installés et vérifiés, moins `MODULES_DESACTIVES` et moins les apps désactivées dans le catalogue.
4. À chaud : installer, désactiver et réactiver agissent sur le registre en mémoire (routes privées, ressources `/app/modules/…`, `/api/modules`, `/api/disposition`, `/admin/api/prive/modules`). Les tâches de fond d’un module intégré démarrées au lancement (collectes) ne s’arrêtent qu’au redémarrage suivant.
5. Une app **intégrée** désactivée avant le dernier démarrage n’a pas été chargée : l’activer enregistre le choix mais exige un **redémarrage** (le portail ne redémarre pas seul). L’état reste « En attente de redémarrage » tant que le serveur ne l’a pas chargée.

## API (session administrateur réelle, jeton anti-CSRF, même origine)

`GET /admin/api/prive/catalogue-apps` · `POST /admin/api/prive/catalogue-apps/<id>/(installer|activer|desactiver|desinstaller|supprimer-donnees)`. Les écritures sont sérialisées pour tout le catalogue (409 pendant une opération), idempotentes (`inchange: true`) et confirment l’état relu. Le mode local sans mot de passe ne donne pas accès à ces routes.

`supprimer-donnees` exige le corps exact `{"confirmer":true}`, un module optionnel désinstallé et un paquet vérifié. Le serveur fixe le chemin sous la racine des données, refuse les liens symboliques dans le chemin relatif du module et efface uniquement le fichier de réglages déclaré. Les fichiers partagés, les caches des widgets, les secrets et la disposition suivent leurs propres règles de conservation.

## Impact Docker

Un `COPY distribution ./distribution` dans le `Dockerfile`. Aucun changement de `compose.yaml`, de volume, d’utilisateur ni de variable. Nouveau fichier dans le volume : `modules-catalogue.json`.

## Limites connues

Les prérequis affichés sont rédigés d’après les modules et n’interrogent pas l’état réel de la configuration. Le conteneur `public` séparé ne lit pas l’état du catalogue.

## Migration de l’imprimante HP

L’app HP rejoint les modules optionnels en conservant l’identifiant `hp`. Au premier démarrage de l’image, Iportail reprend l’app sur un volume déjà utilisé et conserve les désactivations, les réglages serveur, les raccourcis et les données de l’imprimante. Sur un volume neuf, HP est disponible à l’installation. La migration est enregistrée dans `modules-catalogue.json` pour respecter les choix ultérieurs. Le widget d’encre continue à lire sa source partagée, même si l’app HP est retirée.
