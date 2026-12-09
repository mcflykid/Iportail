# Module PlayStation

Ce module optionnel lit le profil, le résumé des trophées et la présence du compte connecté. Il appelle uniquement l’interface publique de PSNAWP (`PSNAWP(npsso).me()`, `profile()`, `trophy_summary()`, `get_presence()`). Le jeton NPSSO reste côté serveur et n’est pas passé sur la ligne de commande ni inclus dans la sortie JSON.

L’adaptateur OAuth natif du portail reste prioritaire si `PSN_CLIENT_ID` et `PSN_CLIENT_SECRET` sont configurés. Sinon, le module PSNAWP est activé par `PSN_NPSSO` seul.

La dépendance `psnawp==3.1.0` suit la version 3.0.3 utilisée par l’atelier Home Assistant observé pour cette migration. PSNAWP est un wrapper non officiel fondé sur une API reverse-engineered; Sony peut le modifier ou le bloquer. La bibliothèque impose une limite de débit interne, et ses méthodes peuvent être limitées par la confidentialité du profil. Aucun appel ne permet de garantir que les données resteront disponibles.

PSNAWP, par Yoshikage Kira, est distribué sous licence MIT. Le texte de licence est conservé dans [`LICENSE-PSNAWP`](LICENSE-PSNAWP); code source et documentation : https://github.com/isFakeAccount/psnawp et https://psnawp.readthedocs.io/.

Pour retirer cette fonctionnalité, supprimer le dossier `modules/playstation`, `server/prive/sources/playstation-psnawp.js` et les quelques raccordements PlayStation correspondants du lecteur privé.

## Image candidate

Construire l’image depuis la racine du dépôt avec Docker et un accès réseau à PyPI. L’installateur vérifie à la construction que PSNAWP 3.1.0 est importable. Aucun jeton n’est nécessaire pendant la construction; au démarrage, `PSN_NPSSO` doit déjà être fourni au processus du portail par le coffre privé. Une recette candidate peut donc vérifier le build sans appeler Sony. Un essai réel du profil nécessite ensuite un NPSSO valide, fourni au runtime dans le coffre, et doit être fait sans inscrire le secret dans les arguments, logs ou fichiers du dépôt.
