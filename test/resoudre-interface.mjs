// Chaque import du socle de l’interface doit résoudre le même fichier que dans le navigateur.
export function resolve(specifier, contexte, suivant) {
  if (specifier.startsWith('/app/')) {
    const fichier = new URL('../web/public/' + specifier.slice('/app/'.length), import.meta.url);
    return suivant(fichier.href, contexte);
  }
  return suivant(specifier, contexte);
}
