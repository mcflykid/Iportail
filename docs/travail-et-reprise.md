# Travailler sur Iportail et reprendre un chantier

[AGENTS.md](../AGENTS.md) reste le point d’entrée pour les règles d’architecture, d’interface, de données et de sécurité.

## Gouvernance du projet

- Iportail est en alpha privée avec des versions `0.x`. Le dépôt et le tableau restent privés. Les releases GitHub de cette phase sont marquées comme préversions lorsqu’elles sont publiées. La bêta intervient lorsque l’ouverture approche et que l’installation, la recette et le retour arrière ont été éprouvés. La première ouverture publique correspond à la version `1.0.0` et relève d’une décision explicite du propriétaire.
- Les canaux stable et développement définissent comment installer une version. Le stade alpha, bêta ou public définit la maturité du projet. Nexus suit le canal développement seulement après qualification de la version et autorisation d’exploitation. Publier aux étapes utiles, à une cadence compatible avec les offres gratuites. Éviter la publication à chaque commit et les automatisations qui entraînent des frais.
- Travailler sur une branche dédiée et proposer une PR à `main`. Vérifier les tests et la revue sur le même SHA publié. Un commit intégré sur `main` est à signaler comme tel. Annoncer une version déployée après vérification sur l’instance autorisée.
- Le propriétaire organise le tableau privé.

## Cadrer une mission d’agent

Confier une seule tâche cohérente par mission, dans le cadre d’`AGENTS.md`. Vérifier les issues et PR en cours pour éviter les doublons. Renvoyer aux éléments utiles sans recopier l’historique.

- **Objectif** — tâche et résultat observable attendu.
- **Références** — issue, branche, SHA de départ et liens utiles.
- **Périmètre** — travail prévu, exclusions et accès autorisés.
- **Validation** — critères, tests à exécuter et livrable attendu.
- **Retour** — SHA vérifié, résultat et limite ou blocage éventuel.

En suivi, donner seulement ce qui a changé. Réutiliser les preuves encore applicables sur le même SHA. En cas de blocage, indiquer l’état atteint et ce qui manque pour reprendre. Attendre un changement de conditions avant de rejouer la même étape.

## Reprendre depuis GitHub

1. Lire [le suivi #595](https://github.com/mcflykid/Iportail/issues/595), puis le tableau privé Iportail référencé dans ce ticket si l’accès est autorisé. Lire le ticket confié, ses dépendances, les PR liées et leurs derniers SHA. Les tickets et PR conservent les éléments nécessaires à la reprise, y compris lorsque le tableau est inaccessible.
2. Vérifier les tickets et PR en cours pour éviter les doublons et les modifications simultanées des mêmes fichiers. Coordonner un chevauchement avant d’éditer. Actualiser `origin/main`, relever son SHA et partir de ce commit dans une branche et un worktree dédiés. Si une PR existe déjà pour ce travail, reprendre sa branche et son SHA publié après avoir vérifié son état.
3. Avancer sans feu vert de routine dans le périmètre confié. Corriger les échecs ordinaires. En cas de blocage, consigner la cause, la preuve, la partie encore réalisable et la décision ou l’accès nécessaire.
4. Aux changements utiles, tenir le ticket et la PR à jour avec les décisions, le périmètre, le SHA complet, les commandes, les résultats des tests et relectures et les blocages. Consigner l’état vérifié pour le suivi du tableau et actualiser la carte lorsque cette action est confiée. Distinguer les essais sur données fictives, l’intégration sur `main`, la version déployée et les parcours testés en réel.

Garder la visibilité privée du dépôt, du tableau et des preuves. Les accès, la publication externe, la fusion et les opérations sur une installation relèvent des autorisations de la mission. Conserver hors des documents et des traces partagées les paramètres d’accès, détails d’installation, données réelles et consignes privées.

## Utiliser GitHub

- Depuis [#595](https://github.com/mcflykid/Iportail/issues/595), ouvrir le tableau privé et filtrer par **Chantier** et **État**. Dans **Issues**, lire le jalon, les labels, le statut, les dépendances et la discussion. Dans **Pull requests**, lire les commits et relever le SHA de tête. Parcourir **Conversation**, **Files changed** et **Checks** pour retrouver les décisions, les fils de revue et les résultats de CI.
- Pour une mise à jour confiée par le propriétaire, renseigner **Chantier** et **État** dans le tableau. Passer en relecture avec le lien de la PR et son SHA publié. Passer à **Prêt à intégrer** quand tests, revue et protections sont vérifiés sur ce SHA. Consigner le passage **Sur main · à vérifier** après une fusion constatée si une recette reste attendue. Passer à **Terminé** quand les critères de l’issue sont vérifiés et préciser l’état du déploiement et de la recette réelle.

L’interface, un connecteur autorisé ou la CLI peuvent servir au même suivi. Depuis le dépôt, ces commandes `gh` donnent les détails visibles dans les issues, les PR et le tableau. Renseigner les variables du projet et de la PR avec leurs références GitHub.

```sh
gh issue view 595 --json title,state,labels,milestone,projectItems
gh pr view "$PR_NUMBER" --json headRefOid,state,reviewDecision,baseRefName
gh project item-list "$PROJECT_NUMBER" --owner "$PROJECT_OWNER" --limit 100 --format json
````

L’accès à GitHub Projects se gère séparément de l’accès au dépôt. Utiliser les droits minimaux, en lecture pour consulter et en écriture pour les mises à jour confiées. Garder jetons et secrets hors des commandes partagées, documents et journaux. Si le tableau est inaccessible, consigner le suivi dans le ticket ou la PR autorisée et signaler la mise à jour manquante.

## Rédiger les issues, les PR et les jalons

- **Issue.** Chercher une issue existante. Nommer la zone et le symptôme ou le résultat, par exemple « Réglages · retrouver la taille du Dock ». Indiquer le contexte et la version si elle est connue, le résultat observé et attendu, les étapes reproductibles sur données fictives, les critères vérifiables et la preuve disponible. Pour une amélioration, remplacer la reproduction par le parcours à vérifier. Utiliser un extrait expurgé, une commande reproductible ou un lien vers un test. Garder données réelles, secrets, adresses, détails d’installation et liens privés hors du texte, des captures et des journaux joints.
- **Tri.** Dans Issues, utiliser l’état ouvert ou fermé et les labels existants `à confirmer`, `bloqué` ou `sur main` lorsque ces états s’appliquent. Filtrer la priorité avec un seul label parmi `priorité haute`, `priorité normale` et `priorité basse`. Ajouter le type et le domaine avec les labels existants. Attribuer le jalon de livraison convenu lorsque la cible est établie.
- **PR.** Nommer le changement observable et lier l’issue de référence dans le corps. Décrire le changement, les impacts sur le comportement, les données ou l’installation selon le cas, et le périmètre à relire. Donner le SHA complet testé, les commandes, résultats et contrôles restants, puis les relectures sur ce SHA. Réserver `Closes #…` aux critères couverts par la fusion. Garder l’issue ouverte si une recette ou une preuve reste attendue.
- **Jalon.** Examiner les jalons existants avant de proposer un jalon de version ou de stade. Nommer la cible et préciser dans sa description les critères d’entrée et de sortie. À l’entrée, les issues retenues ont un périmètre, des dépendances et une preuve attendue. À la sortie, vérifier leurs critères et consigner le SHA intégré, les tests et la revue. Pour l’alpha, indiquer les parcours retenus et leurs limites. Pour la bêta, vérifier l’installation, la recette et le retour arrière. Pour `1.0.0`, vérifier les critères d’ouverture et consigner la décision du propriétaire. Toute issue reportée garde sa justification et rejoint une cible existante lorsqu’elle est convenue.
- **Doublon.** Reporter dans l’issue de référence le constat, les critères, les décisions et les preuves encore utiles, avec le numéro d’origine. Conserver les liens entrants en gardant le ticket source accessible. Lui ajouter le label `doublon`, le fermer avec un renvoi explicite vers l’issue de référence et y laisser sa discussion.

## Entretenir le dépôt

Au moment de clore un jalon, faire le tri ci-dessous. Consigner dans le suivi de livraison les éléments nettoyés et les éléments qui demandent un examen. Garder les liens vers les vérifications utilisées pour publier ou déployer une version.

- **Jalons.** Rattacher chaque issue encore ouverte à sa prochaine version quand elle est connue. Fermer le jalon terminé et conserver son historique. Garder un seul jalon par version préparée.
- **Labels.** Réutiliser les labels de type, de domaine et de priorité. Avant de retirer un label, vérifier ses usages dans les issues et PR ouvertes ou closes, les filtres des tableaux, les formulaires et les workflows. Pour retirer des labels en lot, enregistrer leurs noms, descriptions et couleurs, puis obtenir l’accord sur la liste.
- **Branches.** Actualiser `origin/main`, vérifier les PR ouvertes et relever le dernier SHA de chaque branche candidate. Une branche dont le dernier commit est un ancêtre de `origin/main` peut être proposée à la suppression. Pour une fusion par squash, vérifier séparément la PR et les changements intégrés. Avant une suppression en lot, faire valider la liste et vérifier que chaque SHA distant correspond toujours à celui examiné.
- **Actions.** Vérifier les workflows présents sur `main` et les exécutions en cours. Désactiver les recettes ponctuelles qui ont quitté `main` et terminé leurs exécutions. Conserver sur GitHub les exécutions liées aux versions prises en charge ou aux investigations ouvertes. Si un workflow retiré reste visible, inventorier ses anciennes exécutions, archiver et vérifier les résultats, journaux et artefacts utiles, puis faire valider la liste exacte avant toute suppression.

Depuis le dépôt, ces commandes préparent l’inventaire sans modifier GitHub.

```sh
gh api 'repos/{owner}/{repo}/milestones?state=open'
gh label list --limit 100
git fetch origin
git branch -r --merged origin/main
gh workflow list --all
gh run list --limit 40
```

## Répartir le travail et les relectures

L’agent d’implémentation réalise le changement et ses tests. Le relecteur natif examine le diff et les preuves. La relecture croisée apporte un regard indépendant sur le même SHA complet. Consigner le verdict et les fils bloquants sur la PR. Ces rôles restent utilisables avec d’autres outils disponibles et autorisés.

Dans l’environnement où ces outils sont déjà configurés, les choix actuels sont les suivants. Leur disponibilité ne conditionne pas le travail et leur mention ne donne aucune autorisation d’appeler un service.

- **Codex GPT-6.2 Sol, effort moyen** pour l’implémentation et les tests courants. **Claude Code Sonnet 5.5, effort moyen** pour la revue native et, sur demande, l’architecture. Si Claude est bloqué par le quota ou l’authentification, passer à Codex sans relance automatique de Claude.
- **DeepSeek V4.1 Flash**, via l’intégration existante, pour une seule tâche à la fois parmi une relecture ciblée sur un SHA exact, un diagnostic CI reproductible et désidentifié en une passe avec des journaux expurgés, ou un microcorrectif isolé vérifié par Codex avant publication. Exclure DeepSeek Pro, les données sensibles et toute modification concurrente des mêmes fichiers.
- **OpenCode 2 avec le routeur gratuit OpenRouter** pour de petites tâches non sensibles uniquement.

## Vérifier et livrer une PR

- Utiliser des données fictives, notamment les jeux de `test/exemples/`. Ajouter le test de régression de toute correction reproductible. Relire le diff, vérifier les fichiers indexés et exécuter `git diff --check` ainsi que `git diff --cached --check` avant l’envoi.
- Vérifier les commandes dans l’arbre du SHA testé, en commençant par [package.json](../package.json). Exécuter la suite Node avec `npm test`. Faire passer les suites et recettes lourdes par la file partagée lorsqu’elle est fournie. Employer la commande de file communiquée pour l’environnement. Sur le Mac partagé, borner la concurrence de la suite à quatre au plus, par exemple avec `npm test -- --test-concurrency=4`. Ouvrir un seul navigateur de recette lourd à la fois et le fermer à la fin.
- Pour qualifier une version, `npm run test:version` exige le navigateur pour les tests qui l’utilisent. Pour les recettes dédiées, consulter `npm run recettes:version` et leurs prérequis. Utiliser le [contrôle de publication](../outils/verifier-publication.mjs) avec `node outils/verifier-publication.mjs` sur les fichiers suivis, après indexation. Selon le changement, vérifier aussi les contrôles d’image et de release décrits dans les [modèles de CI](../outils/ci/), avec les prérequis du SHA. Pour un lecteur Python modifié, suivre la commande de son module, par exemple celle du [lecteur Atelier 3D](../modules/atelier3d/README.md), et vérifier les widgets concernés dans le navigateur.
- Avant un changement HTML, CSS ou JavaScript côté navigateur, consulter Modern Web Guidance. Pour une modification d’interface, vérifier téléphone, tablette et bureau en clair et sombre, sur Chromium et WebKit. Contrôler libellés, débordements, navigation clavier, tactile, infobulles et retour de focus. Consigner séparément les résultats sur WebKit et les essais sur Safari avec le matériel concerné.
- Pour une recette visuelle d’application, utiliser **Réglages → Multitâche et fenêtres** pour ouvrir une première fois l’app en **Plein écran**, puis la rouvrir en **Fenêtres**. Comparer les deux modes avec les mêmes données et la même apparence, en clair et sombre. Vérifier la lisibilité, les débordements, les commandes de fenêtre, le retour de focus et la conservation des fonctions.
- Donner les résultats complets, y compris les échecs, les tests sautés et leurs raisons. Isoler les échecs dans des conditions comparables et mesurer ceux qui se reproduisent aussi sur `main`, en relevant le SHA de la base, la commande et les conditions du test.
- Relier la PR au ticket et vérifier que le SHA publié correspond à la suite et aux relectures annoncées. Après une correction ou un conflit, intégrer la base sans réécrire l’historique publié, puis refaire les vérifications et relectures requises sur la nouvelle tête. Pour l’intégration, vérifier le SHA courant, la CI, les protections de branche et l’absence de fil bloquant. La fusion suit l’autorisation donnée pour la tâche. Relever le SHA intégré si la fusion a lieu.

### Vérifier le candidat localement avant GitHub

Pour valider un changement en local, choisir le parcours qui le couvre.

| Commande | Contrôles sur données fictives |
| --- | --- |
| `npm run verifier:projet` | Registre, empreintes, publication, modules, coffre et installation. Les deux derniers incluent un parcours dans le navigateur. |
| `npm run verifier:projet -- auto` | Déduit les contrôles du diff depuis la base commune avec `origin/main`, index et nouveaux fichiers compris. Produit un bilan JSON privé avec la révision, le nombre de fichiers, les durées et les codes de sortie. `--plan` prévisualise les étapes. `--depuis=HEAD` limite le diff au travail local. |
| `npm run verifier:projet -- coffre installation` | Seulement les profils demandés. Les autres profils sont `socle`, `modules`, `python` et `interface`. |
| `npm run verifier:projet -- migration` | [Reprise depuis 0.2.35](migration-volume.md#préparer-une-mise-à-jour-depuis-la-0235) sur des volumes neufs. Nécessite un clone contenant la révision 0.2.35. |
| `npm run verifier:projet -- complet` | Suite Node entière, tests Python de l’Atelier, installation neuve, restauration, migration depuis 0.2.35 et recette visuelle ciblée. |
| `npm run canevas:actualiser` | Actualise les deux captures du widget de référence après avoir vérifié son rendu. |

Ajouter `--plan` à `verifier:projet` affiche les étapes sans les lancer. Le compte rendu identifie le SHA et chaque étape en échec. Utiliser Node 22, les navigateurs de recette et Docker Compose. Le profil `complet` utilise aussi Caddy pour vérifier HTTPS. Pour Python, activer l’environnement de l’Atelier ou désigner son interpréteur avec `PYTHON`. Qualifier ensuite les intégrations réelles sur l’installation choisie.

1. Sur le commit candidat, exécuter les tests ciblés qui reproduisent les problèmes traités. Vérifier les fichiers indexés et lancer `node outils/verifier-publication.mjs`.
2. Avec Node.js 22 et le navigateur de recette disponible, lancer `npm run test:version -- --test-concurrency=2`. Rejouer les parcours concernés avec `npm run recettes:version -- <nom-de-recette>`. Pour une modification visuelle, vérifier les rendus décrits plus haut.
3. Pour une modification de Compose, exécuter `node --test test/compose-release.test.js` avec `COMPOSE_BIN` pointant vers le client Compose autonome ou un lanceur `docker compose`. Vérifier que le test de la matrice a été exécuté. Si un moteur Docker local est disponible, construire l’image et rejouer le démarrage du fichier distribué sur un volume de recette isolé. Contrôler le compte, la recréation et les fonctions modifiées.
4. Avant de construire une release, télécharger les APK référencés par les deux verrous et contrôler leurs empreintes. Si le miroir ne sert plus une version, employer la procédure ci-dessous. Relancer la construction sur le même commit que les tests, pour les architectures prévues.
5. Envoyer un candidat qui regroupe les corrections vérifiées. Indiquer les essais qui restent à faire sur GitHub si le système, le moteur ou l’architecture manque en local. Après un échec distant, examiner le job et rejouer le cas localement quand c’est possible. Réutiliser les jobs déjà réussis lors d’une relance sur le même commit.

### Vérifier qu’une intégration se retrouve sur un autre appareil

Toute intégration qui enregistre un accès ou un réglage nécessaire à la reconnexion doit prévoir sa conservation chiffrée et son passage dans l’export portable. Vérifier ce contrat lors de l’ajout ou de la modification de l’intégration.

Sur données fictives, configurer le service depuis son écran habituel, redémarrer le portail, exporter le coffre puis l’importer sur un volume neuf avec une nouvelle clé locale. Ouvrir le module et vérifier une donnée fournie par la source. Pour un équipement doté de plusieurs fonctions, contrôler chaque fonction séparément, par exemple la télémétrie de l’imprimante, les emplacements de l’ACE et la caméra dans Maison.

Documenter les éléments à raccorder sur la nouvelle machine, notamment les dossiers de fichiers et les autorisations propres à un appareil. Quand un fournisseur exige une nouvelle association, l’interface doit indiquer laquelle. Les sessions du portail et les jetons temporaires suivent leur propre cycle de vie. Utiliser uniquement des identifiants fictifs dans les tests et comptes rendus publics.

### Verrouillage des dépendances de l’image

La construction utilise des verrous distincts pour Linux `amd64` et `arm64`. Les installateurs vérifient les empreintes des roues CPython 3.14 et des APK Alpine 3.24. Les fichiers `requirements.txt` servent à déclarer les dépendances des modules. Lors d’une mise à jour, régénérer les deux verrous des roues et des APK concernés ensemble. Le miroir Alpine peut retirer une ancienne révision. Si cela arrive, vérifier le miroir puis lancer `python3 outils/regenerer-verrous-alpine.py` pour régénérer les deux listes APK et leurs empreintes. Vérifier également la version Python avant de reconstruire les verrous de roues. Les inventaires de paquets se trouvent dans `/usr/share/iportail/inventaires/` dans l’image.

## Préparer une version et son retour arrière

La décision de déployer relève de l’autorisation d’exploitation. Avant toute bascule autorisée, vérifier le commit exact, l’image correspondante identifiée par son digest et le runtime prévu en production. Qualifier l’image et son démarrage hors production avec des données fictives et des conditions représentatives. Pour une release, suivre les contrôles du [modèle de publication](../.github/workflows/release.yml), qui cible un tag stable issu de `main`.

Vérifier la séparation des rôles public et privé et le fonctionnement du proxy. Prévoir la conservation des volumes, comptes, de la double authentification et des intégrations. S’appuyer sur les guides [d’installation](installation.md), [de sauvegarde et restauration](sauvegarde-volume.md) et [de migration](migration-volume.md). Répéter hors production le retour à l’image d’origine et la restauration des données concernées avant d’autoriser la bascule. Une migration irréversible ou une intervention sur un autre service exige un accord distinct.

Conserver au plus cinq points de restauration des versions précédentes. La version active reste hors décompte. Avant la bascule, préparer un point pour la version qui sera remplacée avec son commit, son image exacte, sa configuration et, en cas de migration, les données affectées. Vérifier l’intégrité et la possibilité de restauration du point. Si cinq points sont déjà conservés, vérifier les quatre plus récents, puis retirer uniquement le plus ancien avant de créer le nouveau. Si la sauvegarde échoue, interrompre la bascule et signaler le résultat, y compris l’état des points encore disponibles.

## Vérifier après un déploiement autorisé

Vérifier la version publique et l’accès à l’administration. Pour la recette visuelle, utiliser Safari déjà ouvert en lecture seule lorsque cet accès est autorisé. Si la session a expiré, terminer les contrôles accessibles et indiquer les parcours restés sans vérification, sans attendre une reconnexion. Masquer les données privées dans les preuves. Les écritures métier et les commandes d’appareil sont réservées au propriétaire.

Consigner le SHA, la version, les parcours réellement vérifiés et les points restaurables. Indiquer les limites de la recette et les contrôles encore attendus.
