# Maison : onglet Accueil (étape 1 de 8)

Issue #527. Maquette validée par le propriétaire le 1er décembre 2026 (étude iportail-60 : 8 propositions, toutes retenues, « structure d’abord »).

## Intention
Maison s’ouvre aujourd’hui sur Lumières : rien ne résume la maison d’un coup d’œil. L’app Maison d’Apple ouvre sur un onglet d’ensemble (catégories avec état, scènes, pièces). On reprend l’idée, pas l’image.

## Objectifs
- Nouvel onglet **Accueil**, premier de la liste et ouvert par défaut (hors mode démonstration des widgets).
- Bandeau de cinq capsules : Lumières, Énergie, Caméras, Activité, Appareils. Chaque capsule affiche un état écrit et ouvre son onglet.
- Scènes (mêmes commandes que l’onglet Lumières), pièces résumées (ouvrent Lumières filtré), consommation des 7 derniers jours, trois derniers événements.
- Un seul écran sur iPad et bureau ; défilement permis sur téléphone.

## Non-objectifs
- Pas de tuile de lampe dans l’Accueil : elle arrive avec la tuile commune (étape 2).
- Pas de barre latérale (étape 3), pas d’aperçu de caméra (étape 6, coordonnée avec iportail-61).

## Anti-objectifs
- Aucune nouvelle route ni action sur un appareil. Lecture des routes privées existantes (`lumieres`, `enedis`, `camera/liste`, `maison/activite`, `telecommande`).
- Aucune couleur écrite en dur (inventaire du socle).
- L’Activité et les Appareils ne doivent pas rester sur « Chargement… » parce que l’Accueil a déjà lu leurs données.

## Approches envisagées
1. **Module `maison-accueil.js` (résumés purs + rendu) branché sur les lectures existantes de `maison.js`** — retenue : les résumés se testent sans navigateur, les lectures restent uniques et partagées.
2. Lectures propres à l’Accueil : plus simple, mais double les requêtes et désynchronise les onglets.
3. Accueil composé des panneaux existants déplacés : impossible sans défilement et casse les onglets.

## Décisions
- États écrits : « 4 allumées sur 9 », « Toutes éteintes », « Hier · 13,1 kWh », « 3 caméras », « 12 aujourd’hui », « 1 allumé sur 2 ». Chargement : « Chargement… » ; échec : « Indisponible(s) » avec alerte. Une lampe injoignable ajoute une alerte et la mention dans le nom accessible.
- La liste des caméras est lue sous une clé à part (`cameras-nombre`) : l’Accueil ne crée aucune vignette ni flux.
- Une capsule ouvre l’onglet et y place le focus (bouton d’onglet), comme un toucher sur l’onglet.
- Mise en page : grille de conteneur ; bandeau en 5 colonnes (≥ 760 px), 2 colonnes en dessous.

## Laissé au constructeur
Libellés exacts des titres de blocs, seuils de grille, rafraîchissement (même boucle de 5 s que les autres onglets).
