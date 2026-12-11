import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Préfixe réservé : chemin absolu en minuscules, hors des fichiers statiques et des espaces entiers du socle.
const espacesPublicsDuPortail = new Set(['disposition', 'modules', 'recherche', 'widget', 'image', 'medias', 'vitrine', 'mentions-legales']);
export function routeValide(route, id) {
  if (typeof route !== 'string' || route.length > 120 || !/^(?:\/[a-z0-9-]+)+\/?$/.test(route)) return false;
  const chemin = route.replace(/\/$/, '');
  if (chemin.startsWith('/admin/api/prive/')) return true;
  // Les liens de partage sont un espace historique réservé, servi par le portail y compris hors session.
  if (chemin === '/api/partage' || chemin === '/partage') return true;
  const [, espace, proprietaire] = chemin.split('/');
  return espace === 'api' && proprietaire === id && !espacesPublicsDuPortail.has(proprietaire);
}

// La construction s’arrête si un préfixe livré ne peut pas être réservé. En développement,
// une app invalide est isolée par le registre et les autres restent disponibles.
export function lireRoutesReservees(racine, { strict = true } = {}) {
  const routes = new Map();
  if (!strict && !existsSync(racine)) return {};
  for (const entree of readdirSync(racine, { withFileTypes: true })) {
    const id = entree.name, fichier = join(racine, id, 'manifest.json');
    if (!entree.isDirectory() || !/^[a-z][a-z0-9-]*$/.test(id) || !existsSync(fichier)) continue;
    try {
      if (!lstatSync(fichier).isFile()) throw new Error();
      const m = JSON.parse(readFileSync(fichier, 'utf8'));
      const liste = typeof m.routes === 'string' ? [m.routes] : m.routes ?? [];
      if (m.id !== id || !Array.isArray(liste) || liste.length > 8 || new Set(liste).size !== liste.length || !liste.every(route => routeValide(route, id))) throw new Error();
      if (liste.length) routes.set(id, liste);
    } catch { if (strict) throw new Error('Routes du module invalides : ' + id); }
  }
  if (strict) {
    const proprietaires = new Map();
    for (const [id, liste] of routes) for (const prefixe of liste) {
      const cle = prefixe.replace(/\/$/, '');
      if (proprietaires.has(cle) && proprietaires.get(cle) !== id) throw new Error('Préfixe de module ambigu.');
      proprietaires.set(cle, id);
    }
  }
  return Object.fromEntries([...routes].sort(([a], [b]) => a.localeCompare(b, 'en')));
}
