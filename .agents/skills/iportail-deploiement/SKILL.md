---
name: iportail-deploiement
description: "Préparer une release Iportail, vérifier une installation Compose, déployer dans un environnement autorisé ou restaurer la version précédente."
---

# Déploiement et retour arrière

1. Identifier le SHA intégré, la version, le digest de l’image, l’environnement visé et l’autorisation correspondante. Vérifier les résultats de la [qualification](../../../.github/workflows/qualification.yml) et les conditions du [workflow de release](../../../.github/workflows/release.yml).
2. Rejouer une installation neuve avec le [guide utilisateur](../../../docs/installation.md) et des données fictives. Vérifier la connexion, la recréation du conteneur, les réglages, les modules désactivés et le placement de leurs widgets.
3. Avant de basculer une instance réelle, relever les montages et le digest de l’image en service. Vérifier l’archive et répéter la restauration dans un espace distinct selon le [guide de sauvegarde](../../../docs/sauvegarde-volume.md).
4. Sur l’environnement autorisé, vérifier la santé, une session ordinaire et les parcours modifiés. Si la reprise exige l’ancien format, remettre l’image d’origine avec son volume compatible. Consigner séparément SHA intégré, image déployée et vérifications réelles.
