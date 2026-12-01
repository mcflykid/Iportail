# Centre de contrôle, PR 1a : grille et tuiles simples — plan

> Exécution : en ligne, dans la session iportail-59 (superpowers:executing-plans), sans sous-agent.

**But :** remplacer le panneau de six tuiles par la grille façon iPadOS, avec Réseau, Ne pas déranger, Thème et Réglages, sans les tuiles Pages privées et Serveur.

**Architecture :** `web/public/centre-controle.js` garde son interface `installerCentreControle` et ses fonctions pures testées ; la présentation passe dans `web/public/centre-controle.css`, uniquement avec les jetons de `jetons.css`. Le plein écran iPad et le panneau bureau sont deux mises en page CSS du même `<dialog>`.

**Spécification :** `docs/superpowers/specs/2026-12-01-centre-controle-design.md`

## Contraintes

- Aucune nouvelle route. Lectures : `prive/service/gluetun`, `prive/serveur/freebox`. Écritures : `PUT disposition` (silence, apparence), déjà protégé par session, origine et CSRF.
- `textContent` seulement, jamais `innerHTML` ; aucune adresse IP rendue.
- L’inventaire des couleurs et rayons écrits en dur de `centre-controle.css` ne peut que baisser (`test/jetons.test.js`).
- La tuile Notifications reste jusqu’à la PR 2, qui la remplace par les gestes : la retirer avant laisserait les notifications sans accès.

## Points de vigilance

- Freebox injoignable ou module désactivé : le rond indique « Injoignable » ou disparaît, jamais un état faux.
- Débit absent ou nul : « — », pas « 0 o/s » inventé.
- Safari ne connaît pas `closedby` : repli par clic sur le fond.
- Écriture refusée (409, 403) : message sous la grille et tuile revenue à son état réel.
- Échelle de texte agrandie : les noms ne débordent pas (ellipse et nom complet dans `aria-label`).

## Tâches

### 1. Fonctions pures (tests d’abord) — `test/centre-controle.test.js`

- `resumeFreebox(carte)` → `{ etat: 'en-ligne'|'hors-ligne'|'inconnu', libelle, appareilsWifi: number|null, debit: number|null }` depuis `etatConnexion`, `complements.bornes[].total` et la mesure « Débit ↓ » (o/s).
- `debitOctets(o)` → « 2,8 Mo/s », « 82 Ko/s », « — ».
- `tuilesActives(moduleDisponible)` → liste ordonnée des clés de tuiles, Réseau seulement si `airvpn` ou `freebox` est disponible, et ses ronds filtrés.
- `etatTheme(disposition)` et `basculeTheme(apparence)` : `clair` ↔ `sombre` ; `automatique` passe à l’inverse de l’apparence affichée.
- Retirer `resumeServeur` et `debitLisible` (tuile Serveur retirée) et leurs tests.

### 2. Rendu et comportement — `web/public/centre-controle.js`, `web/public/main.js`

- Grille `.cc-grille` avec classes de taille `cc-2x1`, `cc-2x2` ; Réseau, Ne pas déranger, Thème, Réglages, Notifications.
- Repli de fermeture par clic sur le fond quand `closedBy` manque.
- `main.js` : retirer `lirePrivees`, `basculerPrivees`, passer `moduleDisponible`.
- Test source : pas d’`innerHTML`, pas de `prive/serveur/nexus`, pas de tuile `privees`.

### 3. Présentation — `web/public/centre-controle.css`

- Plein écran à partir de 761 px de large sur écran tactile (`(pointer: coarse)`) ; panneau sinon ; deux blocs à partir de 1100 px en plein écran.
- Jetons uniquement ; `node outils/inventaire-css.mjs --ecrire` après baisse.
- `overscroll-behavior: contain` sur le dialogue et son fond.

### 4. Vérification

- Suite Node : `sh /tmp/iportail-lourd.sh npm test -- --test-concurrency=4`.
- Recette Playwright (un seul navigateur) : iPad paysage et portrait, bureau, téléphone, clair et sombre, captures en artefact.
