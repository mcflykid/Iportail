# Module Synology

Application privée indépendante pour consulter un NAS Synology depuis le portail.

## Contrat

- L’interface lit `GET /admin/api/prive/serveur/synology`, la même projection privée que les widgets.
- Les onglets regroupent les mesures générales, les volumes et disques, puis les autres sections DSM disponibles. Les valeurs absentes restent indiquées comme telles.
- Le lien « Ouvrir DSM » cible `GET /admin/api/prive/synology/dsm` dans un nouvel onglet. Le routage des modules exige déjà une session réelle.
- Le serveur choisit `SYNOLOGY_DSM_URL`, puis `SYNOLOGY_URL` si la première est inutilisable. Les URL avec identifiant, requête ou fragment sont refusées. HTTPS est accepté; HTTP n’est accepté que pour un hôte local. La requête du navigateur n’influence jamais la destination.

## Vérifications locales

- `node --test modules/synology/tests/module.test.js`
- `PLAYWRIGHT_MODULE=/chemin/vers/playwright/index.mjs node modules/synology/tests/synology-rendu.mjs`
- `PLAYWRIGHT_MODULE=/chemin/vers/playwright/index.mjs node modules/synology/tests/hauteurs-rendu.mjs` vérifie les six onglets dans la fenêtre du portail.

La recette navigateur utilise uniquement des mesures synthétiques et ne contacte pas DSM.
