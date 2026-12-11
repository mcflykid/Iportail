// Les appelants choisissent un écran ou un widget actif dans la projection reçue du serveur.
const version = new URL(import.meta.url).search;

export function cheminScriptModuleValide(id, chemin) {
  if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(id) || typeof chemin !== 'string') return false;
  const racine = '/app/modules/' + id + '/';
  return chemin.startsWith(racine) && /^(?:widgets\/)?[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.js$/.test(chemin.slice(racine.length));
}

export async function chargerScriptModule(id, chemin) {
  if (!cheminScriptModuleValide(id, chemin)) throw new Error('Script de module invalide.');
  return import(chemin + version);
}
