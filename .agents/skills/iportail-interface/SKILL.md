---
name: iportail-interface
description: "Concevoir, modifier ou auditer tout écran Iportail, widget, réglage, état vide ou interaction, y compris les modules optionnels. Appliquer les conventions visuelles et vérifier le rendu réel."
---

# Interface du portail

1. Partir de la tâche utilisateur et voir l’écran existant. Consulter [DESIGN.md](../../../DESIGN.md) et les exceptions par app. Utiliser Impeccable pour examiner la hiérarchie, les actions et les états. Pour une suggestion externe, comparer la solution à l’usage et aux jetons déjà livrés.
2. Avant de toucher au HTML, au CSS ou au JS navigateur, rechercher la capacité visée avec Modern Web Guidance, lire le guide correspondant et vérifier le support Safari/iPad. Garder un repli local pour toute interaction dépendant d’une API récente.
3. Réutiliser la barre, les actions et les jetons du socle. Respecter la fonction propre à chaque app et les variantes de widgets. Sur une fenêtre d’appareil, garder les mesures et leurs unités lisibles, les actions nommées et le détail atteignable au clavier et au toucher.
4. Parcourir téléphone, tablette et bureau en clair et sombre. Vérifier les débordements, le placement des infobulles aux bords, le tactile, l’ordre clavier et le retour de focus. Noter le moteur et la méthode utilisée. [Recettes navigateur](../iportail-tests-navigateur/SKILL.md)

[Outils de conception et d’exploration](references/outils.md)
