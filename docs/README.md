# Documentation d’Iportail

Index des documents, classés par thème. Les règles d’architecture, de données et de sécurité sont résumées dans [AGENTS.md](../AGENTS.md) et détaillées dans `regles/` ([apps](regles/apps.md), [code](regles/code.md), [interface](regles/interface.md), [sécurité](regles/securite.md)) ; la sécurité et la contribution à la racine : [SECURITY.md](../SECURITY.md), [CONTRIBUTING.md](../CONTRIBUTING.md).

## Installation et exploitation

- [installation.md](installation.md) : installer une image publiée et démarrer le portail.
- [debutant.md](debutant.md) : guide pas à pas sans connaissance de Docker (volumes, adresses de services, HomeKit, mise à jour du compose).
- [canaux-docker.md](canaux-docker.md) : images `dev` et release, lanceur Docker Compose depuis un clone.
- [variables-environnement.md](variables-environnement.md) : référence des variables du service et de la construction.
- [sauvegarde-volume.md](sauvegarde-volume.md) : sauvegarder et restaurer le volume chiffré.
- [migration-volume.md](migration-volume.md) : migrer hors ligne vers le rangement v1.
- [apple-maison.md](apple-maison.md) : exposer une caméra RTSP dans Apple Maison (HomeKit).

## Sécurité

- [../SECURITY.md](../SECURITY.md) : signaler une vulnérabilité, versions prises en charge.
- [journal-connexions.md](journal-connexions.md) : journal des connexions dans Réglages.
- [csp-cloudflare-issue-80.md](csp-cloudflare-issue-80.md) : la politique CSP derrière Cloudflare.

## Apps, widgets et réglages

- [catalogue-apps.md](catalogue-apps.md) : App Store, manifestes et catalogue d’apps.
- [actualisation-widgets.md](actualisation-widgets.md) : réglage et fonctionnement de l’actualisation des widgets.
- [reglages.md](reglages.md) : raisons des contrôles désactivés dans Réglages.

## Interface et design

- [direction-artistique.md](direction-artistique.md) : canevas iOS / iPadOS du portail de gestion.
- [icones-da.md](icones-da.md) : direction artistique des icônes d’apps.
- [credits-interface.md](credits-interface.md) : crédits et références d’interface.
- [canevas-apps-widgets.html](canevas-apps-widgets.html) : canevas visuel des apps et widgets.
- [icones-comparaison.html](icones-comparaison.html) : comparaison des jeux d’icônes.
- [../DESIGN.md](../DESIGN.md) : système de design.

## Développement et organisation

- [travail-et-reprise.md](travail-et-reprise.md) : rôles, issues, PR, jalons, relecture et versions.
- [matrice-competences.md](matrice-competences.md) : matrice des compétences et des tests.
- [DECISIONS.md](DECISIONS.md) : décisions techniques.
- [conception/](conception/) : spécifications de conception datées, une par chantier.
- [../CHANGELOG.md](../CHANGELOG.md) : historique des versions.
