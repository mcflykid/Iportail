# Journal des connexions inaltérable — conception

## Intention

Exigence du propriétaire : « le journal ne doit pas être effaçable par l’admin : si quelqu’un arrive à se connecter en admin et que ce n’est pas moi, je le verrai à ma connexion sur Iportail. Le journal de connexion doit conserver 1 semaine de données. »

Un intrus qui obtient une session administrateur ne doit pas pouvoir effacer sa trace. Celui qui modifie directement le fichier doit être repéré. Le propriétaire doit voir, à sa prochaine visite, ce qui s’est passé depuis la précédente.

## Inventaire de départ

- Aucune route ni aucun bouton ne supprime d’entrées. La route `GET /admin/api/prive/journal-connexions` est la seule. Les autres méthodes répondent 405 sans laisser de trace.
- La purge garde au plus **5 000 lignes** sur **30 jours**. Les ouvertures de page anonymes alimentent aussi le journal. Un inconnu peut donc saturer le plafond et chasser les connexions récentes, sans session.
- Le fichier SQLite peut être modifié sans que rien ne le signale.
- La restauration d’une sauvegarde (`outils/sauvegarde-volume.mjs restaurer`) exige une destination neuve et un accès à l’hôte. La migration copie le journal sans perte. L’export et l’import du coffre ne touchent pas au journal.

## Objectifs

1. Aucune route, aucun bouton, aucun réglage et aucun outil en ligne de commande ne supprime, ne vide, ne modifie ni ne raccourcit le journal. Toute écriture visant `/admin/api/prive/journal-connexions` est refusée (403). La tentative est elle-même journalisée, avec ou sans session.
2. Chaque ligne est chaînée par une empreinte HMAC. Une ligne modifiée, supprimée ou réordonnée est détectée et signalée en évidence dans Surveillance et à la connexion.
3. La rétention est de **7 jours exactement**, sans plafond de lignes saturable. Un plafond de sécurité existe. Il ne coupe jamais sous 7 jours sans le signaler.
4. Après une connexion, ou à l’ouverture d’une session existante, une feuille « Depuis votre dernière visite » liste les connexions et tentatives venues d’autres appareils. Rien ne s’affiche s’il n’y a rien de nouveau.

## Non-objectifs et limites assumées

- Un attaquant qui contrôle tout le volume (fichier, coffre et clé du coffre) peut revenir en arrière en restaurant d’anciennes copies cohérentes de l’ensemble. Il faudrait un stockage externe à écriture unique pour l’empêcher. Ce cas est documenté, pas traité.
- Les lignes antérieures à la migration sont scellées telles quelles. Une altération antérieure au scellement reste indétectable.
- Pas d’export du journal, comme aujourd’hui.

## Approches envisagées

1. **Chaîne HMAC dans la base, ancrage glissant dans le coffre (retenue).** Chaque ligne porte `precedente` et `empreinte = HMAC(clé, precedente ‖ champs de la ligne, identifiant compris)`. La clé et l’ancrage (`base`, `premierId`, `dernierId`, `derniere`) sont rangés dans le coffre chiffré et authentifié (AES-GCM). Sans la clé du coffre, on ne peut ni recalculer la chaîne ni falsifier l’ancrage. La purge avance la base de l’ancrage : c’est l’ancrage glissant.
2. Chaîne SHA-256 simple avec ancrage dans un fichier voisin. C’est plus simple, mais quelqu’un qui a accès aux fichiers peut recalculer toute la chaîne et réécrire l’ancre. Écartée.
3. Journal en fichier « append-only » avec attribut système (`chattr +a`). Le conteneur s’exécute sans privilèges et le volume peut être un partage réseau. Écartée.

## Conception

### Chaîne et ancrage

- Nouvelles colonnes : `precedente BLOB`, `empreinte BLOB`, `repere TEXT NOT NULL DEFAULT ''`.
- L’empreinte est un HMAC-SHA256 du JSON canonique `[id, date, evenement, ip, appareil, navigateur, systeme, origine, pays, ville, region, compte, entree, nombre, methode, repere]`, préfixé par `precedente`.
- La clé de 32 octets et l’ancrage sont stockés dans une valeur interne du coffre, `JOURNAL_CONNEXIONS_CHAINE`. Elle n’est ni listée, ni exportée, ni importable, ni lisible par les autres accesseurs internes. Hors serveur (tests, outil), un magasin équivalent peut être injecté.
- L’ancrage est réécrit dans le coffre après chaque lot validé. Si l’écriture du coffre échoue, l’ancrage reste en retard. Les lignes suivantes sont alors acceptées si elles prolongent correctement la chaîne depuis cet ancrage, car elles ne peuvent pas être forgées sans la clé.
- La vérification relit toutes les lignes par identifiant croissant :
  - `modifiee` : l’empreinte recalculée diffère de l’empreinte stockée. Cela couvre aussi une ligne réordonnée, car l’identifiant entre dans le HMAC.
  - `manquante` : `precedente` ne correspond pas à l’empreinte de la ligne précédente ou à la base de l’ancrage. Des lignes ont été retirées.
  - `fin` : la dernière ligne ancrée a disparu ou a changé. Les lignes les plus récentes ont été retirées.
  - `ancrage` : la chaîne existe mais l’ancrage ou la clé est introuvable.
- La vérification a lieu au démarrage, toutes les heures, avant chaque purge, à chaque lecture du Journal (au plus une fois par minute, ou plus tôt si `PRAGMA data_version` signale une écriture extérieure) et pour la feuille de connexion.
- À la première détection d’une rupture, un événement `alteration` est ajouté à la chaîne. Il conserve la nature et le numéro de ligne, sans aucune donnée personnelle. Sa signature est mémorisée dans l’ancrage pour ne pas le répéter. L’alerte « Journal altéré » reste affichée tant qu’une rupture subsiste ou qu’un événement `alteration` date de moins de 7 jours.

### Rétention et plafond

- La purge supprime seulement un **préfixe** : `id < min(id des lignes de moins de 7 jours)`. Une ligne de moins de 7 jours n’est jamais retirée par l’âge. La lecture filtre `date >= maintenant − 7 j`.
- **Budgets séparés** (complément de l’orchestrateur) : les visites anonymes disposent de 400 lignes détaillées par heure, les échecs de connexion (`refus`, `blocage`) de 200 et les tentatives d’effacement (`effacement`, possibles sans session) de 100, chacun séparément (retour de la relecture DeepSeek). Au-delà, un même type ne crée plus qu’une ligne par tranche de 5 minutes, qui garde le contexte du premier événement et compte les suivants. Les connexions réussies, les déconnexions et les constats du journal ne sont **jamais** regroupés : leur volume est borné par l’authentification. Au pire, on obtient environ 110 000 lignes en 7 jours, hors connexions.
- **Plafond de sécurité sans suppression** : 150 000 lignes. Au-delà, rien n’est supprimé. Les visites et les échecs ne forment plus qu’une ligne par type et par heure. Un événement `saturation`, ajouté au plus une fois par heure, affiche « Journal saturé » dans Surveillance et dans la feuille. Un événement de sécurité ne peut donc jamais être évincé avant 7 jours. Le test de saturation le vérifie : 50 000 visites et 50 000 échecs n’effacent aucune connexion.
- La période « 30 jours » disparaît de l’API (400) et de l’interface.

### Refus d’effacement

- Toute requête `POST`, `PUT`, `PATCH` ou `DELETE` (ou autre méthode que `GET` ou `HEAD`) vers `/admin/api/prive/journal-connexions` et ses sous-chemins est traitée avant le contrôle de session. Elle est journalisée sous le type `effacement`, avec compte si une vraie session existe, puis refusée en **403** avec « Le journal des connexions ne peut pas être modifié. ». Le budget horaire borne les rafales.
- Outil `outils/verifier-journal.mjs` en lecture seule : `verifier` ouvre la base en lecture seule, lit l’ancrage par le coffre et affiche « intact » ou les ruptures. Toute autre action (`vider`, `purger`, `supprimer`…) est refusée, sans ouvrir la base en écriture.

### Repère de l’appareil et feuille « Depuis votre dernière visite »

- Le cookie `iportail_repere` contient 32 octets aléatoires. Il est `HttpOnly`, `SameSite=Strict`, `Secure` en HTTPS, avec `Path=/admin/api` et une durée de 400 jours. Il est posé à la première connexion réussie s’il est absent ou invalide (un essai refusé ne reçoit jamais de cookie). Ensuite, les fautes de frappe de cet appareil ne lui sont pas présentées comme venues d’ailleurs. Le serveur ne conserve qu’un HMAC tronqué (`repere`, 16 caractères hexadécimaux) dans les lignes concernées et dans la table `reperes (cle, dernier_id, date)`, bornée à 64 appareils.
- `GET /admin/api/prive/securite/nouveautes` exige une vraie session. Il renvoie les événements notables (`connexion`, `refus`, `blocage`, `effacement`, `alteration`, `saturation`) plus récents que le repère de cet appareil, en excluant ceux de cet appareil. Un appareil inconnu reçoit les 7 derniers jours, signalés comme tels. La réponse contient aussi l’état d’intégrité, au plus 20 lignes détaillées et les totaux.
- `POST /admin/api/prive/securite/nouveautes/vu` exige une session, l’origine exacte et le jeton CSRF. Il avance **uniquement** le repère de cet appareil jusqu’à l’identifiant reçu, borné au maximum réel. Un intrus ne peut donc pas masquer la feuille du propriétaire, dont il ne connaît pas le cookie.
- Interface : après une connexion réussie (`demanderConnexion`) et à la reprise d’une session existante, le portail charge `/admin/app/nouveautes-connexion.js`. Ce module ouvre une feuille modale native `<dialog>` seulement s’il y a du nouveau ou une altération. Chaque ligne indique la date, l’appareil estimé, le lieu approximatif, la méthode et la réussite ou l’échec. La feuille propose « Ouvrir le Journal » et « J’ai vu ». Le bouton « J’ai vu » appelle `vu`. Une fermeture par Échap ne marque rien comme vu.

### Interface Réglages > Journal

- Période : 24 heures ou 7 jours.
- Pied : « Heure de Paris. Conservé 7 jours, sans effacement possible. Les appareils sont estimés. »
- En tête de Surveillance, une rangée d’alerte « Journal altéré » ou « Journal saturé » s’affiche si nécessaire, avec la nature et le numéro de ligne.
- Une ligne « Intégrité vérifiée » indique l’heure de la dernière vérification.
- Nouveaux libellés d’événements : « Tentative d’effacement », « Altération détectée » et « Journal saturé ».

### Migration

À l’ouverture d’une ancienne base sans colonnes de chaîne, le serveur ajoute les colonnes. Il purge ensuite le préfixe de plus de 7 jours, scelle toutes les lignes restantes depuis la base `genese` (32 octets nuls) et écrit l’ancrage. Les lignes des 7 derniers jours sont toutes conservées. Le plafond de 5 000 lignes ne s’applique plus.

## Laissé au constructeur

Noms internes, découpage des fonctions, détails CSS dans le respect de la DA iPad (`docs/direction-artistique.md`) et absence de défilement sur iPad et bureau.
