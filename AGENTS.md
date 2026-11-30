# Organisation d’Iportail

## Applications

Chaque application native possède un dossier dans `modules/<identifiant>/`. Son manifeste déclare son identifiant, son libellé et sa portée publique ou privée. Son interface, ses routes spécifiques, ses ressources et ses tests appartiennent au module. Le registre découvre les applications au démarrage. Les bibliothèques communes restent dans le socle lorsqu’elles sont utilisées par plusieurs modules ou widgets.

Chaque module doit pouvoir être désactivé par `MODULES_DESACTIVES` ou omis de la construction. Tester le démarrage et le fonctionnement des autres apps après ce retrait. Les pages privées et les opérations d’écriture exigent une authentification serveur.

## Code et données

Les configurations, comptes, clés, journaux, médias personnels, captures de production et bases d’exécution restent dans les volumes locaux. Les exemples du dépôt emploient des données fictives. Conserver les licences et les avis des composants tiers à côté du code distribué.

Écrire des fonctions lisibles et des commentaires en français lorsque le choix mérite une explication. Ajouter un test pour chaque correction reproductible. Vérifier les fichiers indexés avant chaque envoi. Le dossier `test/exemples/` contient les jeux de migration et de démonstration nécessaires aux tests.

## Interface et vérification

Pour les changements d’interface, parcourir les écrans aux formats téléphone, tablette et bureau, en clair et sombre. Vérifier les libellés, les débordements, la navigation clavier, le tactile et le retour de focus. Les infobulles doivent rester lisibles aux bords, décrire la bonne donnée et se fermer de manière prévisible.

Consulter Modern Web Guidance avant un changement HTML, CSS ou JavaScript côté navigateur. Privilégier les API natives éprouvées et prévoir un repli local pour les interactions qui dépendent d’une API plus récente, en particulier dans Safari sur iPad.

Pour chaque bug confirmé, ouvrir une issue avec une reproduction sur données fictives, le résultat attendu et le test de régression. Fermer l’issue après vérification du correctif dans le dépôt. Avant de supprimer du code supposé orphelin, vérifier les imports dynamiques, les routes publiques et privées ainsi que les usages des widgets.

Lancer la suite Node avant de terminer. Pour un changement de lecteur Python, exécuter aussi ses tests et vérifier les widgets concernés dans le navigateur. Distinguer dans le compte rendu les résultats simulés et les essais sur du matériel réel.
