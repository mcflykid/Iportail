# Contribuer à Iportail

Merci de votre intérêt. Ce résumé renvoie aux documents de référence : [AGENTS.md](AGENTS.md) (règles d’architecture, d’interface, de données et de sécurité) et [docs/travail-et-reprise.md](docs/travail-et-reprise.md) (rôles, relecture, issues, PR, versions).

## Avant de commencer

- Cherchez une issue ou une PR existante pour éviter un doublon.
- Pour un bug, ouvrez une issue avec le modèle fourni : reproduction sur données fictives, résultat attendu, test de régression.
- Une faille de sécurité ne se signale jamais publiquement : suivez [SECURITY.md](SECURITY.md).

## Le dépôt est public

Tout ce qui est poussé est lisible par tous : code, commits, issues, PR, captures et journaux. N’y mettez aucune donnée réelle, aucun nom, aucune adresse, aucun hôte, aucun chemin d’installation, aucun secret. Les exemples et les tests emploient des **données fictives**.

## Un lot, une branche, une PR

- Partez d’`origin/main` actualisé, dans une branche dédiée.
- Regroupez les corrections liées dans une même PR, avec un commit par correction. Chaque PR et chaque push relancent toute la CI, dont les machines gratuites sont limitées : préparez et testez en local, puis poussez une fois.
- La PR lie son issue (`Closes #…` seulement si les critères sont vérifiés), donne le SHA testé, les commandes lancées et leurs résultats. Elle est fusionnée en squash.

## Commits

Format [Conventional Commits](https://www.conventionalcommits.org/fr/), en français : `type(portée): résumé`, par exemple `fix(reglages): retrouve la taille du Dock`. Types usuels : `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `ci`.

## Tests

- Ajoutez un test pour chaque correction reproductible ; n’affaiblissez jamais un test de garde.
- Lancez la suite avant de pousser :

  ```sh
  node outils/tester-portail.mjs
  node outils/verifier-publication.mjs
  git diff --check
  ```

- Pour un changement d’interface, parcourez les formats téléphone, tablette et bureau, en clair et sombre, avec le clavier et le tactile (voir [docs/regles/interface.md](docs/regles/interface.md)).

## Licence

Le projet est sous licence AGPL-3.0-or-later. En contribuant, vous acceptez que votre contribution soit publiée sous cette licence.
