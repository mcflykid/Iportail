---
name: inspiration-portail
description: "Comparer un widget de supervision, un écran de sessions ou une opération longue d’Iportail aux pratiques de Beszel, Cockpit et Dockge. Utiliser pour un audit UX ou pour écrire les critères d’un ticket de mesure, de diagnostic ou d’installation."
---

# Appliquer une référence open source à Iportail

1. Lire [les règles](../../../AGENTS.md), le [guide de reprise](../../../docs/travail-et-reprise.md), la [direction artistique](../../../docs/direction-artistique.md) et le [suivi #595](https://github.com/mcflykid/Iportail/issues/595). Vérifier sur le SHA courant si le comportement existe déjà, puis regarder les PR et les branches en cours.
2. Choisir le scénario dans les [références et critères d’essai](references/criteres.md). Décrire l’action, l’état visible et la preuve attendue sur données fictives. Conserver les libellés, les pictogrammes et les [jetons Iportail](../../../web/public/jetons.css). Le module reste désactivable et chaque rôle garde son périmètre.
3. Proposer le plus petit changement qui corrige le symptôme. Pour un audit, consigner le constat dans l’issue existante. Pour une correction autorisée, rejouer la [recette navigateur](../iportail-tests-navigateur/SKILL.md) et vérifier le comportement au clavier et au toucher dans les deux thèmes.
