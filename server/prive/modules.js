// Les manifestes livrés avec le code indiquent ce qui est installé. Les données modifiables du portail ne contiennent aucun module exécutable.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { creerStatique } from '../statique.js';

const charger = createRequire(import.meta.url);
export const identifiantModuleValide = (id) => /^[a-z][a-z0-9-]*$/.test(id);

// La version commune évite de charger deux instances de la connexion et de ses jetons CSRF.
export function dossiersInterfaces(racine) {
  if (!existsSync(racine)) return [];
  return readdirSync(racine, { withFileTypes: true }).filter(e => e.isDirectory())
    .map(e => join(racine, e.name, 'portail')).filter(chemin => existsSync(chemin)).sort();
}

export function lireManifestesModules(racine, journal = () => {}) {
  const manifestes = new Map();
  if (!existsSync(racine)) return manifestes;
  for (const entree of readdirSync(racine, { withFileTypes: true })) {
    const id = entree.name;
    if (!entree.isDirectory() || !identifiantModuleValide(id)) continue;
    const fichier = join(racine, id, 'manifest.json');
    if (!existsSync(fichier)) continue;
    try {
      const meta = JSON.parse(readFileSync(fichier, 'utf8'));
      if (meta.id !== id || !['publique', 'privee'].includes(meta.portee)) throw new Error();
      if (meta.sessionReelle !== undefined && typeof meta.sessionReelle !== 'boolean') throw new Error();
      manifestes.set(id, { portee: meta.portee, sessionReelle: meta.sessionReelle === true });
    } catch {
      journal('[modules] Impossible de charger le module ' + id + '.');
    }
  }
  return manifestes;
}

export function creerModules({ racine, env, dossierDonnees, journal, versionWeb, publicSeulement = false,
  manifestes = lireManifestesModules(racine, journal) }) {
  const ignores = new Set((env.MODULES_DESACTIVES || '').split(',').map(id => id.trim()));
  const modules = new Map();
  for (const [id, meta] of manifestes) {
    if (ignores.has(id) || (publicSeulement && meta.portee !== 'publique')) continue;
    const dossier = join(racine, id);
    try {
      let instance = {};
      if (!publicSeulement && existsSync(join(dossier, 'module.mjs'))) {
        const api = charger(join(dossier, 'module.mjs'));
        instance = api.creerModule ? api.creerModule({ env, dossierDonnees, journal }) : api;
        if (!instance) continue;
      }
      modules.set(id, { ...instance, ...meta, servirInterface: existsSync(join(dossier, 'portail'))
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
