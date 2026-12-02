// En-têtes d'une réponse HTTP brute, pour les bancs en mémoire des recettes Playwright.
// Un en-tête répété n'est jamais perdu : plusieurs Set-Cookie (session et appareil de confiance) restent séparés par
// un saut de ligne, comme Playwright les attend dans route.fulfill ; les autres valeurs répétées sont jointes par « , ».
export function lireEntetes(lignes) {
  const entetes = {};
  for (const ligne of lignes) {
    const i = ligne.indexOf(':');
    if (i < 0) continue;
    const nom = ligne.slice(0, i).trim().toLowerCase(), valeur = ligne.slice(i + 1).trim();
    entetes[nom] = nom in entetes ? entetes[nom] + (nom === 'set-cookie' ? '\n' : ', ') + valeur : valeur;
  }
  return entetes;
}
