# Organisation d’Iportail

## Travailler sur le projet

Ces règles valent pour tout agent, quel que soit l’outil.

- **Dépôt public.** Tout ce qui est poussé est lisible par tous : code, commits, issues, PR, captures et journaux. N’y mettre aucune donnée réelle, aucun nom, aucune adresse, aucun hôte, aucun chemin d’installation, aucun secret. Les exemples et les tests emploient des données fictives.
- **Un lot, une branche, une PR.** Regrouper dans un même lot les corrections liées (un commit par correction à l’intérieur), plutôt qu’une PR par petit changement : chaque PR et chaque push relancent toute la CI, dont les machines gratuites sont limitées. Préparer et tester en local, puis pousser une fois. Partir de `origin/main` actualisé, dans une branche et un worktree dédiés. Ne pas empiler de branches, ne pas créer de branches d’intégration ou de « qualification », ne pas garder de travail non poussé d’un jour à l’autre. Avant de commencer, vérifier les issues et PR ouvertes pour éviter un doublon. Une branche est supprimée dès sa PR fusionnée ou fermée.
- **PR relues.** Une PR porte un lot cohérent, lie son issue (`Closes #…` seulement si les critères sont vérifiés) et donne le SHA testé, les commandes lancées et leurs résultats. La relecture et la CI portent sur ce même SHA. Fusion en squash.
- **Simplifier sans perte.** Préférer le code le plus court qui garde le même comportement : retirer le code mort, les doublons, les gardes redondantes et les conditions toujours vraies. Ne jamais affaiblir un test de garde ni un contrôle de sécurité pour simplifier.
- **Deux canaux.** Chaque fusion sur `main` publie l’image de développement `ghcr.io/mcflykid/iportail:dev` (et `dev-<SHA court>`), suivie par l’instance de recette. Une release `vX.Y.Z` publie `iportail:X.Y.Z` et `latest` ; elle se décide après la recette de l’image de développement. Voir [canaux et images](docs/canaux-docker.md).
- **Compte rendu honnête.** Distinguer données fictives, intégration sur `main`, image déployée et recette réelle. Signaler ce qui a échoué ou n’a pas été vérifié.
- Le [guide de travail](docs/travail-et-reprise.md) détaille les rôles, les tests, la relecture et la préparation d’une version.
- Consulter [la reprise des lots](docs/reprise.md) pour les branches en cours et la prochaine action.

## Les règles en bref

Lire la page qui correspond au travail avant de modifier le code : ces pages font autorité, le résumé ne les remplace pas.

- **[Apps et widgets](docs/regles/apps.md)** : une app = un dossier `modules/<id>/` à l’arborescence type, créé par les générateurs `outils/nouveau/`. Le socle ne nomme aucune app, une app n’importe ni une autre app ni le système (`test/contrat-modules.test.js`, dont les exceptions ne peuvent que baisser). Elle doit pouvoir être désactivée.
- **[Code et données](docs/regles/code.md)** : aucune donnée réelle ni secret dans le dépôt, commentaires en français, un test par correction reproductible, pas d’`AbortSignal.any` côté serveur.
- **[Interface et vérification](docs/regles/interface.md)** : suivre le [canevas](docs/direction-artistique.md) ; vérifier téléphone, tablette, bureau, clair et sombre, clavier et tactile ; `npm run lint` et la suite Node avant de terminer ; 1000 lignes au plus par fichier.
- **[Sécurité](docs/regles/securite.md)** : rôle public en lecture seule ; vraie session, origine exacte et CSRF pour toute écriture ; entrées non fiables et bornées ; sorties réseau validées ; conteneur sans privilèges.
