# Catalogue d’apps

Le catalogue se trouve dans **Réglages > Apps**. Il remplace la liste précédente : une seule liste montre les apps d’iPortail (par famille, avec recherche et vues Tout / Installées) puis, plus bas, les services et raccourcis déjà placés. La fiche d’une app donne son rôle, sa portée, sa compatibilité, ses prérequis, ses widgets et ses dépendances. Retour revient à la liste, ou à la fiche quand on a ouvert les raccourcis depuis elle.

## Vocabulaire

| Action | Effet | Où c’est enregistré |
| --- | --- | --- |
| Installer | Rend présent un module optionnel livré avec l’image | `/donnees/modules-catalogue.json` (`installes`) |
| Activer / Désactiver | Rend l’app disponible ou la retire de la recherche, de l’accueil, de la bibliothèque et des routes | même fichier (`desactives`) |
| Ouvrir | Lance une app active et accessible | — |
| Raccourcis (accueil, Dock) | Réglage de présentation distinct, dans la disposition | disposition |

Une désactivation est réversible : réglages, disposition et données restent en place. Les widgets lisent des sources partagées et gardent leurs mesures ; seul leur lien vers l’app est retiré.

## Modèle de distribution

- Le code exécutable vient toujours de l’image : `modules/` (intégré, toujours présent) ou `distribution/` (collection immuable de modules optionnels). Le conteneur tourne en UID 1000 avec un système de fichiers racine en lecture seule : le catalogue n’écrit que dans `/donnees`, ne copie aucun code et ne demande aucun montage supplémentaire.
- `distribution/catalogue.json` liste chaque paquet avec une empreinte SHA-256 de son dossier. Il est produit par `node outils/empreintes-distribution.mjs --ecrire` et vérifié par un test. Un paquet est chargé seulement s’il est installé **et** si son contenu correspond à l’empreinte, au démarrage comme à l’installation. Liens symboliques et fichiers spéciaux sont refusés.
- `.dockerignore` écarte `*.md`, les bases et les clés : un paquet ne doit contenir aucun fichier ainsi exclu, sinon son contenu dans l’image ne correspondrait plus à l’empreinte et il serait refusé.
- Aucun téléchargement, aucune URL libre, aucun accès au moteur Docker.
- Ajouter un module optionnel = ajouter son dossier à `distribution/`, régénérer le catalogue et reconstruire l’image. Premier module officiel : **Guide iPortail** (`distribution/guide`), disponible au départ, non installé.
- Un module référencé mais absent de l’image, d’une version d’iPortail trop ancienne (`iportailMin`) ou altéré apparaît « Indisponible » avec son motif, sans action.

## Manifeste (champs facultatifs ajoutés)

`id`, `nom`, `portee` et `sessionReelle` ne changent pas. Facultatifs : `libelle`, `categorie`, `description`, `version`, `iportailMin`, `prerequis[]`, `widgets[]`, `dependances[]` (identifiants de modules), `indispensable`. Un champ invalide est ignoré, jamais bloquant.

## Articulation avec le serveur

1. `MODULES_DESACTIVES` reste prioritaire : l’app est « Indisponible » (motif serveur) et le catalogue ne peut ni l’activer ni l’installer.
2. Le socle (Réglages, accueil, bibliothèque, sécurité) n’est pas un module et n’est pas listé. `indispensable: true` dans un manifeste interdit la désactivation.
3. Au démarrage : modules intégrés + paquets installés et vérifiés, moins `MODULES_DESACTIVES` et moins les apps désactivées dans le catalogue.
4. À chaud : installer, désactiver et réactiver agissent sur le registre en mémoire (routes privées, ressources `/app/modules/…`, `/api/modules`, `/api/disposition`, `/admin/api/prive/modules`). Les tâches de fond d’un module intégré démarrées au lancement (collectes) ne s’arrêtent qu’au redémarrage suivant.
5. Une app **intégrée** désactivée avant le dernier démarrage n’a pas été chargée : l’activer enregistre le choix mais exige un **redémarrage** (le portail ne redémarre pas seul). L’état reste « En attente de redémarrage » tant que le serveur ne l’a pas chargée.

## API (session administrateur réelle, jeton anti-CSRF, même origine)

`GET /admin/api/prive/catalogue-apps` · `POST /admin/api/prive/catalogue-apps/<id>/(installer|activer|desactiver)`. Les opérations sont sérialisées par app (409 si une opération est en cours), idempotentes (`inchange: true`) et confirment l’état relu après l’opération. Le mode local sans mot de passe ne suffit pas.

## Impact Docker

Un `COPY distribution ./distribution` dans le `Dockerfile`. Aucun changement de `compose.yaml`, de volume, d’utilisateur ni de variable. Nouveau fichier dans le volume : `modules-catalogue.json`.

## Limites connues

Les prérequis affichés sont rédigés d’après les modules et n’interrogent pas l’état réel de la configuration. Le conteneur `public` séparé ne lit pas l’état du catalogue.
