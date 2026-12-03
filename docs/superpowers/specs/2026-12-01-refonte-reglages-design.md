# Refonte de Réglages — conception validée

Validée par le propriétaire le 1er décembre 2026, sur la maquette interactive (dossier de session iportail-44, hors dépôt).

## Intention

Réglages d’Iportail suit la grammaire de Réglages Système (macOS) dans la DA iPad du projet (`docs/direction-artistique.md`) : une barre latérale courte, des panneaux qui tiennent sur un écran d’iPad et de bureau (règle « pas de défilement »), une seule place par réglage. Aucune modification de la logique, de la sécurité, des routes, des contrôles de session ni du CSRF.

## Décisions du propriétaire

1. Réglages › Apps est réduit aux apps installées (état, activer, désactiver, raccourcis, notifications) et à « Ouvrir l’App Store ». Découvrir, Catégories et Nouveautés restent dans l’App Store.
2. « Se déconnecter » quitte la barre latérale et reste dans Compte et sécurité. La fenêtre Réglages visiteur (pages privées masquées) garde sa carte avec « Se déconnecter ».
3. Activité a sa propre entrée dans la barre latérale.
4. Le style des icônes passe d’Écran d’accueil à Apparence.
5. Pas de liste des appareils de confiance (aucune nouvelle route).
6. Pas de mémoire du dernier panneau : Réglages rouvre Général.
7. Journal : autant de lignes que la hauteur en contient ; « Plus anciens » reste pour l’historique.

## Grammaire retenue

- Barre latérale : recherche en tête ; carte Administrateur (ouvre Compte et sécurité) avec « Pages privées » ; quatre groupes sans titre — Système (Général, Accessibilité, Apparence, Écran d’accueil et Dock, Multitâche et fenêtres, Recherche), Attention (Notifications, Activité), Sécurité (Coffre et transfert, Journal), Contenus (Apps, Conteneurs). Lignes de 44 px, pictogramme coloré unique par rubrique, parent sélectionné dans les sous-pages, flèches haut et bas entre les rubriques.
- Panneau : en-tête compact au niveau 1 seulement ; groupes en une, deux ou trois colonnes selon la largeur du panneau (requêtes de conteneur) ; ligne = libellé, description sous le libellé, valeur ou commande à droite ; chevron = sous-page, ⓘ = feuille, « … » sur un bouton = étape supplémentaire.
- Profondeur : niveau 1 panneau, niveau 2 sous-page (« ‹ Parent » nommé), niveau 3 feuille (« Terminé », Échap, focus rendu au déclencheur).
- États : chargement sur place, option dépendante grisée et en retrait, pastille « Géré par le serveur » (raison en infobulle et nom accessible), pastille « Cet appareil » pour les réglages du navigateur.

## Étapes (une PR chacune)

1. Barre latérale (carte de compte, Pages privées, Activité, groupes, pictogrammes uniques, flèches).
2. Panneaux en colonnes, en-tête compact, pastilles « Cet appareil » et « Géré par le serveur ».
3. Général, Accessibilité, Apparence (sous-pages d’une ligne remontées, doublons fusionnés, style des icônes).
4. Écran d’accueil et Dock, Multitâche.
5. Compte et sécurité / Coffre et transfert.
6. Notifications, Apps réduit, Conteneurs, Journal plein écran.
7. Recherche au niveau du réglage avec surlignage.
8. Sous-pages et feuilles (retour nommé, focus).
9. Barre d’app commune (après la fusion de #431).
