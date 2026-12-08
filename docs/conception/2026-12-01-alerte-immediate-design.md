# Alerte immédiate de connexion — conception

## Intention

Le propriétaire veut être prévenu tout de suite, et pas seulement à sa prochaine visite, dans trois cas :

- quelqu’un se connecte en administrateur depuis un appareil ou un navigateur inconnu ;
- des échecs de connexion s’enchaînent ;
- quelqu’un coupe les alertes de sécurité.

Ce dernier cas est un complément de l’orchestrateur : un intrus ne doit pas pouvoir couper les alertes en silence. Cette PR s’empile sur #532 (journal inaltérable), dont elle réutilise le repère d’appareil et le journal.

## Décisions

1. **Nouvel appareil.** Une connexion réussie dont le repère d’appareil (cookie `iportail_repere`, voir #532) n’a pas été vu depuis 30 jours déclenche le type `connexion-nouvel-appareil`, de gravité « avertissement », à la place de `connexion`.
   - Les repères connus sont gardés dans la table `appareils (cle, vu)` de la base du journal : seulement l’empreinte HMAC, 30 jours au plus, 256 appareils au plus.
   - Une fenêtre privée, un navigateur neuf ou des cookies effacés comptent comme un nouvel appareil. C’est voulu : « autre navigateur » fait partie de l’exigence.
2. **Échecs rapprochés.** Le type `echecs-rapproches`, de gravité « critique », se déclenche quand 5 refus ou limitations surviennent en 10 minutes, toutes adresses confondues. Il est envoyé au plus une fois par quart d’heure, avec le nombre d’échecs.
3. **Alertes réduites.** Le type `alertes-reduites`, de gravité « critique », se déclenche quand un enregistrement de la disposition réduit les alertes de sécurité. Sont concernés :
   - l’interrupteur général, le Centre, les bannières ou Discord ;
   - la source Sécurité, côté Centre, bannière ou pastille ;
   - le thème Sécurité ou son Discord ;
   - les alertes historiques de connexion ou d’échecs ;
   - l’activation du mode silencieux.

   L’alerte part **avec les réglages encore en vigueur**, avant l’enregistrement. Un événement `reglage` entre aussi dans le journal inaltérable, sur budget horaire propre (60 lignes détaillées par heure).
4. **Contenu.** Chaque alerte donne :
   - la date ;
   - l’appareil estimé ;
   - le lieu approximatif, ou à défaut la provenance (réseau local, Internet) ;
   - la méthode (mot de passe, double authentification).

   Ces informations passent par un détail **fermé et validé** : appareil pris dans la liste connue, navigateur selon un motif strict, lieu limité aux lettres, et méthode dans une liste fermée. Il n’y a jamais d’adresse IP, de nom de compte, de cookie ni de jeton. C’est la règle commune avec l’app Notifications pour le centre de notifications.
5. **Canaux.** Les trois types rejoignent la source et le thème « Sécurité ». Les réglages existants (Centre, bannière, pastille, Discord du thème Sécurité) choisissent donc les canaux, et tout est **activé par défaut**. Discord n’est utilisé que s’il est configuré.
   - Ces entrées sont toujours ajoutées à l’historique, masquées si le Centre est coupé (règle de l’app Notifications).
   - Elles ne s’effacent pas à la main (type de sécurité).
6. **Limite de fréquence.** Au plus une alerte par type et par minute pour Discord. Les échecs rapprochés sont limités à une alerte par quart d’heure. Le journal garde tout dans tous les cas.

## Non-objectifs

Verrouillage progressif (PR C), sessions actives (PR B).
