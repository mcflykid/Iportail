# Organisation d’Iportail

## Applications

Chaque application native possède un dossier dans `modules/<identifiant>/`. Son manifeste déclare son identifiant, son libellé et sa portée publique ou privée. Son interface, ses routes spécifiques, ses ressources et ses tests appartiennent au module. Le registre découvre les applications au démarrage. Les bibliothèques communes restent dans le socle lorsqu’elles sont utilisées par plusieurs modules ou widgets.

Dans `manifest.json`, `id` doit correspondre au nom du dossier et suivre le format `^[a-z][a-z0-9-]*$`. `portee` vaut `publique` ou `privee` et détermine si le module figure dans le catalogue public et peut occuper une page publique. Les manifestes livrés renseignent un libellé `nom` non vide. L’interface choisit ses libellés indépendamment.

Le booléen facultatif `sessionReelle` vaut `false` par défaut. Pour un module privé, `true` maintient l’obligation de session pour le catalogue et les ressources de l’application même en mode local sans mot de passe. Les routes serveur conservent leurs propres contrôles. Les placements enregistrés d’un module omis ou désactivé sont conservés dans la disposition et masqués par le catalogue actif.

Le catalogue d’apps (Réglages > Apps, voir `docs/catalogue-apps.md`) lit des champs facultatifs du manifeste : `libelle`, `categorie`, `description`, `version`, `iportailMin`, `prerequis[]`, `widgets[]`, `dependances[]`, `indispensable`, `sousTitre`, `aLaUne`, `nouveautes[]`, `donnees[]`, `emplacementDonnees` et `accesReseau[]`. Un champ facultatif invalide n’écarte jamais le module. `reglagesEffacables` est réservé aux modules optionnels qui possèdent exclusivement `DATA_DIR/modules/<id>/reglages.json`. Ce fichier peut être supprimé après désinstallation, par une action administrateur distincte et confirmée. Les modules optionnels vivent dans `distribution/<id>/` (collection immuable de l’image, empreintes dans `distribution/catalogue.json`, à régénérer avec `node outils/empreintes-distribution.mjs --ecrire`). L’installation enregistre seulement un état dans `DATA_DIR/modules-catalogue.json` ; `MODULES_DESACTIVES` reste prioritaire.

Le dossier `portail/` et le fichier serveur `module.mjs` sont facultatifs. En rôle privé, le registre utilise les exports du module ou le résultat de `creerModule` si cette fonction est fournie. Un résultat vide écarte l’entrée. Un manifeste illisible ou invalide et une erreur d’initialisation écartent le module concerné avec un diagnostic limité à son ID. Une instance de rôle public retient uniquement les manifestes publics et ne charge aucun `module.mjs`.

Chaque module doit pouvoir être désactivé par `MODULES_DESACTIVES` ou omis de la construction. Tester le démarrage et le fonctionnement des autres apps après ce retrait. Les pages privées et les opérations d’écriture exigent une authentification serveur.

## Code et données

Les configurations, comptes, clés, journaux, médias personnels, captures de production et bases d’exécution restent dans les volumes locaux. Les exemples du dépôt emploient des données fictives. Conserver les licences et les avis des composants tiers à côté du code distribué.

Écrire des fonctions lisibles et des commentaires en français lorsque le choix mérite une explication. Ajouter un test pour chaque correction reproductible. Vérifier les fichiers indexés avant chaque envoi. Le dossier `test/exemples/` contient les jeux de migration et de démonstration nécessaires aux tests.

## Interface et vérification

Pour les changements d’interface, parcourir les écrans aux formats téléphone, tablette et bureau, en clair et sombre. Vérifier les libellés, les débordements, la navigation clavier, le tactile et le retour de focus. Les infobulles doivent rester lisibles aux bords, décrire la bonne donnée et se fermer de manière prévisible.

Consulter Modern Web Guidance avant un changement HTML, CSS ou JavaScript côté navigateur. Privilégier les API natives éprouvées et prévoir un repli local pour les interactions qui dépendent d’une API plus récente, en particulier dans Safari sur iPad.

Pour chaque bug confirmé, ouvrir une issue avec une reproduction sur données fictives, le résultat attendu et le test de régression. Fermer l’issue après vérification du correctif dans le dépôt. Avant de supprimer du code supposé orphelin, vérifier les imports dynamiques, les routes publiques et privées ainsi que les usages des widgets.

Lancer la suite Node avant de terminer. Pour un changement de lecteur Python, exécuter aussi ses tests et vérifier les widgets concernés dans le navigateur. Distinguer dans le compte rendu les résultats simulés et les essais sur du matériel réel.
