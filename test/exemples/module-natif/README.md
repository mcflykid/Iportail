# Exemple de module natif privé

Cet inventaire affiche deux matériaux fictifs et leurs quantités. Le dossier est prévu
pour le registre iPortail **0.2.17** de la PR [#88](https://github.com/mcflykid/Iportail/pull/88)
(`4215570`). Le contrat de [#86](https://github.com/mcflykid/Iportail/issues/86)
déclare séparément la portée du module et l’exigence d’une session réelle.

## Exécuter l’exemple

Depuis la racine d’une copie de la 0.2.17, avec Node 22.13 ou ultérieur :

```sh
node --test test/exemples/module-natif/tests/module.test.js
```

Les tests montent le dossier dans une racine temporaire passée à `creerApplication`,
avec le module public Horloge comme témoin. Ils interrogent le vrai serveur HTTP sur
la boucle locale avec une session créée par son authentification. Ils vérifient
le catalogue, la page et le CSS avec et sans session, le rôle public, ainsi que les
deux modes de retrait. `npm test` lance la suite du dépôt. Le script de tests de
la 0.2.17 découvre les tests à la racine de `test/` et ceux des modules installés,
donc la commande ciblée lance les tests d’intégration imbriqués de cet exemple.

Pour ouvrir la page à la main, effectuer ces étapes dans une **copie jetable de la 0.2.17** :

```sh
mkdir modules/module-natif
cp test/exemples/module-natif/{manifest.json,module.mjs,inventaire.json} modules/module-natif/
cp -R test/exemples/module-natif/portail modules/module-natif/
DATA_DIR="$(mktemp -d)" ROLE=unique HOTE_ADMIN=127.0.0.1 npm start
```

Ouvrir `http://127.0.0.1:8081/admin/`, suivre l’installation initiale et
ouvrir une session avec un compte de test. Dans le même navigateur, ouvrir
`http://127.0.0.1:8081/admin/api/prive/module-natif/inventaire`. Le registre
découvre le module et le fait figurer au catalogue privé. Cette interface est
accessible par son URL et utilise un lien HTML vers l’accueil. Un lanceur sur
l’accueil demanderait le raccordement de l’interface au portail.

## Adapter le module

- **Identifiant et libellé.** Choisir un identifiant unique qui commence par une
  lettre minuscule et se poursuit avec des minuscules, des chiffres ou des tirets.
  Mettre la même valeur dans le nom du dossier sous `modules/` et dans
  `manifest.json`. `nom` documente le libellé du module et sert ici de titre
  à la page. La route et l’URL de la feuille de style réutilisent l’identifiant.
- **Portée et session.** Pour une interface privée, conserver `portee: "privee"`
  et `sessionReelle: true` afin que catalogue et ressources exigent une session
  même si l’accès local sans mot de passe est activé. Une interface destinée aux
  visiteurs peut déclarer `"publique"` pour ses ressources. Le routage des
  gestionnaires `module.mjs` reste réservé à l’entrée admin et exige une session
  réelle dans les deux cas. Garder les données privées côté serveur.
- **Routes.** `creerModule()` renvoie `accepte(chemin)` et
  `servir(req, res)`. Conserver un chemin exact sous
  `/admin/api/prive/<id>/` pour éviter les collisions. Cet exemple sert une
  page en lecture seule avec `GET` et `HEAD`. Pour ajouter une écriture,
  adapter la validation côté serveur, déclarer `exigeCsrf(chemin)` et couvrir
  l’origine, le jeton CSRF et les refus dans les tests.
- **Interface, ressources et données.** Le gestionnaire rend le document HTML
  depuis `portail/inventaire.mjs`. Le registre sert les fichiers `.js` et
  `.css` de premier niveau au chemin `/app/modules/<id>/<fichier>`. Le JSON
  fictif reste à côté de `module.mjs`, qui le lit côté serveur. Pour des données
  d’exécution, utiliser `dossierDonnees` fourni à `creerModule`.
- **Tests.** Reprendre les assertions de `tests/module.test.js` dans
  `modules/<id>/tests/` en adaptant leurs imports vers le socle et la fixture,
  les URL, l’identifiant et les données. Le test d’absence par défaut concerne
  l’exemple du dépôt. Pour un nouveau module livré, vérifier sa découverte et
  garder les scénarios d’absence dans la racine temporaire.

## Désactiver ou omettre

Dans la copie jetable où le module est installé, redémarrer avec
`MODULES_DESACTIVES=module-natif` (ou ajouter cet identifiant aux valeurs séparées
par des virgules). Le registre le retire du catalogue actif. Sa page privée et
son CSS renvoient 404 avec une session valide. Retirer le dossier de
`modules/` de la copie ou du contexte de construction produit le même résultat.
La recette vérifie que la santé du serveur et les ressources publiques
d’Horloge répondent toujours.

Dans le dépôt, le modèle reste sous `test/exemples/`, hors de la découverte
par défaut sous `modules/`. Le `Dockerfile` copie `modules/` et le fichier
`.dockerignore` exclut `test/` du contexte. Le modèle est donc absent de
l’image standard.

## Références de conception

Le rapport comparatif sur douze dépôts présente Stackyard, qui garde manifeste,
vues et démo près du widget et vérifie leurs liens dans ses tests. L’exemple
iPortail reprend cette proximité sous les conventions de son propre registre.
[Tests de manifestes Stackyard](https://github.com/SandObserver/Stackyard/blob/48a0370e306de0749430b07f7766709119d2d051/api/test/widget-manifests.test.js)

L’étude CasaOS documente la séparation entre identité de catalogue,
présentation et recette de déploiement. Ici, le manifeste natif porte seulement
l’identité, le libellé et les règles de visibilité reconnues par iPortail.
La route, le rendu et les données restent dans les fichiers du module.
[Spécification des sorties CasaOS AppStore v2](https://github.com/IceWhaleTech/CasaOS-AppStore/blob/07178f6d2c2797bd93e4260ba72f3ee972b1041e/docs/specs/build-output.md)
