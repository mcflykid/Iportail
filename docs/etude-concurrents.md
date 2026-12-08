# Iportail face aux portails et outils de supervision

Aucun des onze outils étudiés ne fait à la fois trois choses : **afficher l'information dans des widgets**, **ouvrir le détail sans quitter le portail**, et **rester sûr sans rien ajouter devant**. Homepage, Homer, Heimdall, Flame et Glance résument un service en quelques chiffres, puis renvoient vers son site. Organizr affiche le service dans une fenêtre intégrée (iframe), mais il faut souvent retirer une protection du service pour y arriver. Homarr est le plus riche en interactions. Il paie ce choix par une forte consommation de mémoire, deux grandes migrations en deux ans et une longue liste de failles de sécurité. Côté supervision, un foyer qui veut des courbes et des alertes empile Beszel, Uptime Kuma et souvent un portail : environ quatre conteneurs. Netdata, lui, limite son tableau local à cinq machines sans compte en ligne. Les plaintes les plus documentées portent sur cinq points : les mises à jour qui coupent l'accès, la mémoire, les widgets cassés par un changement chez le service, l'affichage mobile, et les migrations qui perdent la configuration. Iportail répond déjà bien à la sécurité, à la configuration à l'écran, à la légèreté et à l'export chiffré des réglages. Il lui manque plusieurs choses : des sondes de disponibilité, des seuils d'alerte réglables, la supervision de plusieurs machines, une sauvegarde planifiée et un assistant de premier lancement. C'est encore un projet en version 0.x. Sept promesses ressortent de l'étude, et Iportail peut les tenir à condition de mener les chantiers listés plus bas.

## Méthode, date et limites : une étude fondée sur GitHub plus que sur Reddit

Ce document date du **8 décembre 2026**. Le nombre d'étoiles, les versions, les dates de dernier commit et les nombres de commentaires viennent de l'interface de programmation de GitHub, lue ce jour-là. Les fonctions et les réglages de sécurité viennent de la documentation officielle de chaque projet. Les avis d'utilisateurs viennent des tickets et discussions GitHub, des forums (Unraid, Netdata, Cloudron, Proxmox), de miroirs de forums et de blogs comparatifs.

**Limite importante : Reddit n'a pas pu être lu.** Les outils de recherche refusent ce site. Aucun fil de r/selfhosted ou de r/homelab n'a donc été lu ni compté. Les rares liens Reddit cités dans les notes viennent de l'intérieur d'un ticket GitHub ou d'un miroir, et ils n'ont pas été vérifiés. Le poids des plaintes est donc sous-estimé pour tout ce qui se discute surtout sur Reddit. C'est sans doute le cas de la lassitude face aux tableaux de bord et des goûts esthétiques.

**Les comptes sont des approximations.** Un nombre comme « 50 commentaires » mesure l'activité d'un ticket, pas le nombre de personnes touchées. Les « ≈ N sources » indiquent combien de tickets ou de fils ont été trouvés, pas une fréquence réelle. Les chiffres de mémoire venant de comparatifs tiers sont marqués comme approximatifs.

**Grille de lecture.** Iportail repose sur une idée simple : l'information s'affiche dans des **widgets**, et des **apps** servent seulement aux fonctions avancées de certains domaines. Les concurrents sont donc comparés sur deux questions. Leurs widgets sont-ils denses et utiles ? Et quand on veut le détail, où va-t-on : vers un lien externe, une page interne, une fenêtre intégrée, ou nulle part ?

## Concurrents

### Homarr : le plus interactif, mais lourd et souvent remanié

**Ce qu'il fait le mieux.** Homarr se règle entièrement à la souris : on déplace et on redimensionne les widgets sur une grille. Sa version 2.0 (octobre 2026) ajoute des widgets personnalisés, un espace de partage appelé « Workshop », la prise en charge de Docker et Podman sur plusieurs machines, et 31 nouvelles intégrations ([notes de la v2.0.0](https://github.com/homarr-labs/homarr/releases/tag/v2.0.0)).

**Configuration.** Elle se fait dans l'interface et est stockée dans une base de données, sans aucun fichier à écrire à la main.

**Intégrations.** La documentation liste **98 guides d'intégration**, dont Proxmox, Unraid, TrueNAS, Home Assistant, Beszel et Pi-hole ([intégrations](https://homarr.dev/docs/integrations/)).

**Sécurité.** C'est le système de comptes le plus complet du lot : identifiants, LDAP, OIDC, groupes, et droits par tableau ([SSO](https://homarr.dev/docs/advanced/single-sign-on/)). C'est aussi la **plus longue liste de failles** : huit avis avec numéro CVE entre juillet 2025 et avril 2026. On y trouve du script malveillant injecté (XSS), des requêtes forcées vers d'autres machines sans être connecté (SSRF), une injection LDAP et une bibliothèque amont piratée ([avis de sécurité](https://github.com/homarr-labs/homarr/security/advisories)). Autre point : un tableau public laisse lire les données des intégrations qui y sont posées ([tableaux](https://homarr.dev/docs/management/boards/)).

**Mobile et tablette.** Homarr prévoit une disposition « mobile » dès 0 px et une disposition « de base » dès 768 px. Il n'y a pas de disposition tablette nommée. Depuis la v2.0, une série de tickets signale des textes trop grands et rognés sur iPad et iPhone ([#7110](https://github.com/homarr-labs/homarr/issues/7110)).

**Performances.** Le ticket le plus commenté du dépôt porte sur la mémoire : **environ 600 à 800 Mo** répartis entre plusieurs processus Node, avec plus de 100 commentaires ([#3759](https://github.com/homarr-labs/homarr/issues/3759)). Le problème a été déclaré corrigé en 1.62. Une fuite de mémoire a ensuite été signalée en 1.63 ([#5831](https://github.com/homarr-labs/homarr/issues/5831)).

**Widgets et accès au détail.** Les widgets sont redimensionnables. Dans la v2, une touche du clavier ouvre une « vue avancée » ([v2.0.0](https://github.com/homarr-labs/homarr/releases/tag/v2.0.0)). Homarr peut aussi démarrer et arrêter des conteneurs. Le détail reste dans le widget ou sur le site du service : il n'y a pas de page de détail avec historique.

**Santé du projet.** Le projet compte environ 5 500 étoiles et sort une version par semaine environ (v2.16.0 le 5 décembre 2026). Il a connu deux grandes migrations : 0.x vers 1.0 en 2025, puis 1.x vers 2.0 en 2026 ([dépôt](https://github.com/homarr-labs/homarr)).

### Homepage : le plus suivi, configuré par fichiers

**Ce qu'il fait le mieux.** Homepage propose une très grande bibliothèque : **environ 164 widgets de services** et 13 widgets d'information. Il découvre aussi les services grâce aux étiquettes Docker ([widgets](https://gethomepage.dev/widgets/)).

**Configuration.** Tout passe par des fichiers YAML (un format texte à écrire à la main) et par des étiquettes Docker. Rien ne se modifie depuis le navigateur ([site](https://gethomepage.dev/)).

**Sécurité.** Une connexion intégrée (mot de passe ou OIDC) n'est arrivée qu'avec la **v2.0 d'août 2026**. Elle reste désactivée par défaut, sans comptes ni droits. Homepage **ne limite pas les essais de mot de passe** et laisse ce rôle au proxy placé devant ([installation](https://gethomepage.dev/installation/)). En 2024, la configuration par défaut était exposée au « DNS rebinding », une attaque qui détourne un nom de domaine vers le serveur local. Les mainteneurs refusaient alors d'ajouter une connexion ([GHSL-2024-096](https://securitylab.github.com/advisories/GHSL-2024-096_homepage)). En octobre 2026, une faille de gravité haute a permis de contourner cette connexion toute neuve ([avis](https://github.com/gethomepage/homepage/security/advisories)).

**Mobile et tablette.** La mise en page en colonnes s'adapte à l'écran. Le ticket le plus commenté du dépôt porte sur la mise en page : 65 commentaires ([#235](https://github.com/gethomepage/homepage/issues/235)).

**Performances.** Aucune plainte notable de performance ne figure parmi les fils les plus actifs.

**Widgets et accès au détail.** Une carte de service montre un lien, un voyant d'état et une petite rangée de chiffres. Un clic ouvre le site du service. Le seul détail intégré est l'affichage des statistiques d'un conteneur Docker ([services](https://gethomepage.dev/configs/services/)). Pour la supervision, le widget Beszel demande le **mot de passe d'un compte superutilisateur** ([Beszel](https://gethomepage.dev/widgets/services/beszel/)). Le widget Uptime Kuma lit une **page de statut publique** ([Uptime Kuma](https://gethomepage.dev/widgets/services/uptime-kuma/)).

**Santé du projet.** Homepage compte environ 34 000 étoiles, une version toutes les une à trois semaines (v2.9.1 le 2 décembre 2026) et une seule issue ouverte, car l'aide passe par les discussions ([dépôt](https://github.com/gethomepage/homepage)).

### Dashy : le plus personnalisable, revenu de loin

**Ce qu'il fait le mieux.** Dashy se distingue par la personnalisation visuelle. La version 4.0 (avril 2026) a réécrit l'application : elle ne reconstruit plus le site à chaque changement, l'image est 80 % plus petite et un éditeur YAML multipage est intégré ([4.0.0](https://github.com/Lissy93/dashy/releases/tag/4.0.0)).

**Configuration.** Elle repose sur un fichier YAML, avec un éditeur dans l'interface. Cet éditeur a longtemps perdu les changements au rechargement ([#1160](https://github.com/Lissy93/dashy/issues/1160)).

**Intégrations.** Dashy documente **environ 94 widgets**, dont 17 de supervision système ([widgets](https://dashy.to/docs/widgets)).

**Sécurité.** En 2024, le mainteneur a lui-même jugé la connexion intégrée trompeuse. Les mots de passe étaient enregistrés sans protection suffisante, les jetons gardés dans le navigateur, et les fichiers de configuration restaient lisibles ([discussion #1469](https://github.com/Lissy93/dashy/discussions/1469)). En 2026, plusieurs avis ont suivi. L'un montre une configuration lisible sans être connecté. Un autre montre une liste d'utilisateurs vérifiée seulement dans le navigateur ([avis](https://github.com/Lissy93/dashy/security/advisories)).

**Mobile et tablette.** La v4 a adopté une disposition en mosaïque qui s'adapte à l'écran. Auparavant, faire défiler la page sur mobile ouvrait le menu d'édition ([#1261](https://github.com/Lissy93/dashy/issues/1261)).

**Performances.** Avant la v4, le démarrage pouvait saturer le processeur et consommer près de 1 Go de mémoire ; c'est le ticket le plus commenté du dépôt ([#1585](https://github.com/Lissy93/dashy/issues/1585)).

**Widgets et accès au détail.** Les données s'affichent dans les widgets, et quelques-uns offrent un petit détail sur place. Le mainteneur reconnaît que beaucoup de widgets sont dépassés ([4.0.0](https://github.com/Lissy93/dashy/releases/tag/4.0.0)).

**Santé du projet.** Dashy compte environ 27 000 étoiles et un seul mainteneur. Aucune version n'est sortie entre mai 2024 et mars 2026. Le rythme est mensuel depuis ([versions](https://github.com/Lissy93/dashy/releases)).

### Heimdall : un lanceur d'apps simple et léger

**Ce qu'il fait le mieux.** Heimdall affiche des tuiles d'applications avec icône et couleur automatiques. Ses « Enhanced apps » montrent une ou deux statistiques en direct. Un catalogue recense 718 apps ([Heimdall](https://github.com/linuxserver/Heimdall) ; [Heimdall-Apps](https://github.com/linuxserver/Heimdall-Apps)).

**Configuration.** Elle se fait par formulaires, avec une base SQLite.

**Sécurité.** Le README conseille de placer un proxy avec mot de passe devant l'application. Aucun avis de sécurité n'a été publié.

**Mobile et tablette.** Sur écran tactile, un bouton de recherche apparaît en bas à gauche. C'est tout ce que la documentation en dit.

**Performances.** Heimdall utilise environ 100 Mo de mémoire, selon un comparatif tiers ([codeshrew](https://codeshrew.github.io/ai-lab-notes/posts/2026-02-08_homepage-dashboards-self-hosters-comparison)). L'application relit sa base de données toutes les 3 secondes ([#1264](https://github.com/linuxserver/Heimdall/issues/1264)).

**Widgets et accès au détail.** La densité est faible, et un clic ouvre le service dans un nouvel onglet.

**Santé du projet.** Le projet est actif : trois versions entre septembre et décembre 2026, environ 9 400 étoiles.

### Glance : une page d'information dense dans un seul petit programme

**Ce qu'il fait le mieux.** Glance réunit des flux (RSS, Hacker News, YouTube, marchés, météo, releases GitHub) dans **un seul binaire de moins de 20 Mo** ([Glance](https://github.com/glanceapp/glance)). Le projet compte environ 38 500 étoiles.

**Configuration.** Tout passe par du YAML, sans éditeur web. Il faut redémarrer pour appliquer un changement, et un fichier invalide empêche le démarrage ([#295](https://github.com/glanceapp/glance/issues/295)).

**Intégrations.** Glance gère l'état des conteneurs Docker et des statistiques serveur. Des widgets génériques permettent de lire n'importe quelle API JSON.

**Sécurité.** La connexion n'est arrivée qu'en v0.8.0, en mai 2025 ([v0.8.0](https://github.com/glanceapp/glance/releases/tag/v0.8.0)). Au quatrième trimestre 2026, cinq avis ont été publiés. Le plus grave permettait de saturer la mémoire avec des demandes de connexion non authentifiées. Un autre permettait d'injecter du script par une URL d'extension ([avis](https://github.com/glanceapp/glance/security/advisories)).

**Mobile et tablette.** Glance se dit « optimisé mobile ». Pourtant, la recherche ne fonctionnait pas sur mobile en 2025 ([#614](https://github.com/glanceapp/glance/issues/614)).

**Performances.** C'est le plus sobre : environ 20 Mo de mémoire, selon un comparatif tiers.

**Widgets et accès au détail.** Les widgets sont très denses. En revanche, **les données ne se rafraîchissent pas seules** ([#327](https://github.com/glanceapp/glance/issues/327)). Le détail passe par des liens externes.

**Santé du projet.** Le projet est actif mais reste en version 0.8.x.

### Organizr : les services intégrés en onglets, au prix de la sécurité

**Ce qu'il fait le mieux.** Organizr est le seul de la liste à **afficher l'interface complète d'un service à l'intérieur du portail**, dans un onglet en iframe. Il gère aussi des groupes d'utilisateurs illimités et un accès invité par onglet ([Organizr](https://github.com/causefx/Organizr)).

**Configuration.** Elle se fait dans l'interface web.

**Intégrations.** Une connexion unique (SSO) vers Plex, Ombi et Tautulli est proposée, mais elle exige le même identifiant partout ([SSO](https://docs.organizr.app/features/sso)). Ce SSO fait l'objet de tickets très commentés ([#1430](https://github.com/causefx/Organizr/issues/1430)).

**Sécurité.** Beaucoup de services refusent de s'afficher dans une iframe. Le contournement courant consiste à retirer cette protection au proxy ([forum Unraid](https://forums.unraid.net/topic/55563-support-linuxserverio-organizr/) ; [Caddy](https://caddy.community/t/overriding-x-frame-options-deny/5565)). Le service perd alors sa défense contre le « clickjacking », une attaque qui piège les clics de l'utilisateur.

**Mobile et tablette.** Un ticket ancien sur l'affichage iPad compte 40 commentaires ([#51](https://github.com/causefx/Organizr/issues/51)).

**Performances.** Environ 100 Mo de mémoire, selon un comparatif tiers.

**Widgets et accès au détail.** Les widgets de la page d'accueil n'ont pas été vérifiés. Le détail passe par l'iframe.

**Santé du projet.** Organizr évolue lentement : dernier commit en mai 2026, aucune version GitHub publiée depuis 2019.

### Flame : une page de démarrage presque abandonnée

**Ce qu'il fait le mieux.** Flame propose une page de favoris et d'apps « sans éditer de fichier » ([Flame](https://github.com/pawelmalak/flame)).

**Configuration.** Elle se fait dans l'interface, avec découverte des services par étiquettes Docker.

**Sécurité.** Flame utilise un seul mot de passe. Une clé secrète écrite en dur dans le code n'a été corrigée qu'**environ 20 mois après son signalement** ([#465](https://github.com/pawelmalak/flame/issues/465)).

**Performances.** Environ 80 Mo de mémoire, selon un comparatif tiers.

**Widgets et accès au détail.** Il n'existe qu'un widget, la météo, et il se met mal à jour ([#306](https://github.com/pawelmalak/flame/issues/306)). Le détail se limite à des liens externes.

**Santé du projet.** En avril 2026, le mainteneur a écrit dans les notes de version qu'il avait pratiquement abandonné ses projets. La v3 promise n'est pas sortie ([v2.4.0](https://github.com/pawelmalak/flame/releases/tag/v2.4.0) ; [#482](https://github.com/pawelmalak/flame/issues/482)).

### Homer : une page statique ultra-légère

**Ce qu'il fait le mieux.** Homer est une page statique construite à partir d'un seul fichier YAML. Elle offre une recherche et des raccourcis clavier, et peut s'installer comme une application (PWA). Elle consomme environ 10 Mo de mémoire, selon un comparatif tiers ([Homer](https://github.com/homer-dashboard/homer)).

**Intégrations.** Homer propose environ 60 « smart cards » : Plex, *arr, Proxmox, Pi-hole, Uptime Kuma, Beszel, etc.

**Sécurité.** Homer n'a aucune connexion. Comme le navigateur interroge lui-même les services, **les clés d'accès écrites dans `config.yml` sont lisibles** par quiconque ouvre la page. La documentation le reconnaît ([cartes](https://github.com/homer-dashboard/homer/blob/main/docs/customservices.md)).

**Widgets et accès au détail.** Les cartes sont compactes, avec une ou deux valeurs, et le détail passe par un lien externe.

**Santé du projet.** Le projet est actif, avec environ 11 800 étoiles.

### Beszel : la supervision système légère, une machine à la fois

**Ce qu'il fait le mieux.** Beszel garde l'historique du processeur, de la mémoire et du réseau, conteneur par conteneur. Il propose des alertes réglables sur la plupart des mesures, la surveillance des cartes graphiques et l'état de santé des disques (S.M.A.R.T.). Il fait aussi des sauvegardes automatiques ([beszel.dev](https://beszel.dev/guide/what-is-beszel)).

**Configuration.** Elle se fait par une interface web : un « hub » central, plus un agent sur chaque machine.

**Sécurité.** Beszel gère OAuth et OIDC. En mode SSH, le hub ne vérifie pas l'identité de l'agent qu'il contacte ([sécurité](https://beszel.dev/guide/security)).

**Performances.** L'agent pèse environ 10 Mo, selon un comparatif tiers ([futurepicker](https://futurepicker.com/en/beszel-vs-netdata-vs-uptime-kuma-lightweight-server-monitoring-2026-en/)).

**Accès au détail.** Le détail se trouve dans Beszel lui-même. Depuis un portail, ce n'est qu'un lien externe.

**Santé du projet.** Environ 28 000 étoiles, une version par mois, toujours en 0.x. Les demandes les plus commentées portent sur le matériel : cartes graphiques, S.M.A.R.T., ZFS, conteneurs LXC ([#262](https://github.com/henrygd/beszel/issues/262) ; [#373](https://github.com/henrygd/beszel/issues/373) ; [#176](https://github.com/henrygd/beszel/issues/176)).

### Uptime Kuma : le standard de la disponibilité, sans mesures système

**Ce qu'il fait le mieux.** Uptime Kuma répond à une seule question : « le service répond-il ? ». Il le fait avec des notifications et des pages de statut, dans un seul conteneur. Avec environ 95 000 étoiles, c'est le plus suivi de l'étude ([versions](https://github.com/louislam/uptime-kuma/releases)).

**Limites.** Uptime Kuma ne mesure ni le processeur ni la mémoire. Les demandes d'alertes CPU, RAM et disque sont ouvertes depuis 2021 ([#819](https://github.com/louislam/uptime-kuma/issues/819)). Il ne gère qu'**un seul utilisateur** ([#128](https://github.com/louislam/uptime-kuma/issues/128)) et n'a pas d'API complète ([#118](https://github.com/louislam/uptime-kuma/issues/118)).

**Performances.** Sa base SQLite sature depuis 2021, et le problème est toujours ouvert en v2 ([#6486](https://github.com/louislam/uptime-kuma/issues/6486)). La migration de la v1 à la v2 a supprimé la sauvegarde JSON. Elle peut durer des heures, et il ne faut surtout pas l'interrompre ([wiki](https://github.com/louislam/uptime-kuma/wiki/Migration-From-v1-To-v2)).

**Sécurité.** En 2026, une faille a laissé lire sans connexion les temps de réponse de sondes privées ([CVE-2026-32230](https://advisories.gitlab.com/npm/uptime-kuma/CVE-2026-32230/)).

### Netdata : très détaillé, lourd, et lié à un service en ligne

**Ce qu'il fait le mieux.** Netdata collecte des milliers de mesures à la seconde et détecte les anomalies.

**Performances.** Il consomme environ 200 à 350 Mo de mémoire et environ 4 Gio de disque par agent, avec les réglages par défaut ([ressources](https://learn.netdata.cloud/docs/netdata-agent/resource-utilization)).

**Sécurité et dépendance au service en ligne.** L'interface est sous une licence propriétaire liée à Netdata Cloud. Depuis la v2, la connexion passe par ce service en ligne. **Sans compte Cloud, le tableau local n'affiche que 5 machines** ([contrôle d'accès](https://learn.netdata.cloud/docs/security-and-privacy-design/access-control-and-feature-availability)). Des utilisateurs ont dénoncé ce changement sur le forum officiel ([fil des 5 nœuds](https://community.netdata.cloud/t/suddenly-local-dashboard-is-limited-to-5-nodes/7111)).

**Recommandation des comparatifs.** Ils conseillent de ne l'installer que sur la machine à diagnostiquer ([selfhosting.sh](https://selfhosting.sh/compare/netdata-vs-beszel/)).

### Tableau de synthèse

| Produit | Configuration | Connexion intégrée | Widgets (densité) | Accès au détail | Mémoire (approx.) | Santé fin 2026 |
|---|---|---|---|---|---|---|
| Homarr | Interface + base | Oui, riche (LDAP, OIDC, groupes) | Moyenne à forte, vue avancée | Dans le widget ou lien externe | 420 à 800 Mo | Très actif, 2 migrations lourdes |
| Homepage | YAML + étiquettes | Depuis 08/2026, un seul mot de passe partagé | Forte (≈164 widgets) | Lien externe ; stats Docker | Non mesuré | Très actif |
| Dashy | YAML + éditeur | Fragile, failles 2026 | Moyenne, widgets datés | Lien externe | Non mesuré (v4) | Relancé en 2026 |
| Heimdall | Formulaires | Non (proxy conseillé) | Faible | Lien externe | ≈100 Mo | Actif |
| Glance | YAML seul | Depuis 05/2025 | Très forte, pas de rafraîchissement auto | Lien externe | ≈20 Mo | Actif, 0.x |
| Organizr | Interface | Oui, groupes + SSO média | Non vérifié | Iframe (en retirant une protection) | ≈100 Mo | Lent |
| Flame | Interface | Un mot de passe | Très faible | Lien externe | ≈80 Mo | Quasi abandonné |
| Homer | YAML seul | Non, clés lisibles | Faible | Lien externe | ≈10 Mo | Actif |
| Beszel | Interface (hub + agents) | Oui, OIDC | Courbes complètes | Interne à Beszel | Agent ≈10 Mo | Actif, 0.x |
| Uptime Kuma | Interface | Un seul utilisateur | Disponibilité seule | Interne à Kuma | Non mesuré | Actif, base lente |
| Netdata | Agent + Cloud | Via service en ligne | Très forte | Interne, limité à 5 machines sans Cloud | 200 à 350 Mo + 4 Gio disque | Actif, orienté entreprise |
| **Iportail** | **Interface, sans YAML** | **Oui, 2FA, CSRF, journal** | **Widgets système en vedette** | **Apps intégrées, même session** | **≈50 Mio mesurés** | **Jeune, 0.x** |

## Faiblesses vécues par les utilisateurs

Les entrées vont des plaintes les mieux documentées aux signaux les plus faibles. Pour respecter le droit d'auteur, les propos des utilisateurs sont résumés plutôt que recopiés. Une seule citation courte est reprise.

### Les mises à jour qui coupent l'accès

**Produits concernés : Homepage, Heimdall, Dashy, Organizr, Homarr.** Environ 10 sources.

En 2025, Homepage a rendu obligatoire une liste d'hôtes autorisés. Après la mise à jour, de nombreuses installations ont affiché « Host validation failed ». Au moins six discussions GitHub en parlent, plus une page communautaire traduite dans une dizaine de langues ([#5090](https://github.com/gethomepage/homepage/discussions/5090) ; [ZimaOS](https://community.zimaspace.com/t/homepage-app-host-validation-failed-see-loge-for-more-details/8547)).

En février 2024, l'image « latest » de Heimdall a affiché du code brut à la place de la page : 45 commentaires le jour même ([#1275](https://github.com/linuxserver/Heimdall/issues/1275)).

Dashy 3.0 ne se chargeait plus du tout (40 commentaires, [#1538](https://github.com/Lissy93/dashy/issues/1538)), et la mise à jour d'Organizr depuis l'interface échouait (56 commentaires, [#1899](https://github.com/causefx/Organizr/issues/1899)).

### La mémoire et le processeur

**Produits concernés : Homarr, Dashy ; Netdata par construction.** Environ 8 tickets.

C'est le ticket le plus commenté de Homarr : plus de 100 commentaires, une prime offerte pour le corriger, et des relevés de 600 à 750 Mo pour un simple tableau de bord ([#3759](https://github.com/homarr-labs/homarr/issues/3759)). Chez Dashy, le démarrage figeait des machines virtuelles (50 commentaires, [#1585](https://github.com/Lissy93/dashy/issues/1585)). Les deux problèmes sont déclarés corrigés en 2026. La crainte reste vive dans les comparatifs.

### Les widgets cassés par un changement chez le service

**Produits concernés : Glance, Homarr, Homepage.** Environ 8 tickets.

Quand Pi-hole a refait son API en version 6, les widgets ont cassé ([glance#433](https://github.com/glanceapp/glance/issues/433) ; [homepage#4841](https://github.com/gethomepage/homepage/discussions/4841)). Le ticket le plus commenté de Glance (40 commentaires) concerne le widget Reddit, bloqué depuis que Reddit a fermé l'accès sans compte. Un utilisateur y résume : « Well, it was cool while it lasted. » ([#1016](https://github.com/glanceapp/glance/issues/1016)). Chez Homarr, les tests de disponibilité sont restés bloqués sur « Loading » après la 1.28 (64 commentaires, [#3622](https://github.com/homarr-labs/homarr/issues/3622)).

### L'affichage mobile et tablette négligé

**Produits concernés : Homarr (surtout fin 2026), Dashy, Homepage, Glance, Organizr.** Environ 12 tickets.

Avec Homarr 2.0, les textes sont trop grands et rognés sur iPad. Un utilisateur a fini par refaire ses tableaux de zéro ([#7110](https://github.com/homarr-labs/homarr/issues/7110)). D'autres tickets réclament une vraie interface mobile ([#7691](https://github.com/homarr-labs/homarr/issues/7691)). Chez Dashy, faire défiler la page ouvrait le menu d'édition ([#1261](https://github.com/Lissy93/dashy/issues/1261)).

### Les migrations qui perdent la configuration, et pas d'export simple

**Produits concernés : Homarr, Heimdall, Dashy, Uptime Kuma.** Environ 12 sources.

Homarr 1.0 ne reprenait pas les anciens volumes : il fallait exporter puis importer ([guide de migration](https://homarr.dev/blog/2025/01/19/migration-guide-1.0/)). Après la 2.0, la plupart des tableaux affichaient des conteneurs vides ([#6984](https://github.com/homarr-labs/homarr/issues/6984)). L'export d'un seul tableau manque toujours ([#2229](https://github.com/homarr-labs/homarr/issues/2229)). Chez Heimdall, des apps épinglées disparaissent au hasard (25 commentaires, [#1510](https://github.com/linuxserver/Heimdall/issues/1510)). Uptime Kuma a supprimé sa sauvegarde JSON en v2 ([wiki](https://github.com/louislam/uptime-kuma/wiki/Migration-From-v1-To-v2)).

### La sécurité absente, fragile ou à ajouter soi-même

**Produits concernés : Homepage, Homer, Dashy, Flame, Glance, Homarr, Uptime Kuma.** Environ 6 sources de plaintes directes, plus les listes de failles.

Les plaintes directes sont moins nombreuses que les failles elles-mêmes. Pourtant, la connexion est le troisième sujet le plus commenté de Dashy (46 commentaires, [#1290](https://github.com/Lissy93/dashy/issues/1290)). Un utilisateur de Flame jugeait aussi le projet mort et dangereux ([#482](https://github.com/pawelmalak/flame/issues/482)). En 2026, presque tous les portails qui interrogent des services pour leur compte ont publié une faille de contournement de connexion ou de requête forcée ([Homarr](https://github.com/homarr-labs/homarr/security/advisories) ; [Homepage](https://github.com/gethomepage/homepage/security/advisories) ; [Dashy](https://github.com/Lissy93/dashy/security/advisories) ; [Glance](https://github.com/glanceapp/glance/security/advisories)).

### La configuration par fichiers YAML et les redémarrages

**Produits concernés : Homepage, Glance, Homer, Dashy en partie.** Environ 4 sources, dont un seul ticket primaire.

Chez Glance, chaque changement demande un redémarrage, et une faute de frappe empêche de démarrer ([#295](https://github.com/glanceapp/glance/issues/295)). Un journaliste de How-To Geek dit avoir hésité en découvrant qu'il fallait écrire le YAML à la main ([Yahoo Tech](https://tech.yahoo.com/computing/articles/created-detailed-dashboard-self-hosted-140024627.html)).

### Trop d'outils séparés pour surveiller

**Produits concernés : Uptime Kuma, Beszel, Netdata, et les portails qui s'y branchent.** Environ 6 sources.

Il faut Beszel pour les courbes et Uptime Kuma pour la disponibilité : les comparatifs les présentent comme « complémentaires » ([selfhosting.sh](https://selfhosting.sh/best/monitoring/)). Cela fait environ quatre conteneurs pour un NAS et deux machines. Depuis le portail, il faut encore un mot de passe superutilisateur ou une page de statut publique ([Beszel](https://gethomepage.dev/widgets/services/beszel/) ; [Uptime Kuma](https://gethomepage.dev/widgets/services/uptime-kuma/)). La demande d'intégrer Beszel dans Homarr compte 44 commentaires ([#2645](https://github.com/homarr-labs/homarr/issues/2645)).

### Les projets abandonnés

**Produits concernés : Flame (confirmé) ; Organizr (lent).** Environ 5 sources.

Le fil « Project dead? » de Flame a été ouvert deux fois (14 puis 18 commentaires), et le mainteneur reconnaît l'abandon ([#482](https://github.com/pawelmalak/flame/issues/482)). Contrairement à certains blogs, Heimdall n'est pas abandonné.

### Lassitude du tableau de bord qu'on ne regarde jamais — signal faible

**Toute la catégorie est concernée.** Environ 4 sources, toutes secondaires.

Un auteur de Virtualization Howto explique qu'il préfère des alertes à des tableaux qui répondent à des questions qu'il ne se pose pas ([article](https://www.virtualizationhowto.com/2026/06/why-i-never-bought-into-the-home-lab-dashboard-trend/)). Un utilisateur a essayé Homarr, Homepage et Dashy avant de garder Glance, plus sobre ([codeshrew](https://codeshrew.github.io/ai-lab-notes/posts/2026-02-08_homepage-dashboards-self-hosters-comparison)). Aucun fil primaire n'a été vérifié, et Reddit n'a pas été lu.

### Difficile pour un débutant, des apparences toutes pareilles — signal faible

**Produits concernés : Homepage, Glance, Homarr.** Environ 3 sources faibles.

L'assistant de premier lancement de Homarr 2.0, qui ne permet pas de revenir en arrière, rend la restauration d'une sauvegarde inaccessible ([#6940](https://github.com/homarr-labs/homarr/issues/6940)). **Aucune source primaire n'a été trouvée pour « tout se ressemble » ou « c'est moche par défaut ».** Cette plainte est souvent citée de mémoire, mais elle reste à prouver.

## Iportail en regard

Cette partie s'appuie uniquement sur la documentation actuelle d'Iportail. Pour chaque plainte, elle distingue ce qui est déjà mieux, ce qui est aussi faible, et ce qui manque.

### Mises à jour qui coupent l'accès

**Déjà mieux.** Iportail tient en un seul conteneur. Son fichier Compose est épinglé à une version précise de l'image, aucune variable n'est obligatoire, et les anciens fichiers sont migrés automatiquement au démarrage. L'image de développement est séparée de l'image publiée. La liste d'hôtes autorisés pour l'administration existe dès l'installation : elle n'est pas ajoutée après coup.

**Aussi faible.** Le projet est en version 0.x et les mises à jour sont manuelles. Rien ne garantit encore l'absence de rupture.

**Manque.** Une procédure de retour arrière visible dans l'interface, et des notes de version en clair pour les débutants.

### Mémoire et processeur

**Déjà mieux.** Le banc d'essai mesure environ 50 Mio de mémoire et 60 à 70 ms de processeur par minute, sur des données fictives. Le conteneur est limité à 512 Mo. Seuls les widgets visibles se mettent à jour.

**Aussi faible.** Ces mesures viennent d'une charge simulée. Aucune mesure sur un foyer réel, avec beaucoup d'intégrations, n'est publiée.

**Manque.** Un chiffre de consommation réel, publié et suivi d'une version à l'autre.

### Widgets cassés par un changement chez le service

**Déjà mieux.** Les intégrations sont écrites dans le cœur d'Iportail, avec des requêtes sortantes contrôlées. Le centre de notifications signale les services en panne.

**Aussi faible.** Iportail dépend lui aussi d'API tierces : Plex, Freebox, Synology, Hue. L'intégration PlayStation repose même sur une bibliothèque non officielle. Un changement chez l'un de ces services cassera le widget correspondant.

**Manque.** Un message clair dans le widget du type « ce service a changé, mise à jour nécessaire », plutôt qu'une tuile vide.

### Mobile et tablette

**Déjà mieux.** L'interface reprend le style d'iPadOS, avec un mode compact sous 760 px et des cibles tactiles de 44 px. Elle est testée sur téléphone, tablette et bureau, sous les moteurs de Chrome et de Safari. On peut l'ajouter à l'écran d'accueil.

**Aussi faible.** Le mobile passe uniquement par le web adaptatif : il n'y a ni app native, ni fonctionnement hors ligne. Les seuils du mode compact restent à unifier.

**Manque.** Le fonctionnement hors ligne minimal (le service worker) et l'unification de ces seuils.

### Migrations et sauvegardes

**Déjà mieux.** Le coffre chiffré peut être exporté et importé dans un fichier `.ipcoffre` portable, depuis Réglages, avec un aperçu et la détection des conflits. Il contient la disposition, les accès, le compte et la double authentification. Une sauvegarde chiffrée du volume existe aussi, avec un outil pour s'entraîner à la restauration.

**Aussi faible.** La sauvegarde complète du volume se lance en ligne de commande et hors ligne.

**Manque.** Une **sauvegarde planifiée**, et une sauvegarde automatique avant chaque mise à jour.

### Sécurité

**Déjà mieux.** C'est le point le plus net. Iportail offre une installation protégée par un code temporaire, une double authentification (qu'on peut rendre obligatoire) avec des codes de secours, et un verrouillage progressif après des échecs. Chaque écriture exige une vraie session, une origine exacte et un jeton anti-falsification (CSRF). Le journal des connexions est chaîné et ne peut pas être effacé. Le mode public est en lecture seule et ne charge aucun code privé. Docker est lu en lecture seule par un lecteur séparé. La politique de sécurité du contenu (CSP) est stricte, et l'affichage dans une iframe est interdit.

**Aussi faible.** Le profil HTTPS et le proxy Docker sont encore en cours de finition.

**Manque.** Un audit externe et une politique publique de signalement des failles. Ce sont des recommandations, pas des constats tirés des notes.

### Configuration par fichiers

**Déjà mieux.** Il n'y a **aucun YAML** : tout se règle dans Réglages (intégrations, pages, widgets, Dock). Les conteneurs qui portent une étiquette sont proposés à l'administrateur, et les autres apparaissent dans « Nouveaux conteneurs ».

**Aussi faible.** Les options avancées passent encore par des variables d'environnement et des fichiers Compose d'options.

**Manque.** L'assistant de premier lancement, décidé le 8 décembre 2026 mais pas encore fait.

### Trop d'outils pour surveiller

**Déjà mieux.** Les mesures de la machine (processeur, mémoire, réseau, disques, RAID, température) et des conteneurs sont intégrées, avec 30 jours d'historique. Il n'y a ni agent ni mot de passe superutilisateur à confier.

**Aussi faible.** La supervision couvre seulement le serveur local et le Synology. Il n'y a pas d'agents génériques pour d'autres machines.

**Manque.** Des **sondes de disponibilité** (HTTP, ping) comme celles d'Uptime Kuma, des **seuils d'alerte réglables** pour le processeur et la mémoire, et plus d'un canal de notification externe : Discord est aujourd'hui le seul.

### Projets abandonnés

**Aussi faible.** Iportail est un projet jeune et personnel, sans communauté établie. Ce risque existe aussi pour lui.

**Déjà mieux.** Le dépôt est public, sous licence libre, avec des règles de travail écrites et une intégration continue.

### Lassitude et clarté pour un débutant

**Déjà mieux.** Plusieurs choix vont dans ce sens. Les bilans de 8 h et 21 h et le centre de notifications vont vers « des alertes plutôt qu'un tableau à surveiller ». Deux décisions récentes s'y ajoutent : « aucune tuile à moitié vide » et « chaque écran compris par un débutant ».

**Manque.** Ces décisions ne sont pas encore appliquées partout. Le mode démo et l'assistant restent à faire.

## Différenciateurs

Voici sept promesses qu'Iportail peut tenir et qu'aucun concurrent étudié ne tient entièrement. Pour chacune, le tableau classe les chantiers par **impact** et par **effort**.

### 1. « Tout se règle à l'écran, sans fichier à écrire »

**Pourquoi les concurrents échouent.** Homepage, Glance et Homer exigent du YAML ([Homepage](https://gethomepage.dev/) ; [Glance #295](https://github.com/glanceapp/glance/issues/295)). L'éditeur de Dashy a longtemps perdu les changements ([#1160](https://github.com/Lissy93/dashy/issues/1160)). L'assistant de Homarr bloque la restauration ([#6940](https://github.com/homarr-labs/homarr/issues/6940)).

| Chantier | Impact | Effort |
|---|---|---|
| Assistant de premier lancement, qui permet aussi de restaurer un coffre | Fort | Moyen |
| Mode démo séparé, pour essayer sans rien brancher | Moyen | Moyen |
| Vérifier les prérequis du catalogue d'apps avant activation | Moyen | Faible |
| Activer une app intégrée sans redémarrage, si c'est faisable sans risque | Moyen | Fort |

### 2. « Sûr dès l'installation, sans proxy à ajouter »

**Pourquoi les concurrents échouent.** La connexion de Homepage est arrivée tard, ne limite pas les essais et a été contournée ([installation](https://gethomepage.dev/installation/) ; [avis](https://github.com/gethomepage/homepage/security/advisories)). Homer expose les clés ([cartes](https://github.com/homer-dashboard/homer/blob/main/docs/customservices.md)). Dashy a vérifié des droits dans le navigateur ([avis](https://github.com/Lissy93/dashy/security/advisories)). Homarr a eu huit CVE en dix mois ([avis](https://github.com/homarr-labs/homarr/security/advisories)).

| Chantier | Impact | Effort |
|---|---|---|
| Finir le profil HTTPS et le proxy Docker | Fort | Moyen |
| Publier une politique de signalement des failles | Moyen | Faible |
| Tests de refus automatiques contre les classes de failles des concurrents (requêtes forcées, scripts injectés via URL, saturation par la connexion) | Fort | Moyen |

### 3. « Le détail s'ouvre dans le portail, sans nouvelle connexion »

**Pourquoi les concurrents échouent.** Homepage, Homer, Heimdall, Flame et Glance renvoient vers un autre site, avec une autre session et une autre apparence ([Homepage](https://gethomepage.dev/configs/services/)). Organizr intègre le service, mais oblige à retirer la protection anti-clickjacking ([Caddy](https://caddy.community/t/overriding-x-frame-options-deny/5565)). Iportail ouvre une app interne, avec la même session et sans iframe.

| Chantier | Impact | Effort |
|---|---|---|
| Appliquer « aucune tuile à moitié vide » à tous les widgets | Fort | Moyen |
| Chaque widget système ouvre une app avec historique et explications | Fort | Moyen |
| Déplacer les composants d'interface communs vers le socle | Moyen | Fort |

### 4. « Portail et santé du serveur dans un seul conteneur léger »

**Pourquoi les concurrents échouent.** Beszel et Uptime Kuma font environ quatre conteneurs avec le portail ([selfhosting.sh](https://selfhosting.sh/best/monitoring/)). Homarr monte jusqu'à 800 Mo ([#3759](https://github.com/homarr-labs/homarr/issues/3759)). Netdata demande 200 à 350 Mo et 4 Gio de disque ([ressources](https://learn.netdata.cloud/docs/netdata-agent/resource-utilization)). Kuma ne mesure pas le processeur ([#819](https://github.com/louislam/uptime-kuma/issues/819)).

| Chantier | Impact | Effort |
|---|---|---|
| Sondes de disponibilité HTTP et ping, avec historique | Fort | Moyen |
| Seuils d'alerte réglables pour le processeur, la mémoire et les disques | Fort | Faible |
| Publier une mesure de consommation sur une installation réelle | Moyen | Faible |
| Supervision d'autres machines (agent léger) | Moyen | Fort |

### 5. « Vos réglages vous suivent, chiffrés, d'une machine à l'autre »

**Pourquoi les concurrents échouent.** Homarr a perdu des tableaux lors de ses migrations et n'exporte pas un tableau seul ([#6984](https://github.com/homarr-labs/homarr/issues/6984) ; [#2229](https://github.com/homarr-labs/homarr/issues/2229)). Uptime Kuma a supprimé sa sauvegarde JSON ([wiki](https://github.com/louislam/uptime-kuma/wiki/Migration-From-v1-To-v2)). Heimdall perd des épingles ([#1510](https://github.com/linuxserver/Heimdall/issues/1510)).

| Chantier | Impact | Effort |
|---|---|---|
| Sauvegarde planifiée du volume | Fort | Moyen |
| Sauvegarde automatique avant chaque mise à jour | Fort | Moyen |
| Rappel dans l'interface si aucun export récent du coffre | Moyen | Faible |

### 6. « Une mise à jour ne vous enferme jamais dehors »

**Pourquoi les concurrents échouent.** Homepage a affiché « Host validation failed » après une mise à jour ([#5090](https://github.com/gethomepage/homepage/discussions/5090)). Heimdall a affiché une page cassée ([#1275](https://github.com/linuxserver/Heimdall/issues/1275)). Dashy 3.0 ne se chargeait plus ([#1538](https://github.com/Lissy93/dashy/issues/1538)).

| Chantier | Impact | Effort |
|---|---|---|
| Tester chaque migration sur les jeux d'exemples avant publication | Fort | Faible |
| Notes de version en français simple, avec les actions à faire | Moyen | Faible |
| Retour arrière documenté, voire guidé | Moyen | Moyen |

### 7. « Local d'abord : aucun compte en ligne, aucune limite artificielle »

**Pourquoi les concurrents échouent.** Netdata exige son service en ligne pour dépasser 5 machines ([contrôle d'accès](https://learn.netdata.cloud/docs/security-and-privacy-design/access-control-and-feature-availability) ; [forum](https://community.netdata.cloud/t/suddenly-local-dashboard-is-limited-to-5-nodes/7111)). Le widget Reddit de Glance est mort quand le service a fermé son accès ([#1016](https://github.com/glanceapp/glance/issues/1016)). Le catalogue d'apps d'Iportail ne télécharge rien : le code est embarqué dans l'image et ses empreintes sont vérifiées.

| Chantier | Impact | Effort |
|---|---|---|
| Lister dans l'interface toutes les connexions sortantes et leur raison | Moyen | Faible |
| Widgets qui annoncent clairement une source externe en panne | Moyen | Faible |
| Ajouter des canaux de notification locaux en plus de Discord | Moyen | Moyen |

## Conclusion

La concurrence se partage en deux camps qui ne se parlent pas. D'un côté, des portails qui montrent beaucoup mais renvoient ailleurs pour le détail. De l'autre, des outils de supervision complets mais séparés, chacun avec sa session et sa base. L'idée d'Iportail, des widgets qui ouvrent des apps internes dans la même session sûre, occupe un espace que personne ne tient. Organizr l'a tenté par l'iframe et l'a payé en sécurité.

La crédibilité d'Iportail dépend moins de nouvelles intégrations que de trois manques à combler avant de promettre quoi que ce soit : **sondes de disponibilité, seuils d'alerte réglables et sauvegarde planifiée**. Sans eux, un utilisateur garde Uptime Kuma et Beszel à côté, et la promesse du conteneur unique tombe. Enfin, les plaintes les plus fortes du marché viennent des mises à jour, des migrations et de la mémoire. Un projet jeune gagnera la confiance par la stabilité de ses mises à jour, plus que par le nombre de ses widgets.

## Sources

**Homarr** : [dépôt](https://github.com/homarr-labs/homarr) ; [v2.0.0](https://github.com/homarr-labs/homarr/releases/tag/v2.0.0) ; [intégrations](https://homarr.dev/docs/integrations/) ; [SSO](https://homarr.dev/docs/advanced/single-sign-on/) ; [tableaux](https://homarr.dev/docs/management/boards/) ; [avis de sécurité](https://github.com/homarr-labs/homarr/security/advisories) ; [#3759](https://github.com/homarr-labs/homarr/issues/3759) ; [#5831](https://github.com/homarr-labs/homarr/issues/5831) ; [#3622](https://github.com/homarr-labs/homarr/issues/3622) ; [#7110](https://github.com/homarr-labs/homarr/issues/7110) ; [#7691](https://github.com/homarr-labs/homarr/issues/7691) ; [#6984](https://github.com/homarr-labs/homarr/issues/6984) ; [#2229](https://github.com/homarr-labs/homarr/issues/2229) ; [#6940](https://github.com/homarr-labs/homarr/issues/6940) ; [#2645](https://github.com/homarr-labs/homarr/issues/2645) ; [guide de migration 1.0](https://homarr.dev/blog/2025/01/19/migration-guide-1.0/).

**Homepage** : [dépôt](https://github.com/gethomepage/homepage) ; [site](https://gethomepage.dev/) ; [widgets](https://gethomepage.dev/widgets/) ; [services](https://gethomepage.dev/configs/services/) ; [installation](https://gethomepage.dev/installation/) ; [avis de sécurité](https://github.com/gethomepage/homepage/security/advisories) ; [GHSL-2024-096](https://securitylab.github.com/advisories/GHSL-2024-096_homepage) ; [#235](https://github.com/gethomepage/homepage/issues/235) ; [#5090](https://github.com/gethomepage/homepage/discussions/5090) ; [#4841](https://github.com/gethomepage/homepage/discussions/4841) ; [widget Beszel](https://gethomepage.dev/widgets/services/beszel/) ; [widget Uptime Kuma](https://gethomepage.dev/widgets/services/uptime-kuma/) ; [ZimaOS](https://community.zimaspace.com/t/homepage-app-host-validation-failed-see-loge-for-more-details/8547).

**Dashy** : [4.0.0](https://github.com/Lissy93/dashy/releases/tag/4.0.0) ; [versions](https://github.com/Lissy93/dashy/releases) ; [widgets](https://dashy.to/docs/widgets) ; [discussion #1469](https://github.com/Lissy93/dashy/discussions/1469) ; [avis de sécurité](https://github.com/Lissy93/dashy/security/advisories) ; [#1585](https://github.com/Lissy93/dashy/issues/1585) ; [#1290](https://github.com/Lissy93/dashy/issues/1290) ; [#1538](https://github.com/Lissy93/dashy/issues/1538) ; [#1160](https://github.com/Lissy93/dashy/issues/1160) ; [#1261](https://github.com/Lissy93/dashy/issues/1261).

**Heimdall, Glance, Organizr, Flame, Homer** : [Heimdall](https://github.com/linuxserver/Heimdall) ; [Heimdall-Apps](https://github.com/linuxserver/Heimdall-Apps) ; [Heimdall #1264](https://github.com/linuxserver/Heimdall/issues/1264) ; [#1275](https://github.com/linuxserver/Heimdall/issues/1275) ; [#1510](https://github.com/linuxserver/Heimdall/issues/1510) ; [Glance](https://github.com/glanceapp/glance) ; [v0.8.0](https://github.com/glanceapp/glance/releases/tag/v0.8.0) ; [avis Glance](https://github.com/glanceapp/glance/security/advisories) ; [#295](https://github.com/glanceapp/glance/issues/295) ; [#327](https://github.com/glanceapp/glance/issues/327) ; [#433](https://github.com/glanceapp/glance/issues/433) ; [#614](https://github.com/glanceapp/glance/issues/614) ; [#1016](https://github.com/glanceapp/glance/issues/1016) ; [Organizr](https://github.com/causefx/Organizr) ; [SSO Organizr](https://docs.organizr.app/features/sso) ; [#1430](https://github.com/causefx/Organizr/issues/1430) ; [#1899](https://github.com/causefx/Organizr/issues/1899) ; [#51](https://github.com/causefx/Organizr/issues/51) ; [forum Unraid](https://forums.unraid.net/topic/55563-support-linuxserverio-organizr/) ; [forum Caddy](https://caddy.community/t/overriding-x-frame-options-deny/5565) ; [Flame](https://github.com/pawelmalak/flame) ; [v2.4.0](https://github.com/pawelmalak/flame/releases/tag/v2.4.0) ; [#465](https://github.com/pawelmalak/flame/issues/465) ; [#482](https://github.com/pawelmalak/flame/issues/482) ; [#306](https://github.com/pawelmalak/flame/issues/306) ; [Homer](https://github.com/homer-dashboard/homer) ; [cartes Homer](https://github.com/homer-dashboard/homer/blob/main/docs/customservices.md).

**Beszel, Uptime Kuma, Netdata** : [beszel.dev](https://beszel.dev/guide/what-is-beszel) ; [sécurité Beszel](https://beszel.dev/guide/security) ; [#262](https://github.com/henrygd/beszel/issues/262) ; [#373](https://github.com/henrygd/beszel/issues/373) ; [#176](https://github.com/henrygd/beszel/issues/176) ; [versions Uptime Kuma](https://github.com/louislam/uptime-kuma/releases) ; [#819](https://github.com/louislam/uptime-kuma/issues/819) ; [#128](https://github.com/louislam/uptime-kuma/issues/128) ; [#118](https://github.com/louislam/uptime-kuma/issues/118) ; [#6486](https://github.com/louislam/uptime-kuma/issues/6486) ; [wiki migration v2](https://github.com/louislam/uptime-kuma/wiki/Migration-From-v1-To-v2) ; [CVE-2026-32230](https://advisories.gitlab.com/npm/uptime-kuma/CVE-2026-32230/) ; [ressources Netdata](https://learn.netdata.cloud/docs/netdata-agent/resource-utilization) ; [contrôle d'accès Netdata](https://learn.netdata.cloud/docs/security-and-privacy-design/access-control-and-feature-availability) ; [forum 5 nœuds](https://community.netdata.cloud/t/suddenly-local-dashboard-is-limited-to-5-nodes/7111).

**Comparatifs et témoignages** : [selfhosting.sh tableaux de bord](https://selfhosting.sh/best/dashboards/) ; [selfhosting.sh supervision](https://selfhosting.sh/best/monitoring/) ; [selfhosting.sh Netdata vs Beszel](https://selfhosting.sh/compare/netdata-vs-beszel/) ; [futurepicker](https://futurepicker.com/en/beszel-vs-netdata-vs-uptime-kuma-lightweight-server-monitoring-2026-en/) ; [codeshrew](https://codeshrew.github.io/ai-lab-notes/posts/2026-02-08_homepage-dashboards-self-hosters-comparison) ; [Virtualization Howto](https://www.virtualizationhowto.com/2026/06/why-i-never-bought-into-the-home-lab-dashboard-trend/) ; [Yahoo Tech / How-To Geek](https://tech.yahoo.com/computing/articles/created-detailed-dashboard-self-hosted-140024627.html).
