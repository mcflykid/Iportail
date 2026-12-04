---
name: iportail-ci-git
description: "Diagnostiquer un job GitHub Actions Iportail en échec, préparer les commits d’une correction ou qualifier une PR sur son SHA publié."
---

# CI et Git

1. Identifier le workflow, l’événement et le SHA avec `gh pr checks` et `gh run list`. Depuis le clone, lancer `sh .agents/skills/iportail-ci-git/scripts/diagnostiquer.sh ID` avec l’identifiant numérique du run. Si nécessaire, ajouter `--logs` pour lire les étapes en échec localement. [Journaux GitHub Actions](https://docs.github.com/en/actions/how-tos/monitor-workflows/use-workflow-run-logs)
2. Rejouer la première commande fautive avec la version de Node, les navigateurs et les données de la CI. Comparer à la base si l’échec peut être antérieur. Isoler la cause et rejouer le même cas avant la suite complète.
3. Regrouper chaque correction et sa régression dans un commit logique. Rédiger le titre en français au format `type(portée): verbe à l’impératif…` sur 72 caractères maximum. Contrôler les fichiers indexés et lancer `node outils/verifier-publication.mjs` avant l’envoi.
4. Remplir le [modèle de PR](../../../.github/pull_request_template.md), ouvrir la PR dans le périmètre autorisé, puis vérifier les jobs et la relecture sur le nouveau SHA. Une relance se justifie par un incident transitoire identifié. [File de tests et reprise](../../../docs/travail-et-reprise.md)
