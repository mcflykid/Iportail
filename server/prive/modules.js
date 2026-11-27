// Les manifestes livrés avec le code indiquent ce qui est installé. Les données modifiables du portail ne contiennent aucun module exécutable.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { creerStatique } from '../statique.js';

const charger = createRequire(import.meta.url);

// La version commune évite de charger deux instances de la connexion et de ses jetons CSRF.
export function dossiersInterfaces(racine) {
  if (!existsSync(racine)) return [];
  return readdirSync(racine, { withFileTypes: true }).filter(e => e.isDirectory())
    .map(e => join(racine, e.name, 'portail')).filter(chemin => existsSync(chemin)).sort();
}

export function creerModules({ racine, env, dossierDonnees, journal, versionWeb, publicSeulement = false }) {
  const ignores = new Set((env.MODULES_DESACTIVES || '').split(',').map(id => id.trim()));
  const modules = new Map();
  if (!existsSync(racine)) return modules;
  for (const entree of readdirSync(racine, { withFileTypes: true })) {
    const id = entree.name;
    if (!entree.isDirectory() || !/^[a-z][a-z0-9-]*$/.test(id) || ignores.has(id)) continue;
    const dossier = join(racine, id);
    const fichier = join(dossier, 'manifest.json');
    if (!existsSync(fichier)) continue;
    try {
      const meta = JSON.parse(readFileSync(fichier, 'utf8'));
      if (meta.id !== id || !['publique', 'privee'].includes(meta.portee)) throw new Error();
      if (publicSeulement && meta.portee !== 'publique') continue;
      let instance = {};
      if (!publicSeulement && existsSync(join(dossier, 'module.mjs'))) {
        const api = charger(join(dossier, 'module.mjs'));
        instance = api.creerModule ? api.creerModule({ env, dossierDonnees, journal }) : api;
        if (!instance) continue;
      }
      modules.set(id, { ...instance, portee: meta.portee, servirInterface: existsSync(join(dossier, 'portail'))
        ? creerStatique(join(dossier, 'portail'), { cache: 'private, no-cache', version: versionWeb }) : null });
    } catch {
      journal('[modules] Impossible de charger le module ' + id + '.');
    }
  }
  return modules;
}

// Les chemins historiques restent réservés lorsque le dossier de l’application a été retiré.
export function proprietaireRoute(p) {
  // Les routes racine d’Actualités servent aussi les widgets ; seule sa gestion appartient à l’app.
  if (/^\/admin\/api\/prive\/actualites\//.test(p)) return 'actualites';
  if (/^\/(?:admin\/api\/prive\/fichiers|(?:api\/)?partage)(?:\/|$)/.test(p)) return 'fichiers';
  if (p === '/admin/api/prive/maison/activite') return 'maison';
  // Les données Enedis et l’énergie Maison sont aussi lues par des widgets sans icône d’app.
  return null;
}
