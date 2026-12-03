# Journal des connexions inaltérable — plan d’implémentation

> **Pour les agents :** exécution native (superpowers:executing-plans), sans sous-agents. Les étapes suivent le format `- [ ]`.

**But :** rendre le journal des connexions non effaçable, chaîné, conservé 7 jours, et signaler les nouveautés à la connexion.

**Architecture :** la chaîne HMAC est ajoutée dans `server/prive/journal-connexions.js`. Sa clé et son ancrage glissant passent par un accès interne du coffre. Les routes se trouvent dans `server/index.js`. Le module navigateur `web/admin/nouveautes-connexion.js` est chargé après connexion.

**Pile :** Node ≥ 22.13 (`node:sqlite`, `node:crypto`), JS navigateur natif et `<dialog>`.

**Spécification :** `docs/superpowers/specs/2026-12-01-journal-inalterable-design.md`

## Contraintes globales

- Rétention : `7 * 86_400_000` ms. Budgets par heure : 400 visites et 200 échecs détaillés, puis regroupement par tranche de 5 minutes. Plafond : 150 000 lignes, sans suppression (regroupement horaire et événement `saturation`).
- Données fictives seulement : IP 192.0.2.x, 198.51.100.x, 203.0.113.x ou 10.20.30.x. Jamais le plan du réseau réel.
- Aucun secret, jeton ou cookie dans les réponses, les journaux ou les tests.
- Les écritures authentifiées exigent une vraie session, l’origine exacte et `X-CSRF`.
- Les tâches lourdes passent par `sh /tmp/iportail-lourd.sh <commande>`.

## Points de vigilance

1. Une écriture du coffre en échec après une validation SQLite ne doit pas déclencher l’alerte. Test : `ancrage en retard accepté`.
2. Un regroupement « débordement » ne doit jamais masquer la première connexion d’une tranche. Test : `budget : la connexion garde son contexte`.
3. Une horloge qui recule ne doit pas retirer de lignes de moins de 7 jours. Test : `purge par préfixe`.
4. Le refus d’effacement passe avant le contrôle d’origine et de session. Test : DELETE sans session puis avec session, journalisés tous les deux.
5. Le bouton « J’ai vu » d’un intrus ne fait pas avancer le repère du propriétaire. Test : `repère par appareil`.

---

### Tâche 1 : chaîne, ancrage, rétention et budget (serveur)

**Fichiers :** modifier `server/prive/journal-connexions.js` et `server/prive/coffre.js`. Tester dans `test/journal-connexions.test.js` et `test/journal-chaine.test.js` (nouveau).

**Interfaces :**
- `creerJournalConnexions(fichier, { horloge, intervallePurge, ancre })`. Ici, `ancre = { lire(): string|undefined, ecrire(texte: string): void }`. Par défaut, le magasin est un fichier voisin `<fichier>.ancre`, en mode 0600 et réservé aux tests et outils.
- Méthodes : `noter(type, contexte, compte, entree, methode, repere)`, `lire({ jours ∈ {1,7}, … })`, puis `{ …, integrite, duree: 7, maximum: 150000 }`. Ajouter aussi `verifier() → { etat: 'intact'|'altere', ruptures: [{ id, nature }], verifieeLe, saturation?: { date, entree } }` et `nouveautes(repere, { limite = 20 })`.
- Ajouter `marquerVu(repere, id)` et `fermer()`.
- Types ajoutés à `EVENEMENTS` : `effacement`, `alteration` et `saturation`.
- Coffre : `coffre.journalConnexions = { lire(), ecrire(texte) }` utilise la valeur interne `JOURNAL_CONNEXIONS_CHAINE`, limitée à 4096. Elle est exclue de `lire`, `noms`, `existe` et `nomValide`.

- [ ] Écrire les tests qui doivent échouer :
  - ligne modifiée → `altere` / `modifiee` ;
  - ligne supprimée au milieu → `manquante` ;
  - lignes échangées → altéré ;
  - dernière ligne supprimée → `fin` ;
  - ancrage absent → `ancrage` ;
  - un événement `alteration` est ajouté une seule fois ;
  - une ligne de 7 j + 1 ms est purgée, une ligne de 7 j − 1 min est gardée ;
  - après la purge, la base glisse et l’état reste `intact` ;
  - la migration d’une ancienne base de 6 000 lignes sur 10 jours garde toutes les lignes de moins de 7 jours ;
  - 5 001 visites n’effacent pas une connexion ;
  - budget : la connexion garde son contexte ;
  - un ancrage en retard est accepté ;
  - l’API ne propose plus 30 jours.
- [ ] Vérifier l’échec avec `node --test test/journal-chaine.test.js`.
- [ ] Implémenter.
- [ ] Relancer les deux fichiers de test et obtenir un succès.
- [ ] Commit : `feat(journal): chaîne HMAC, ancrage glissant et rétention de 7 jours`.

### Tâche 2 : routes (refus journalisé, nouveautés, repère)

**Fichiers :** modifier `server/index.js`. Tester dans `test/journal-chaine-routes.test.js`.

**Interfaces :**
- Refus : `^/admin/api/prive/journal-connexions(?:/|$)` avec une méthode autre que GET ou HEAD. La requête est notée sous `effacement`, puis le serveur renvoie 403 `{ erreur: 'Le journal des connexions ne peut pas être modifié.' }`. Ce contrôle passe avant le contrôle d’origine.
- Cookie `iportail_repere` : 64 caractères hexadécimaux, posé à la connexion réussie s’il est absent. Le repère stocké vaut `HMAC(clé, id)`, tronqué à 16 caractères hexadécimaux, et la clé vient de l’ancre.
- `GET /admin/api/prive/securite/nouveautes` exige une vraie session et renvoie `{ appareilConnu, depuis, lignes, totaux, dernierId, integrite }`.
- `POST /admin/api/prive/securite/nouveautes/vu { id }` exige une session et le CSRF, et renvoie `{ ok: true }`.

- [ ] Écrire les tests qui doivent échouer :
  - DELETE, POST et PUT sont refusés en 403, avec ou sans session, et chaque tentative est ajoutée au journal ;
  - la feuille est vide après « J’ai vu » ;
  - une connexion depuis un autre appareil apparaît ;
  - les événements de l’appareil courant sont exclus ;
  - le « vu » d’un intrus n’avance pas le repère du propriétaire ;
  - `vu` sans CSRF renvoie 403 ;
  - `nouveautes` sans session renvoie 401 ;
  - le rôle public renvoie 404.
- [ ] Implémenter, faire passer les tests, puis commit : `feat(journal): refus journalisé des effacements et nouveautés par appareil`.

### Tâche 3 : outil en ligne de commande en lecture seule

**Fichiers :** créer `outils/verifier-journal.mjs`. Tester dans `test/journal-chaine-outil.test.js`.

- [ ] Tests :
  - `verifier` affiche `intact` et sort avec le code 0 ;
  - une base altérée sort avec le code 2 ;
  - `vider`, `purger` et `supprimer` sortent avec le code 1 et laissent l’empreinte du fichier inchangée ;
  - aucun outil de `outils/` ne contient `DELETE FROM connexions`.
- [ ] Implémenter, faire passer les tests, puis commit : `feat(outils): vérification du journal en lecture seule`.

### Tâche 4 : interface

**Fichiers :** modifier `web/admin/journal-connexions.js`, `web/public/connexion.js`, `web/public/main.js` (reprise de session) et le CSS d’administration. Créer `web/admin/nouveautes-connexion.js`. Tester dans `test/journal-nouveautes-rendu.mjs` (recette Playwright).

- [ ] Journal : période 24 h ou 7 jours. Pied : « Heure de Paris. Conservé 7 jours, sans effacement possible. Les appareils sont estimés. » Afficher la rangée d’alerte « Journal altéré » ou « Journal saturé », la ligne « Intégrité vérifiée » et les trois nouveaux types.
- [ ] La feuille utilise `<dialog>`, un titre « Depuis votre dernière visite » et au plus 20 lignes (date, appareil, lieu, méthode, résultat). Elle propose « Ouvrir le Journal » et « J’ai vu », restitue le focus et ne demande pas de défilement sur iPad ni sur bureau.
- [ ] Recette : téléphone, tablette et bureau, en clair et en sombre. Vérifier que la feuille est présente ou absente selon le cas, puis passer impeccable (audit et polish).
- [ ] Commit : `feat(journal): feuille « Depuis votre dernière visite » et alerte d’altération`.

### Tâche 5 : documentation et vérification

- [ ] Mettre à jour `docs/journal-connexions.md` (conservation, chaîne, limites, outil).
- [ ] Lancer `sh /tmp/iportail-lourd.sh npm test` et vérifier la sortie verte.
- [ ] Ouvrir la PR (« Corrige #504 »), demander la relecture native, puis la relecture DeepSeek par iportail-48.
