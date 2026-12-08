# Politique de sécurité

Iportail est conçu pour être exposé sur un réseau : la sécurité passe avant toute autre considération.

## Signaler une vulnérabilité

**Ne publiez pas de faille dans une issue, une PR ou une discussion publique.**

Utilisez le signalement privé de GitHub :

1. ouvrez l’onglet **Security** du dépôt [mcflykid/Iportail](https://github.com/mcflykid/Iportail/security) ;
2. choisissez **Report a vulnerability** (« Signaler une vulnérabilité ») ;
3. décrivez le problème, son impact et les étapes pour le reproduire.

Le signalement n’est visible que des mainteneurs. Il n’exige aucune adresse e-mail.

Dans votre message :

- utilisez uniquement des données fictives : ni vrai nom, ni adresse, ni hôte, ni secret, ni journal d’une vraie installation ;
- indiquez la version ou l’étiquette de l’image (`iportail:X.Y.Z` ou `dev-<SHA court>`), le rôle concerné (public ou privé) et l’application ;
- si vous avez une correction, décrivez-la sans la publier.

## Délais visés

- accusé de réception : sous 7 jours ;
- première évaluation (confirmée, refusée ou en attente d’informations) : sous 14 jours ;
- correctif ou mesure de contournement : selon la gravité, en priorité absolue pour une faille critique.

Le projet est entretenu à titre personnel : ces délais sont des objectifs, pas un engagement contractuel. Une divulgation coordonnée est appréciée : merci d’attendre la publication du correctif avant de parler de la faille. Le signalant est crédité dans l’avis de sécurité s’il le souhaite.

## Versions prises en charge

Iportail est en développement actif (versions `0.x`). Seules sont corrigées :

| Version | Prise en charge |
| --- | --- |
| Dernière release `vX.Y.Z` (image `latest`) | oui |
| Image de développement `dev` (branche `main`) | oui |
| Releases antérieures | non : mettez à jour |

## Périmètre

Sont concernés le code du dépôt, l’image Docker publiée et les fichiers Compose fournis. Les failles d’un composant tiers (Docker, ffmpeg, go2rtc, bibliothèques Python) sont à signaler d’abord à leur projet ; signalez-nous seulement l’effet propre à Iportail.

Le modèle de sécurité (rôle public en lecture seule, sessions, CSRF, double authentification, requêtes sortantes validées) est décrit dans [AGENTS.md](AGENTS.md).
