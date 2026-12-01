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

## Conservation et accès

La base locale `journal-connexions.sqlite` conserve au maximum 5 000 lignes. Les lignes de plus de 30 jours sont retirées à la lecture, à l’écriture, au démarrage puis toutes les heures pendant que le serveur tourne. Les événements du journal arrivent en base par lots d’environ cinq secondes. Le bilan décrit les données encore présentes et peut donc être incomplet si le plafond de lignes est atteint.

Les anciennes lignes restent lisibles. Leur méthode de connexion est indiquée comme non renseignée. Les agents utilisateurs bruts, mots de passe, codes, cookies et jetons ne figurent pas dans ce journal. Le rôle public seul ne crée pas de base du Journal et ne sert pas sa route.

Le compteur de sessions reste en consultation. La gestion des sessions et l’historique système relèvent des contrôles de sécurité du portail. L’écran ne propose pas d’export des adresses et comptes.

## Captures sur données fictives

| Format | Clair | Sombre |
| --- | --- | --- |
| Téléphone | [Avant](captures/journal/journal-avant-telephone-light.png) · [Après](captures/journal/journal-apres-telephone-light.png) | [Avant](captures/journal/journal-avant-telephone-dark.png) · [Après](captures/journal/journal-apres-telephone-dark.png) |
| Tablette | [Avant](captures/journal/journal-avant-tablette-light.png) · [Après](captures/journal/journal-apres-tablette-light.png) | [Avant](captures/journal/journal-avant-tablette-dark.png) · [Après](captures/journal/journal-apres-tablette-dark.png) |
| Bureau | [Avant](captures/journal/journal-avant-bureau-light.png) · [Après](captures/journal/journal-apres-bureau-light.png) | [Avant](captures/journal/journal-avant-bureau-dark.png) · [Après](captures/journal/journal-apres-bureau-dark.png) |
