# Règles d’interface et de vérification

Résumé et autres règles : [AGENTS.md](../../AGENTS.md).

## Interface et vérification

Pour toute nouvelle interface ou refonte, suivre le [canevas du portail de gestion](../direction-artistique.md). Le widget résume, l’app donne accès aux détails et aux options avancées. Vérifier les parcours existants et les infobulles.

Pour les changements d’interface, parcourir les écrans aux formats téléphone, tablette et bureau, en clair et sombre. Vérifier les libellés, les débordements, la navigation clavier, le tactile et le retour de focus. Les infobulles doivent rester lisibles aux bords, décrire la bonne donnée et se fermer de manière prévisible.

Consulter Modern Web Guidance avant un changement HTML, CSS ou JavaScript côté navigateur. Privilégier les API natives éprouvées et prévoir un repli local pour les interactions qui dépendent d’une API plus récente, en particulier dans Safari sur iPad.

Pour chaque bug confirmé, ouvrir une issue avec une reproduction sur données fictives, le résultat attendu et le test de régression. Fermer l’issue après vérification du correctif dans le dépôt. Avant de supprimer du code supposé orphelin, vérifier les imports dynamiques, les routes publiques et privées ainsi que les usages des widgets.

Lancer `npm run lint` (Biome, code de sortie 0) et la suite Node avant de terminer. Un fichier source ne dépasse pas 1000 lignes (`test/taille-fichiers.test.js`) : découper plutôt que d’agrandir. Les générateurs `outils/nouveau/` créent app, widget et source conformes. Pour un changement de lecteur Python, exécuter aussi ses tests et vérifier les widgets concernés dans le navigateur. Distinguer dans le compte rendu les résultats simulés et les essais sur du matériel réel.

Les recettes cherchent Playwright dans les modules locaux et le cache npx, et Chromium dans les caches Playwright de macOS et Linux. Pour les installer, lancer `npx -y --package=@playwright/test playwright install chromium`. Les chemins explicites `PLAYWRIGHT_MODULE` et `CHROMIUM_BIN` restent prioritaires.

Pour toute modification de l’Atelier, `npm run verifier` lance aussi `node outils/python-atelier.mjs`. Au premier passage, cet outil crée un venv dans le cache utilisateur et installe les versions exactes de `modules/atelier3d/serveur/requirements.txt`. Un changement de Python ou de ce fichier crée un nouveau venv. Prévoir Python 3.11 ou plus récent avec venv et un accès à l’index de paquets au premier passage. `PYTHON` permet de choisir l’interpréteur.
