---
name: iportail-revue-stricte
description: "Relire une modification Iportail qui change des dépendances, simplifie une fonction, supprime du code ou corrige un défaut. Vérifier les frontières du socle, les options préservées et le risque de régression."
---

# Revue de code

1. Identifier le comportement attendu, les appelants et les variantes dans la [matrice des compétences](../../../docs/matrice-competences.md). Relire les [contrats du socle](references/contrats-du-socle.md) pour les couches touchées.
2. À la racine, installer l’outillage avec `npm ci --prefix outils/qualite --ignore-scripts`. Exécuter `npm run qualite -- --base origin/main`. Lire chaque diagnostic dans sa fonction. Préférer une sortie anticipée, un nom qui exprime la règle ou la réutilisation d’une fonction existante quand cela simplifie la lecture.
3. Pour une suppression, suivre aussi les imports dynamiques, registres de manifestes, anciens formats, commandes, événements DOM et widgets. Vérifier un retrait de module avec les apps restantes. Garder les usages incertains dans une issue avec les éléments à vérifier.
4. Pour une correction, conserver la reproduction qui échoue sur la base, puis réussit sur le candidat. Lancer `npm test` et les recettes des parcours touchés. Relire le diff sur le SHA proposé et citer le symptôme observable, le test et les limites dans l’issue.
