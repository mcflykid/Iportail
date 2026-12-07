---
name: iportail-sources-techniques
description: "Vérifier une API, un format ou une donnée web externe dont dépend une intégration Iportail. Produire une référence versionnée et un exemple synthétique reproductible."
---

# Sources techniques

1. Identifier la question précise, le composant consommateur et la version réellement livrée dans le manifeste, le fichier de verrouillage ou l’image. Retrouver la documentation officielle ou le code de l’éditeur pour cette version.
2. Relever URL, version ou commit et date de consultation. Noter les champs obligatoires, unités, valeurs absentes, erreurs et limites dont dépend le lecteur. Vérifier chaque hypothèse dans la source.
3. Construire un échantillon fictif minimal dans les fixtures du module. Couvrir un cas normal et les anomalies qui changent le comportement. Documenter les droits si des données tierces doivent être redistribuées.
4. Pour vérifier le contrat navigateur, relever la version dans [l’action de qualification](../../../.github/actions/navigateurs/action.yml), consulter la [documentation Playwright](https://playwright.dev/docs/best-practices) et rejouer la [recette concernée](../iportail-tests-navigateur/SKILL.md). Indiquer dans la PR la provenance et le résultat de l’essai. Conserver hors Git les réponses personnelles du service.
