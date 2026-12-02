# Notifications : stockage sur 7 jours (PR 1) — plan

> **Pour les agents :** exécution native dans la session (superpowers:executing-plans), cases `- [ ]`.

**But :** l’historique des notifications garde tout pendant 7 jours exactement. Les alertes de sécurité ne s’effacent pas à la main, et une route donne le nombre de non lues sans contenu.

**Architecture :** tout passe par `creerCentreNotifications` (`server/supervision/centre-notifications.js`). Les appelants enregistrent toujours l’entrée, avec `masquee` quand `entreeAuCentre(choix)` est faux. La lecture du volet exclut les entrées masquées. La purge existante du relevé (`stockage.purger`) applique les 7 jours.

**Pile :** Node 24, `node:sqlite`, `node:test`.

**Conception :** `docs/superpowers/specs/2026-12-01-app-notifications-design.md` (décisions 1, 2, 3 et 7).

## Contraintes

- Rétention : `7 * 86_400_000` ms ; une entrée dont `date <= maintenant - RETENTION` est supprimée.
- Plafond disque : 10 000 lignes (déclencheur), au lieu de 200.
- Types de sécurité non effaçables : `SOURCES_NOTIFICATIONS.securite.types`.
- Route `GET /admin/api/prive/notifications/non-lues` → `{ "nonLues": <entier> }`, session réelle, `Cache-Control: no-store`, 404 en rôle public, 405 hors GET.
- Données fictives uniquement (adresses de documentation).

## Points de relecture

- Base existante sans colonne `masquee` : la migration ajoute la colonne, `DEFAULT 0`, sans perte.
- « Tout effacer » (`effacer(id)` : id ≤ n) garde les alertes de sécurité.
- Le volet et ses pastilles ne montrent jamais une entrée masquée.
- Le compte suit la même règle que le volet : `centre !== false && !lu` après `presenterNotifications`.
- Une notification sous le seuil de gravité d’une source est masquée, pas perdue.

---

### Tâche 1 : dépôt du centre (rétention, plafond, masquées, sécurité)

**Fichiers :** modifier `server/supervision/centre-notifications.js` (`RETENTION`, `creerCentreNotifications`) ; test `test/notifications-historique.test.js`.

**Interfaces produites :** `ajouter({ …, masquee = false })` ; `lire(date)` (non masquées, 200 au plus) ; `effacer(id)`, `effacerSelection(ids)` épargnent la sécurité ; constantes exportées `RETENTION_CENTRE`, `PLAFOND_CENTRE`.

- [ ] Tests qui échouent : purge à 7 j pile (`lire(d + RETENTION_CENTRE - 1)` garde, `lire(d + RETENTION_CENTRE)` vide) ; 250 ajouts → toutes les lignes en base ; `masquee: true` absente de `lire` mais présente en base ; `effacer` et `effacerSelection` gardent `refus` ; migration d’une table sans `masquee`.
- [ ] Les lancer : échec attendu.
- [ ] Implémenter : colonne `masquee INTEGER NOT NULL DEFAULT 0` + migration `ALTER TABLE`, déclencheur `OFFSET 10000` (recréé : `DROP TRIGGER IF EXISTS` puis `CREATE`), `WHERE masquee=0` sur la liste, `AND type NOT IN (SELECT value FROM json_each(?))` sur les effacements.
- [ ] Les lancer : succès ; adapter `test/centre-notifications.test.js` (attente de 200 lignes, puis 31 jours).
- [ ] Commit `feat(notifications): conserve 7 jours et protège les alertes de sécurité`.

### Tâche 2 : les appelants enregistrent tout

**Fichiers :** `server/index.js:109-113`, `server/supervision/services.js:223-228`, `server/supervision/vigilance.js:19-23`, `server/supervision/index.js` (bilan manuel et `notifier`), `server/supervision/aidot.js` (sans notifieur : inchangé), `server/notifications.js` (`notifierConnexion`) ; test `test/notifications-historique.test.js`.

- [ ] Test qui échoue : réglage `applications.synology.autoriser = false`, relevé de supervision avec alerte Synology (cycle existant de `test/centre-notifications.test.js`), puis la base contient l’entrée avec `masquee = 1` et `lireCentre().entrees` ne la contient pas.
- [ ] Implémenter : remplacer `if (entreeAuCentre(choix)) centre.ajouter(x)` par `centre.ajouter({ ...x, masquee: !entreeAuCentre(choix) })`. Dans `notifierConnexion`, garder la limite d’une minute pour `refus` et `blocage`.
- [ ] Tests ciblés verts, puis commit `feat(notifications): garde dans l’historique les notifications coupées`.

### Tâche 3 : route du compte

**Fichiers :** `server/notifications.js` (`compterNonLues()`), `server/index.js` (route et liste `sessionObligatoire` ligne 751) ; test `test/notifications-historique.test.js`.

- [ ] Test qui échoue : rôle public → 404 ; sans session → 401 + no-store ; avec session → `{ nonLues: 1 }` (2 entrées dont 1 lue, 1 masquée) et rien d’autre (`Object.keys` = `['nonLues']`) ; POST → 405.
- [ ] Implémenter `compterNonLues(): number` = nombre d’entrées de `lireCentre().entrees` avec `centre !== false && !lu`.
- [ ] Tests verts, commit `feat(notifications): compte des non lues sans contenu`.

### Tâche 4 : vérification et PR

- [ ] `sh /tmp/iportail-lourd.sh node --test --test-concurrency=4` : suite complète verte.
- [ ] Issue, PR « Corrige #N », relecture native, puis DeepSeek (iportail-48).
