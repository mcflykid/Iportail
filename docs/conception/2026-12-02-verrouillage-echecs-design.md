# Verrouillage progressif après échecs de connexion — conception

## Intention

Ralentir fortement une attaque par essais répétés (mot de passe ou code), y compris répartie sur plusieurs adresses, **sans** permettre à un tiers de bloquer durablement le propriétaire. Demande du propriétaire relayée par l’orchestrateur (PR C).

## Existant

- Le limiteur à fenêtre fixe de 15 minutes autorise 5 essais par adresse (IPv6 regroupée par /64), ou par appareil de confiance s’il en présente un.
- Un plafond global autorise 60 essais par quart d’heure pour tout Internet. Les appareils de confiance y échappent.
- Après 15 minutes, tout repart à zéro : un attaquant patient dispose de 480 essais par jour et par adresse.

## Décisions

1. **Par source** (adresse ou appareil de confiance) : le verrouillage reste fixé à 5 échecs, mais sa durée devient **progressive**.
   - Paliers : 15 min, 30 min, 1 h, 2 h, 4 h, 8 h, 16 h, puis 24 h au plus.
   - Après 24 h sans échec, la source revient au premier palier.
   - Le verrouillage d’une adresse ne gêne que cette adresse.
2. **Par compte** : 10 échecs en 15 minutes visant le nom d’administrateur, toutes adresses confondues, verrouillent le compte. Paliers : 5, 10, 20, 40, puis 60 minutes au plus. Après 24 h sans échec, le compte revient au premier palier.
   - Un appareil de confiance échappe à ce verrou, comme au plafond global.
   - Un essai avec un **code de secours** y échappe aussi : le propriétaire garde toujours un moyen d’entrer.
   - Le verrou se lève seul avec le temps.
3. **Code de secours** : il échappe au verrou du compte et au plafond global, mais pas au verrou de sa propre adresse. Aucun plafond global ne lui est appliqué : un tiers pourrait le saturer pour bloquer le propriétaire (relecture native). L’entropie et l’usage unique des codes bornent une recherche répartie.
7. **Périmètre** : le verrou progressif ne concerne que `POST /admin/api/connexion`. Les autres actions limitées (code d’installation, accès, appairage Hue, commandes de lumière…) gardent la fenêtre fixe de 5 essais par quart d’heure : une lampe hors ligne ne doit pas priver le propriétaire de commandes pendant des heures (relecture native).
4. **Alertes et journal** : chaque verrouillage d’adresse ou de compte inscrit une ligne « Tentative limitée » (`blocage`) au journal inaltérable et passe par l’alerte de sécurité existante `blocage` (critique, au plus une par minute).
5. **Message** : la réponse 429 garde `Retry-After` et indique l’attente en minutes. Si le compte est verrouillé, elle rappelle qu’un appareil de confiance ou un code de secours reste accepté. La feuille de connexion affiche ce message.
6. **Surveillance** : quand le compte est verrouillé, le Journal affiche « Compte protégé jusqu’à HH:MM ».

## Non-objectifs

- Les compteurs restent en mémoire, comme aujourd’hui : un redémarrage les remet à zéro, mais le journal garde toutes les tentatives.
- Pas de verrouillage définitif, ni de déblocage par une action d’administration.
