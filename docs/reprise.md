# Reprise des lots

État du 11 décembre 2026. La [fiche #883](https://github.com/mcflykid/Iportail/issues/883) conserve le découpage validé.

| Lot | État et prochaine action |
| --- | --- |
| 1 à 5 | Intégrés sur `main` (#864, #873, #879, #894 et #898). |
| 6 et 7 | Intégrés sur `main` (#901 et #932). Le lot 7 a été déployé en recette. |
| 8 | La [PR #940](https://github.com/mcflykid/Iportail/pull/940) regroupe les lots 8 à 11. Pour #899, reprendre le patch de `claude/lot8-outils`, puis vérifier la bascule et la caméra sur l’instance de recette. Les premières requêtes d’images en 404 restent à traiter dans le socle de l’accueil. |
| 9 à 11 | Corrections de la grille, des réglages et des apps regroupées dans la PR #940. Reprendre la recette réelle après publication de l’image de développement. |

## Outils de l’instance de recette (#899)

Créer un fichier JSON privé (mode 0600) hors du dépôt. Exemple fictif :

```json
{
  "hote": "recette.invalid",
  "dossier": "/srv/recette-exemple",
  "compose": "compose.yaml",
  "projet": "recette-exemple",
  "profil": "recette",
  "points": "retours"
}
```

Le compte SSH doit pouvoir administrer le projet Docker Compose sur l’hôte Linux (Bash, `flock`, `sha256sum`, Compose avec `--wait`). Utiliser le nom du projet en service et un fichier Compose principal autonome. L’outil remplace ce fichier dans son dossier d’origine, garde le même `.env` et bascule uniquement le service `portail`. Le service doit avoir un contrôle de santé Docker.

```sh
node outils/recette/compose-recette.mjs /chemin/prive/recette.json verifier
node outils/recette/compose-recette.mjs /chemin/prive/recette.json basculer /chemin/prive/compose-candidat.yaml
node outils/recette/compose-recette.mjs /chemin/prive/recette.json restaurer point-000001
node outils/recette/compose-recette.mjs /chemin/prive/recette.json journal
```

Chaque point conserve le Compose précédent, ses empreintes et une référence locale vers l’image réellement utilisée. Avec cinq points, l’outil vérifie les quatre plus récents avant d’écarter le plus ancien. Si le démarrage échoue, il remet le Compose précédent et relance son image, puis renvoie un échec. Les points couvrent le Compose et l’image. Pour les données et le `.env`, conserver les sauvegardes habituelles. Le journal affiche les dates et identifiants d’alertes reconnus sur la dernière heure (200 lignes au plus en entrée).

Recette réelle restante pour la caméra : sur Safari iPad, chronométrer de l’action « Caméra » à la première image sur la même imprimante et le même réseau avant et après intégration. Vérifier la lisibilité de l’attente et l’absence de cadre vide avant le direct.
