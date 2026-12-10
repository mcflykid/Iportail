# Règles de sécurité

Résumé et autres règles : [AGENTS.md](../../AGENTS.md).

## Sécurité

- Garder le rôle public en lecture seule, sans charger de `module.mjs` et sans route privée. Tester les routes, les ressources et les projections publiques avec et sans session.
- Exiger une vraie session pour les opérations sensibles. Toute écriture authentifiée exige une méthode dédiée, le contrôle d’origine et un jeton CSRF. Les modes d’essai sans mot de passe sont réservés au poste de développement sur boucle locale. Un réglage local ne délivre aucun jeton de session.
- Déployer l’administration en HTTPS avec un cookie Secure, une liste d’hôtes explicite et un proxy de confiance isolé. Vérifier la double authentification. Conserver la CSP stricte et les réponses privées hors cache.
- Traiter en données non fiables les entrées HTTP, les noms et textes d’appareils, les réponses réseau et les fichiers. Utiliser des nœuds texte pour le rendu. Borner la taille, le temps, la concurrence et le coût disque. Confiner les fichiers à un volume dédié et contrôler tous les composants du chemin, liens inclus.
- Pour chaque requête sortante, valider le protocole, l’origine et les adresses résolues selon le service. Connecter l’adresse vérifiée et contrôler chaque redirection. Vérifier TLS. Réserver les destinations LAN aux intégrations prévues et limiter les identifiants au service qui les utilise.
- Conserver clés, journaux et données d’exécution hors du dépôt et du contexte Docker. Utiliser des droits 0700 pour les répertoires sensibles et 0600 pour leurs fichiers. Protéger les révélations et exports de secrets et exclure les valeurs des journaux, erreurs, URL et captures.
- Exécuter le conteneur sans privilèges, avec les montages et capacités nécessaires au seul service. Utiliser un proxy Docker indépendant qui limite méthodes et routes. Lancer les sous-processus avec un exécutable désigné, des arguments séparés et un environnement réduit.
- Épingler les images et vérifier les empreintes des téléchargements de construction. Verrouiller les dépendances directes et transitives. Tester en local avec des données fictives les refus de session, d’origine, de destination et de chemin concernés par chaque changement.
