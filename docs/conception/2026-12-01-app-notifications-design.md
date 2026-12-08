# App Notifications — conception

Validée par le propriétaire le 1er décembre 2026, sur maquette statique, avec les quatre recommandations.

## Intention

Le propriétaire veut suivre toutes les notifications présentes et passées dans une vraie app, avec une conservation d’une semaine. Aujourd’hui, elles ne se lisent que dans un volet façon écran verrouillé.

## Constat de départ

- Le volet (`web/public/centre-notifications.js`) regroupe déjà les notifications par source, marque les lues, pose des pastilles et ouvre l’app liée. Il n’a ni filtre ni historique par jour.
- La table `centre_notifications` (base de supervision, volume privé) conserve en théorie 30 jours. Un déclencheur la coupe pourtant à 200 lignes.
- Une notification coupée dans Réglages (app, thème, gravité ou centre désactivés) n’est jamais enregistrée.
- La file Discord `envois` est gardée 7 jours. Il n’existe pas de pause par service ; le silence de nuit est global (`alertesPortail.silence`).

## Décisions

1. **Conservation : 7 jours exactement.** Une notification est supprimée lorsque sa date atteint `maintenant − 7 jours`, à l’écriture, à la lecture et à chaque relevé de supervision (toutes les 5 minutes). La limite de 200 lignes est remplacée par un plafond disque de 10 000 lignes.
2. **L’historique garde tout**, même ce qui est coupé dans Réglages. Une entrée coupée est enregistrée comme « masquée ». Elle n’apparaît ni dans le volet ni en bannière, ne pose pas de pastille et ne compte pas parmi les non lues. L’app l’affiche avec la mention « masquée par vos réglages ».
3. **Effacer :** l’effacement concerne seulement les notifications ordinaires. Les alertes de la source Sécurité (`connexion`, `refus`, `blocage` et les types ajoutés ultérieurement) ne s’effacent jamais à la main, y compris par « Tout effacer ». Elles partent uniquement avec la purge des 7 jours.
4. **Pause par source :** 30 min, 1 h, 4 h ou jusqu’à 8 h, avec un maximum de 24 h et une reprise manuelle. La pause arrête seulement les envois Discord ; la collecte, l’historique et les pastilles continuent. La source Sécurité ne se met jamais en pause. Cet état est distinct de `alertesPortail.silence`, qui reste la tuile « Ne pas déranger » du Centre de contrôle.
5. **Aperçu rapide :** le volet actuel est réduit aux 3 dernières non lues et propose « Tout afficher dans Notifications ».
6. **Gestes :** un glissement vers le bas depuis le bord supérieur, pour x < 2/3 de la largeur, ouvre le Centre de notifications. Le tiers droit (bandeau de 64 px) ouvre le Centre de contrôle. Sur l’accueil, hors champ de saisie : `N` pour les notifications, `C` pour le Centre de contrôle, `V` pour verrouiller et `Échap` pour fermer. Ces raccourcis sont désactivables par un réglage commun créé avec le Centre de contrôle (WCAG 2.1.4). Sur bureau, un bouton date et heure à gauche de la barre d’état ouvre le Centre de notifications. La tuile « Notifications » quitte le Centre de contrôle et la pastille des non lues passe sur l’icône de l’app.
7. **Compte sans contenu :** `GET /admin/api/prive/notifications/non-lues` renvoie `{ "nonLues": n }`, un entier seul. La route exige une vraie session et répond `Cache-Control: no-store`. Elle sert l’écran verrouillé et ne doit jamais renvoyer de contenu.
8. **Sécurité :** aucune adresse IP ni aucun identifiant dans le texte stocké. Le Journal garde le détail. Format coordonné avec les alertes de sécurité.

## Découpage en PR (une à la fois)

1. **Stockage** : 7 jours exacts, plafond de 10 000 lignes, entrées masquées, sécurité non effaçable, purge à chaque relevé et route du compte.
2. **App** : module privé `modules/notifications` (absent du rôle public, désactivable par `MODULES_DESACTIVES`), historique par jour, filtres, lu ou non lu, liens, regroupement, détail, sort Discord de chaque entrée et pause par source.
3. **Gestes** : bord supérieur, touche `N` et bouton date et heure.
4. **Bascule** : le volet devient l’aperçu des 3 dernières non lues ; la tuile du Centre de contrôle est retirée.

## Hors champ

Aucun export et aucune notification poussée hors du portail. Le réglage de silence existant n’est pas modifié.
