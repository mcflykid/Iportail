# Notifications : module privé et API de l’historique (PR 2a) — plan

> **Pour les agents :** exécution native dans la session (superpowers:executing-plans), cases `- [ ]`.

**But :** créer le module privé `notifications`, qui sert l’historique de 7 jours, marque comme lu, efface les notifications ordinaires et met une source en pause. Chaque entrée indique son sort sur Discord. L’interface arrive dans la PR 2b.

**Architecture :** le cœur (`server/notifications.js`, `server/supervision/centre-notifications.js`) garde les données et la règle d’acheminement. Le module (`modules/notifications/module.mjs`) n’est qu’une couche HTTP validée, branchée comme AirVPN par `server/prive/modules.js`. Les pauses vivent dans la base de supervision (table `pauses_notifications`) avec un reflet en mémoire. L’acheminement retire le salon Discord d’une source en pause.

**Conception :** `docs/superpowers/specs/2026-12-01-app-notifications-design.md` (décisions 2, 3 et 4). S’appuie sur la PR #526.

## Contraintes

- Routes du module : `GET /admin/api/prive/notifications/historique` ; `POST …/historique/lire` et `POST …/historique/effacer` (`{ ids }`, 1 à 500 entiers positifs) ; `PUT /admin/api/prive/notifications/pauses` (`{ source, duree }`) ; `DELETE /admin/api/prive/notifications/pauses/<source>`. Session, origine et CSRF sont imposés par le routeur des modules.
- Durées : `30min`, `1h`, `4h`, `8h` (jusqu’à la prochaine 8 h, heure de Paris) ; échéance ≤ 24 h. La source `securite` est refusée (400).
- Sort Discord stocké : un alias validé (`ALIAS_SUPERVISION`), ou `pause`, `silence`, `aucun`. Jamais d’adresse de webhook.
- `proprietaireRoute` rattache ces routes au module : 404 si `MODULES_DESACTIVES=notifications`.
- Réponses `Cache-Control: private, no-store`.

## Points de relecture

- Un identifiant inconnu ou déjà purgé dans `ids` ne provoque pas d’erreur (200, sans effet).
- Une pause expirée n’a plus d’effet, même sans nettoyage ; elle disparaît de la réponse.
- Une pause survit à un redémarrage (lue dans la base).
- L’historique inclut les entrées masquées (`masquee: true`) et la sécurité (`securite: true`).
- Le rôle public ne charge pas le module (404).

---

### Tâche 1 : dépôt (sort Discord, historique complet, lecture groupée)

**Fichiers :** `server/supervision/centre-notifications.js` ; test `test/notifications-api.test.js`.

**Produit :** colonne `discord TEXT` ; `ajouter({ …, discord })` ; `noterDiscord(type, date, sort)` (remplit les lignes `discord IS NULL` du même type et de la même date) ; `historique(date)` (toutes les entrées, masquées comprises, plus récentes d’abord, avec `masquee`, `discord`, `source`, `securite`) ; `marquerSelection(ids)`. `choixNotification` expose `silence`.

- [ ] Tests qui échouent, puis implémentation, tests verts, commit.

### Tâche 2 : pauses et acheminement

**Fichiers :** `server/notifications.js` ; test `test/notifications-api.test.js`.

**Produit :** `supervision.pauses()` → `[{ source, jusqua }]` ; `mettreEnPause(source, duree)` → `{ jusqua }` ou `null` (refus) ; `reprendre(source)`. L’acheminement renvoie `alias: null, pause: true` pour une source en pause. `noterDiscord` enregistre le sort (alias ou raison). `lireHistorique()`, `marquerLues(ids)`, `effacerHistorique(ids)`.

- [ ] Test : pause `1h` sur `serveur` → l’acheminement de `raid` n’a plus de salon, `refus` garde le sien ; après 1 h, le salon revient ; `securite` est refusée ; `8h` à 23:00 → 8:00 le lendemain ; la pause survit à la recréation du cycle.
- [ ] Implémentation, tests verts, commit.

### Tâche 3 : module HTTP

**Fichiers :** créer `modules/notifications/manifest.json`, `modules/notifications/module.mjs`, `modules/notifications/tests/api.test.js` ; modifier `server/prive/modules.js` (injection `notifications`), `server/index.js` (objet fourni), `docs/matrice-competences.md`, `test/modules-natifs.test.js` (`ROUTES`).

- [ ] Tests : 401 sans session, 404 en public et avec `MODULES_DESACTIVES=notifications`, 403 sans CSRF, 400 sur `ids` invalides ou source `securite`, 200 et contenu attendu sinon.
- [ ] Implémentation, tests verts, suite complète (`--test-concurrency=4`, file), commit, PR.
