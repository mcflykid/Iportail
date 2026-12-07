# Atelier 3D : résumé sur un écran (conception)

Issue #438. Maquette validée par le propriétaire le 1er décembre 2026 (contrôle segmenté, nom « Résumé », caméra par la visionneuse actuelle).

## Intention
Retrouver la lecture d’un coup d’œil de l’ancien atelier (Anycubic Cloud Page) dans la DA iPad d’Iportail. Sur iPad et sur bureau, tout le résumé tient sans défilement ; le téléphone peut défiler.

## Hors périmètre (anti-objectifs)
Aucun changement de route, de logique de commande, de saisie tapée, de verrou `ATELIER3D_COMMANDES`, de prévol ni de caméra. Aucune information retirée.

## Façons de faire envisagées
- A. Contrôle segmenté dans la barre d’app + résumé en 3/2/1 zones. **Retenue** : toute la largeur pour le contenu, conforme à la variante iPadOS de la barre commune (#431).
- B. Barre latérale comme l’ancien atelier : 220 px de moins, défilement en portrait.
- C. Tout sur une page (Fichiers, Historique compris) : impossible sans défilement.

## Découpage
1. Résumé en tableau de bord : bandeau, zones, provenance à la demande, alertes compactes (cette PR).
2. ACE en tuiles de bobine et aperçu de la file d’attente.
3. Barre d’app commune et contrôle segmenté, après #431.
4. Fichiers, Historique, Parc et Réglages, chacun sur un écran.

## Points laissés au constructeur
Seuils des colonnes (720 px et 980 px CSS, 3 zones en paysage seulement), compactage des cartes, emplacement du pied.
