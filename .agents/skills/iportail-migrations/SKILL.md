---
name: iportail-migrations
description: "Modifier le format d’un volume ou la lecture d’anciennes données Iportail. Vérifier migration hors ligne, reprise après interruption, restauration et conservation des réglages."
---

# Migrations de données

1. Identifier les versions source et cible, le marqueur de stockage, les écrivains, les clés externes et les montages. Partir des [fixtures historiques](../../../test/exemples/migration-donnees) et du [guide du volume](../../../docs/migration-volume.md).
2. Depuis la racine, exécuter `node --test test/migration-volume.test.js test/exercice-restauration.test.js` sur les volumes temporaires des tests. Vérifier que les lectures anciennes, les données inconnues et les options désactivées sont conservées.
3. Couvrir la relance après succès et l’interruption avant publication du marqueur. Tester une restauration dans une destination neuve avec l’image d’origine. Consigner format, SHA et résultats du contrôle d’intégrité.
4. Pour une opération réelle autorisée, suivre l’ordre d’arrêt des écrivains, d’archivage, de restauration et de reprise décrit dans le [guide de sauvegarde](../../../docs/sauvegarde-volume.md).
