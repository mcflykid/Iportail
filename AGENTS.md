# Travailler sur Iportail

Partir du [suivi #595](https://github.com/mcflykid/Iportail/issues/595), du tableau privé et des PR liées. Vérifier leurs SHA. Utiliser une branche et un worktree dédiés issus de `origin/main` actualisé. Respecter les travaux simultanés et les autorisations de publication, de fusion et d’exploitation. [Travail et reprise](docs/travail-et-reprise.md)

Chaque app doit fonctionner indépendamment et pouvoir être retirée. Le rôle public reste en lecture seule et charge uniquement les manifestes publics. Une écriture exige une session, une origine exacte et le jeton CSRF. Les données réelles, comptes, clés, journaux et captures de production restent hors du dépôt. [Contrats du socle](.agents/skills/iportail-revue-stricte/references/contrats-du-socle.md)

Pour chaque défaut, retrouver ou ouvrir l’issue, reproduire sur données fictives, ajouter une régression et rejouer le parcours corrigé. Exécuter la suite Node avant de conclure. Pour un lecteur Python, vérifier aussi ses tests et ses widgets. Consigner le SHA et distinguer preuve locale, CI, fusion et recette réelle.

## Skills du projet

À chaque tâche, appliquer Superpowers pour choisir la démarche, Grilling pour éprouver les hypothèses et Caveman pour des échanges courts en français. Résoudre les questions factuelles dans le dépôt. Réserver au propriétaire les décisions qui lui appartiennent. Sur tout le portail, utiliser Impeccable pour l’interface et consulter Modern Web Guidance avant tout changement HTML, CSS ou JavaScript navigateur.

| Si la tâche porte sur… | Procédure |
| --- | --- |
| Architecture, simplification ou code orphelin | [Revue stricte](.agents/skills/iportail-revue-stricte/SKILL.md) |
| Bug visible, test Playwright ou recette | [Tests navigateur](.agents/skills/iportail-tests-navigateur/SKILL.md) |
| Échec Actions, commit ou PR | [CI et Git](.agents/skills/iportail-ci-git/SKILL.md) |
| App, widget, écran ou interaction | [Interface](.agents/skills/iportail-interface/SKILL.md) |
| Comparaison UX pour une mesure, une session ou une opération longue | [Inspiration open source](.agents/skills/inspiration-portail/SKILL.md) |
| API, documentation externe ou données d’essai | [Sources techniques](.agents/skills/iportail-sources-techniques/SKILL.md) |
| Volume, ancien format ou restauration | [Migrations](.agents/skills/iportail-migrations/SKILL.md) |
| Release, installation ou retour arrière | [Déploiement](.agents/skills/iportail-deploiement/SKILL.md) |
