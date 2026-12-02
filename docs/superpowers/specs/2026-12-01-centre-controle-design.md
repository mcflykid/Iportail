# Centre de contrôle façon iPadOS et écran verrouillé — conception validée

Validée par le propriétaire le 1er décembre 2026 sur la maquette statique (artefact de la session iportail-59, données fictives).

## Intention

Le Centre de contrôle actuel est un panneau de six tuiles identiques. Il ne ressemble pas à celui de l’iPad. Le propriétaire veut retrouver la grammaire d’iPadOS (tuiles de plusieurs tailles, modules groupés, curseur, toucher prolongé) avec les pictogrammes, les couleurs et les noms d’Iportail, et pouvoir verrouiller le portail à la main pour qu’il ne reste pas ouvert en permanence.

## Décisions du propriétaire

1. iPad : plein écran comme iPadOS, deux blocs de quatre colonnes en paysage, un bloc en portrait. Bureau : panneau sous le bouton de la barre d’état. Téléphone : même grille, défilement permis.
2. Disposition fixe et soignée. Personnalisation des tuiles plus tard.
3. Lecture en cours (Apple TV, Plex) : affichage seul, sans bouton pause ni suivant.
4. Écran verrouillé : verrou côté serveur (session marquée verrouillée, API privées en 423), déclenché à la main (tuile « Verrouiller » et raccourci), ouverture sans code pour l’instant, widgets publics seulement, choisis par appareil, prêt pour une clé d’accès ou un code plus tard.
5. Tuiles « Pages privées » et « Serveur » retirées. Pages privées reste réglable dans Réglages.
6. Tuile « Notifications » retirée ; le Centre de notifications s’ouvre par son geste (bord supérieur, deux tiers gauches), la touche N et le bouton date et heure de la barre d’état (partage convenu avec iportail-58).

## Grille

Unité carrée de 96 px (82 px sur téléphone), écart de 12 px, quatre colonnes. Tailles : 1 × 1 (bascule), 2 × 1 (bascule à état long, mesure), 1 × 2 (curseur vertical), 2 × 2 (module groupé). Ordre fixe :

- Réseau 2 × 2 : AirVPN, Freebox, Wi-Fi, Internet (débit descendant). Lecture seule ; toucher ouvre l’app. Jamais d’adresse IP.
- Lecture en cours 2 × 2 : affichage seul.
- Maison 2 × 2, intensité 1 × 2, scènes 2 × 1 : routes de lumière et de scène existantes.
- Thème 1 × 1, Verrouiller 1 × 1, Ne pas déranger 2 × 1, Réglages 1 × 1.
- Imprimante 3D 2 × 1 : lecture seule, aucun ordre.

Une tuile dont le module est désactivé disparaît, les autres se resserrent. Chaque état est écrit en plus de la couleur. Cibles de 44 px au moins.

## Sécurité

Aucune nouvelle route d’écriture pour le Centre de contrôle : il réutilise la disposition (Ne pas déranger, apparence), les commandes de lumière et de scène. Réservé à la vraie session ; le rôle public ne le charge pas.

## Livraison

PR 1a grille et tuiles simples ; PR 1b Maison (pièces, intensité, scènes) ; PR 1c Lecture en cours (affichage seul) et Imprimante 3D (lecture seule), scindées le 1er décembre 2026 pour garder des PR courtes ; PR 2 gestes et raccourcis ; PR 3 écran verrouillé côté navigateur ; PR 4 verrou côté serveur, en coordination avec iportail-57.
