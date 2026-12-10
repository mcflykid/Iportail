# Règles du code et des données

Résumé et autres règles : [AGENTS.md](../../AGENTS.md).

## Code et données

Les configurations, comptes, clés, journaux, médias personnels, captures de production et bases d’exécution restent dans les volumes locaux. Les exemples du dépôt emploient des données fictives. Conserver les licences et les avis des composants tiers à côté du code distribué.

Ne pas employer `AbortSignal.any` côté serveur : sur Node 22, il retient de la mémoire à chaque appel et finit par arrêter le portail. Utiliser `reunirSignaux` (`server/sources/annulation.js`). Les services permanents des fichiers Compose déclarent `restart: unless-stopped`. Le journal (`memoire_releve`, `memoire_haute`) permet de suivre la mémoire.

Écrire des fonctions lisibles et des commentaires en français lorsque le choix mérite une explication. Ajouter un test pour chaque correction reproductible. Vérifier les fichiers indexés avant chaque envoi. Le dossier `test/exemples/` contient les jeux de migration et de démonstration nécessaires aux tests.
