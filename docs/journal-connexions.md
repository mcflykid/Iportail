# Journal des connexions

Le Journal se trouve dans **Réglages → Journal**. Il faut une session administrateur pour le consulter.

## Avant la refonte

L’onglet affichait le nombre de sessions administrateur ouvertes, trois filtres et une liste déroulante. Les filtres couvraient le type d’événement, une période de 24 heures à 30 jours et une recherche. Les détails d’une ligne donnaient le compte connu du portail, le point d’entrée, l’adresse IP, l’appareil et le navigateur estimés, et une localisation éventuelle. Le bouton de pagination ajoutait jusqu’à 50 lignes à la suite.

Le journal enregistrait les ouvertures de page, les connexions réussies, les refus, les tentatives limitées et les déconnexions. Des événements identiques reçus dans la même tranche de cinq secondes étaient regroupés. Le compteur reflète le nombre d’événements, qui peut dépasser le nombre de lignes.

## Lire le Journal

- **Surveillance** résume les réussites, les refus et les limitations des dernières 24 heures et des sept derniers jours. Le nombre d’adresses limitées compte les adresses distinctes ayant fait l’objet d’une limitation pendant la période. Une adresse peut avoir plusieurs tentatives et sa limitation peut déjà avoir expiré.
- **Dernière réussite** affiche la dernière connexion réussie de l’historique conservé, avec l’heure de Paris. Le nombre de sessions ouvertes est l’état actuel du serveur. **Session courante ouverte le** date la session utilisée pour consulter le Journal : une session conservée après un redémarrage ou une migration reste valide et ne crée pas de nouvelle réussite. Seule une connexion complète par mot de passe et second facteur ajoute une ligne « Connexion réussie ». Ces données restent visibles quand vous filtrez les événements.
- **Historique** affiche une page de trois lignes. Les commandes « Plus récents » et « Plus anciens » remplacent la page. Pour un événement donné, ouvrez la fiche pour voir la date exacte, la méthode de connexion, l’adresse et la provenance réseau.
- Le serveur reconnaît le tunnel Cloudflare à partir du relais explicitement autorisé. Une connexion directe peut être classée comme locale ou Internet d’après son adresse réseau. Les données géographiques éventuelles viennent des en-têtes bornés du tunnel autorisé. Aucun service externe de géolocalisation n’est appelé.

## Depuis votre dernière visite

Après une connexion réussie, on arrive sur l’accueil. Alors, comme à l’ouverture d’une session déjà active, une feuille **Depuis votre dernière visite** s’affiche si d’autres appareils ont laissé des traces depuis le dernier passage de cet appareil : connexions réussies, connexions refusées, tentatives limitées, tentatives d’effacement, altération ou saturation du journal. Chaque ligne donne la date, l’appareil estimé, le lieu approximatif, la méthode et le résultat. **Ouvrir le Journal** mène à Réglages → Journal. **J’ai vu** marque ces événements comme vus **pour cet appareil seulement**. Échap ferme la feuille sans rien marquer. Rien ne s’affiche s’il n’y a rien de nouveau. La feuille est toujours seule à l’écran : si une fenêtre, un menu ou l’édition de l’accueil est ouvert, elle attend leur fermeture.

Chaque navigateur reçoit, à sa première connexion réussie, un repère aléatoire : le cookie `iportail_repere` (`HttpOnly`, `SameSite=Strict`, réservé à `/admin/api`). Le journal n’en conserve qu’une empreinte. Les essais d’un appareil, fautes de frappe comprises, ne lui sont pas présentés comme nouveaux. Un intrus ne peut pas masquer la feuille du propriétaire, car il ne connaît pas son repère. Un appareil inconnu (navigateur neuf, fenêtre privée, cookies effacés) voit les 7 derniers jours.

## Alertes immédiates

En plus de la feuille de connexion, Iportail prévient **tout de suite** par le centre de notifications (et par Discord s’il est configuré) dans trois cas :

- **Connexion depuis un nouvel appareil** : une connexion administrateur réussie depuis un appareil ou un navigateur inconnu depuis 30 jours (fenêtre privée et cookies effacés compris). L’alerte donne l’appareil estimé, le lieu approximatif (ou « Réseau local »), la méthode et l’heure.
- **Échecs de connexion répétés** : 5 refus ou limitations en 10 minutes, toutes adresses confondues. Au plus une alerte par quart d’heure, avec le nombre d’échecs.
- **Alertes de sécurité réduites** : quand un enregistrement coupe les notifications, le Centre, les bannières, Discord, les alertes de sécurité ou active le mode silencieux. L’alerte part **avec les réglages encore en vigueur**, avant que le changement ne prenne effet, et une ligne « Alertes de sécurité réduites » entre dans le journal. Un intrus ne peut donc pas couper les alertes en silence.

Ces alertes appartiennent à la source et au thème **Sécurité** des réglages de notification : elles sont actives par défaut et se règlent comme les autres (Centre, bannière, Discord). Elles ne contiennent ni adresse IP ni nom de compte, et ne s’effacent pas à la main. La même règle vaut pour **toutes** les alertes envoyées hors du portail (Discord), y compris les alertes habituelles « Connexion réussie » ou « Connexion refusée » : seulement l’appareil estimé, le lieu approximatif et la méthode. L’adresse complète reste consultable dans le journal privé. Discord reçoit au plus une alerte par type et par minute ; le journal garde tout.

## Limitations et verrouillage

- **Par adresse** (ou par appareil de confiance), pour la connexion : 5 échecs en 15 minutes verrouillent la source, de plus en plus longtemps à chaque récidive (15 min, 30 min, 1 h… jusqu’à 24 h). Après 24 h sans échec, elle repart du premier palier. Ce verrou ne gêne que cette adresse.
- **Pour le compte** : 10 échecs en 15 minutes visant le nom d’administrateur, même répartis sur plusieurs adresses, protègent le compte 5 min, puis 10, 20, 40 et 60 minutes au plus. Un nom inconnu ne compte pas. Surveillance affiche alors « Compte protégé jusqu’à HH:MM ».
- **Le propriétaire garde toujours un moyen d’entrer** : un appareil de confiance (déjà connecté) et un code de secours échappent au verrou du compte et au plafond global. Un code de secours reste soumis au seul verrou de son adresse : aucun plafond global, qu’un tiers pourrait saturer pour bloquer le propriétaire. Leur entropie et leur usage unique bornent une recherche répartie. Tous les verrous se lèvent seuls avec le temps.
- Chaque verrou qui démarre ajoute une ligne « Tentative limitée » au journal et déclenche l’alerte de sécurité « Accès bloqué ». Le message de connexion indique l’attente en minutes.

## Conservation et effacement

Le journal conserve **7 jours** d’événements, puis la purge automatique retire les lignes plus anciennes au démarrage, à l’écriture et toutes les heures. **Personne ne peut l’effacer plus tôt** : aucun bouton, aucune route et aucun outil ne vide, ne purge, ne modifie ou ne raccourcit le journal, et aucun réglage ne réduit sa durée. Une requête d’écriture vers `/admin/api/prive/journal-connexions` reçoit 403 et laisse elle-même une ligne « Tentative d’effacement », avec ou sans session.

Chaque ouverture d’un lien de partage est notée comme une visite, avec l’entrée **Lien de partage** suivie d’un code de 8 caractères. Le même code s’affiche à côté du lien dans Fichiers → Partages : il permet de reconnaître le lien, mais pas de s’en servir. L’adresse du lien n’est jamais écrite dans le journal.

Les visites anonymes, les échecs de connexion et les tentatives d’effacement ont chacun un budget horaire (400, 200 et 100 lignes détaillées) : une rafale de l’un ne fait pas perdre le détail des autres. Au-delà, ils sont regroupés : une ligne par type et par tranche de 5 minutes, avec le nombre d’événements. Les connexions réussies, les déconnexions et les constats du journal (altération, saturation) restent toujours détaillés. Une tentative d’effacement, possible sans session, est un échec : au-delà de son budget elle est regroupée, mais toujours comptée et jamais évincée. Au-delà du plafond de sécurité (150 000 lignes), rien n’est supprimé : visites et échecs sont regroupés par heure et Surveillance affiche **Journal saturé**. Une rafale, même de 50 000 visites ou échecs, ne fait disparaître aucune connexion des 7 derniers jours.

## Intégrité

Chaque ligne contient l’empreinte HMAC de la précédente. La clé et l’ancrage (début et fin de la chaîne) sont rangés dans le coffre chiffré, hors de la base. Ils ne sont ni exportés ni importés avec le coffre. Une ligne modifiée, supprimée ou réordonnée directement dans le fichier, une fin de journal retirée ou un ancrage disparu sont détectés. Surveillance et la feuille de connexion affichent alors **Journal altéré** avec la première ligne suspecte, et un événement « Altération détectée » entre dans la chaîne. L’alerte reste visible tant que la rupture existe, et au moins 7 jours. La purge à 7 jours avance l’ancrage par glissement, en deux temps : une coupure de courant pendant la purge ne passe pas pour une altération.

Pour vérifier le journal sans le modifier, en lecture seule, depuis le conteneur :

```sh
docker compose exec -u 1000 portail node outils/verifier-journal.mjs verifier
```

Depuis un lancement Node local, exécutez `DATA_DIR=<volume> node outils/verifier-journal.mjs verifier` avec le même environnement que le serveur (`COFFRE_CLE_FICHIER` compris si la clé du coffre est montée à part).

Le code de sortie vaut 0 si le journal est intact, 2 s’il est altéré et 1 si la vérification est impossible. Toute autre action (`vider`, `purger`…) est refusée.

**Limites assumées.** Une personne qui contrôle tout le volume, coffre et clé du coffre compris, peut remettre une ancienne copie cohérente de l’ensemble. La restauration d’une sauvegarde (`outils/sauvegarde-volume.mjs restaurer`) exige un accès à l’hôte et une destination neuve ; elle ramène le journal de la sauvegarde. Les lignes antérieures au scellement initial (première ouverture après la mise à jour) sont scellées telles quelles.

## Accès et données

Les anciennes lignes restent lisibles. Leur méthode de connexion est indiquée comme non renseignée. Les agents utilisateurs bruts, mots de passe, codes, cookies et jetons ne figurent pas dans ce journal. Le rôle public seul ne crée pas de base du Journal et ne sert pas sa route.

Le compteur de sessions reste en consultation. L’écran ne propose pas d’export des adresses et comptes.

## Captures sur données fictives

| Format | Clair | Sombre |
| --- | --- | --- |
| Téléphone | [Avant](captures/journal/journal-avant-telephone-light.png) · [Après](captures/journal/journal-apres-telephone-light.png) | [Avant](captures/journal/journal-avant-telephone-dark.png) · [Après](captures/journal/journal-apres-telephone-dark.png) |
| Tablette | [Avant](captures/journal/journal-avant-tablette-light.png) · [Après](captures/journal/journal-apres-tablette-light.png) | [Avant](captures/journal/journal-avant-tablette-dark.png) · [Après](captures/journal/journal-apres-tablette-dark.png) |
| Bureau | [Avant](captures/journal/journal-avant-bureau-light.png) · [Après](captures/journal/journal-apres-bureau-light.png) | [Avant](captures/journal/journal-avant-bureau-dark.png) · [Après](captures/journal/journal-apres-bureau-dark.png) |
