function echapperTexte(valeur) {
  return String(valeur).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function rendreInventaire({ id, nom }, inventaire) {
  const titre = echapperTexte(nom);
  const lignes = inventaire.map(({ nom, quantite }) =>
    `      <dt>${echapperTexte(nom)}</dt><dd>${echapperTexte(quantite)}</dd>`).join('\n');

  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${titre}</title>
  <link rel="stylesheet" href="/app/modules/${id}/inventaire.css">
</head>
<body>
  <main>
    <h1>${titre}</h1>
    <p>Quantités fictives par matériau.</p>
    <dl>
${lignes}
    </dl>
    <a href="/">Retour à l’accueil</a>
  </main>
</body>
</html>`;
}
