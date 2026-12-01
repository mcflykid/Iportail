# Notes de version

## 0.2.29

- **Widgets.** Les mesures compatibles s’actualisent à un rythme partagé qui peut descendre à cinq secondes. Le widget Sonarr sollicite moins le service lorsque ses statistiques suffisent. (#145, #176)
- **Région.** Le portail tient compte de la langue et du fuseau du navigateur pour les formats automatiques. Le fuseau choisi s’applique aussi aux dates des consoles. (#155)
- **Interface.** Les commandes tactiles restent plus faciles à atteindre avec le zoom du portail. La rubrique « Nouveautés » est mise en avant, et les apps natives, le Guide et les dossiers reçoivent de nouvelles icônes. (#248, #151, #199)
- **Atelier 3D.** Suivez les bobines par emplacement ACE. L’atelier indique quand la connexion MQTT répond ou reste silencieuse. Les poids en grammes s’affichent lorsque les données nécessaires sont disponibles. (#235, #236, #237)
- **Première installation.** Un guide explique comment démarrer le portail et conserver ses données. L’assistant de création du compte protège le code d’installation et exige un second facteur en production. Le parcours d’une instance vierge est testé dans Chromium et WebKit. (#180, #232, #233)
- **Sécurité et stockage.** L’image exclut les fichiers d’état privés et vérifie les empreintes des dépendances installées. L’administration dispose d’un profil HTTPS avec des hôtes et relais explicites. Le portail attend un proxy Docker qui filtre les réponses, et les intégrations privées utilisent des destinations déclarées. Fichiers borne les transferts et conserve une réserve de disque. (#178, #240 à #244)

## 0.2.28

- **Atelier 3D.** Retrouvez l’historique Cloud de la Kobra sélectionnée, avec recherche par nom, filtre d’état sur la page affichée et pagination. Le Résumé présente les statistiques transmises par Anycubic. Des jauges indiquent l’avancement de l’impression et le filament restant dans chaque emplacement ACE lorsque ces données sont disponibles. (#98)
- **Certificats MQTT.** Dans les Réglages de l’Atelier 3D, la section « Certificats MQTT » permet de récupérer ou de remplacer les certificats utilisés pour la connexion à Anycubic. Le suivi propose aussi la récupération si les fichiers manquent. Après l’installation, seul le lecteur de l’Atelier redémarre. Si plusieurs Kobra sont associées, choisissez à nouveau celle à afficher. (#131)
- **Widgets Docker.** Les cartes des conteneurs retrouvent le fond translucide commun aux autres widgets, en thème clair et sombre. (#134)
- **Journal des connexions.** Dans les Réglages, le Journal présente un bilan sur 24 heures et 7 jours, les sessions actives et un historique paginé. Une fiche par événement indique les détails disponibles, comme l’heure, l’appareil et le navigateur. (#139)
- **Réseau et Freebox.** La carte représente les ports Ethernet détectés, place le switch Netgear sur le port Freebox configuré et regroupe les deux liens d’un NAS agrégé. Les appareils derrière le switch peuvent apparaître sur sa branche quand leur port exact est inconnu. (#138)
- **Maison et Énergie.** Le bilan affiche aujourd’hui, hier et le mois en cours, ainsi que la dernière mise à jour Linky. Les graphiques précisent les dates, les unités et les moyennes. Si le tarif Enedis manque, le prix du kWh peut être saisi pour estimer le coût hors abonnement. (#143)
- **Fermer Maison.** La croix propre à Maison disparaît. Utilisez le trait d’accueil en plein écran, la commande « Fermer » en mode Fenêtres ou la touche Échap. À la fermeture, le focus revient à l’icône qui a ouvert Maison. (#152)
- **App Store.** Réglages > Apps permet de découvrir les modules, de parcourir les catégories, de rechercher une app et de retrouver les apps installées. Chaque fiche présente les prérequis, les dépendances et la version. Les modules optionnels peuvent être désinstallés en conservant leurs données. (#135)
- **Imprimante HP.** HP devient installable depuis Réglages > Apps sur un portail neuf. Les installations existantes conservent leurs données, leurs raccourcis et l’état d’activation de HP. Le widget d’encre reste disponible si l’app est retirée. (#154)
- **Widget Sonarr.** Les formats moyen et grand affichent huit mesures : CPU, mémoire, débit entrant et sortant, épisodes recherchés et manquants, téléchargements en attente et séries. Le petit format conserve ses quatre mesures. (#136)
- **Fichiers.** À l’ouverture, l’app vérifie que le dossier de fichiers est séparé des données privées du portail. Elle refuse les dossiers qui se recouvrent, y compris si un autre chemin désigne le même dossier. (#156)
- **Administration.** Le mode sans mot de passe est réservé aux essais locaux. En production, la connexion est obligatoire. Pour afficher une clé du coffre ou exporter les clés, il faut avoir ouvert une session avec son compte. L’export demande aussi le mot de passe. (#127, #128)
- **Protection des actions dans les apps.** Quand une action modifie des données, Iportail vérifie désormais un jeton lié à votre session. Ce contrôle protège contre les demandes lancées à votre insu depuis un autre site. (#153)
- **Entretien du portail.** Le code de l’Atelier 3D, du catalogue, de la supervision et de plusieurs apps a été simplifié. Cela concerne notamment Serveur, HP, Freebox, Xbox, PlayStation, Horloge et Maison. Ces nettoyages conservent les fonctions existantes. (#95, #96, #97)
- **Contributions GitHub.** Des formulaires en français aident à signaler un bug ou proposer une amélioration. Un modèle de demande de modification aide à indiquer les vérifications effectuées. (#122)
