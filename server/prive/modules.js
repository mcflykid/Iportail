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

// Informations facultatives du catalogue d’apps. Un champ invalide est ignoré : il ne retire jamais le module.
const textes = (v, n) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 160)).slice(0, n);
function lireFiche(meta) {
  const texte = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  return {
    nom: texte(meta.libelle, 60) || texte(meta.nom, 60) || meta.id, description: texte(meta.description, 240), categorie: texte(meta.categorie, 30) || 'Autres',
    sousTitre: texte(meta.sousTitre, 90),
    aLaUne: meta.aLaUne === true,
    nouveautes: textes(meta.nouveautes, 8),
    donnees: textes(meta.donnees, 10),
    emplacementDonnees: texte(meta.emplacementDonnees, 160),
    accesReseau: textes(meta.accesReseau, 8),
    reglagesEffacables: meta.reglagesEffacables === true,
    version: typeof meta.version === 'string' && /^\d+\.\d+\.\d+$/.test(meta.version) ? meta.version : null,
    iportailMin: typeof meta.iportailMin === 'string' && /^\d+\.\d+\.\d+$/.test(meta.iportailMin) ? meta.iportailMin : null,
    prerequis: textes(meta.prerequis, 8), widgets: textes(meta.widgets, 12),
    dependances: textes(meta.dependances, 8).filter(identifiantModuleValide), indispensable: meta.indispensable === true,
  };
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
      if (meta.activationAChaud !== undefined && typeof meta.activationAChaud !== 'boolean') throw new Error();
      // Point d’extension de la recherche universelle : `"recherche": { "type": "Article" }`. Une déclaration invalide est ignorée.
      const typeRecherche = typeof meta.recherche?.type === 'string' ? meta.recherche.type.trim().slice(0, 30) : '';
      manifestes.set(id, { portee: meta.portee, sessionReelle: meta.sessionReelle === true, recherche: typeRecherche ? { type: typeRecherche } : null,
        activationAChaud: meta.activationAChaud === true, fiche: lireFiche(meta), dossier: join(racine, id) });
    } catch {
      journal('[modules] Impossible de charger le module ' + id + '.');
    }
  }
  return manifestes;
}

export function creerModules({ racine, env, dossierDonnees, journal, journalAtelier, versionWeb, versionPortail, coffreAtelier3d, coffreCompteAtelier3d, coffreFilaments, effacerCompteCoffreAtelier3d, lireAdresseFreebox,
  lireAdresseGluetun, lireCleGluetun, accesAirvpn, accesNotifications, importerNotificationsAtelier, lireAccesPlex, lireJeuConsole, publicSeulement = false,
  manifestes = lireManifestesModules(racine, journal), desactives = new Set() }) {
  const ignores = new Set([...(env.MODULES_DESACTIVES || '').split(',').map(id => id.trim()), ...desactives]);
  const modules = new Map();
  const enAttente = new Map([...manifestes].filter(([id, meta]) =>
    !ignores.has(id) && (!publicSeulement || meta.portee === 'publique')));
  while (enAttente.size) {
    const restants = enAttente.size;
    for (const [id, meta] of enAttente) {
      if ((meta.fiche?.dependances ?? []).some(dependance => !modules.has(dependance))) continue;
      enAttente.delete(id);
      const instance = creerModule(id, meta, { racine, env, dossierDonnees, journal, journalAtelier, versionWeb, versionPortail,
        coffreAtelier3d, coffreCompteAtelier3d, coffreFilaments, effacerCompteCoffreAtelier3d, lireAdresseFreebox, lireAdresseGluetun, lireCleGluetun, accesAirvpn, accesNotifications, importerNotificationsAtelier, lireAccesPlex, lireJeuConsole, publicSeulement });
      if (instance) modules.set(id, instance);
    }
    // Une dépendance exclue, défaillante ou cyclique laisse le module hors du registre.
    if (enAttente.size === restants) break;
  }
  return modules;
}

// Instancie un seul module. Le dossier vient du manifeste : intégré (modules/) ou distribué avec l’image.
export function creerModule(id, meta, { racine, env, dossierDonnees, journal, journalAtelier, versionWeb, versionPortail, coffreAtelier3d, coffreCompteAtelier3d, coffreFilaments, effacerCompteCoffreAtelier3d, lireAdresseFreebox,
  lireAdresseGluetun, lireCleGluetun, accesAirvpn, accesNotifications, importerNotificationsAtelier, lireAccesPlex, lireJeuConsole, publicSeulement = false }) {
  const dossier = meta.dossier ?? join(racine, id);
  try {
    let instance = {};
    if (!publicSeulement && existsSync(join(dossier, 'module.mjs'))) {
      const api = charger(join(dossier, 'module.mjs'));
      instance = api.creerModule ? api.creerModule({ env, dossierDonnees, journal, versionPortail,
        ...(id === 'atelier3d' && { journalAtelier, coffreAtelier3d, coffreCompteAtelier3d, coffreFilaments, effacerCompteCoffreAtelier3d, importerNotificationsAtelier }),
        ...(id === 'freebox' && { lireAdresseFreebox }),
        ...(id === 'airvpn' && { lireAdresseGluetun, lireCleGluetun, accesAirvpn }),
        ...(id === 'notifications' && { accesNotifications }),
        ...(id === 'musique' && { lireAccesPlex }), ...((id === 'xbox' || id === 'playstation') && { lireJeuConsole }) }) : api;
      if (!instance) return null;
    }
    return { ...instance, ...meta, servirInterface: existsSync(join(dossier, 'portail'))
      ? creerStatique(join(dossier, 'portail'), { cache: 'private, no-cache', version: versionWeb }) : null };
  } catch {
    journal('[modules] Impossible de charger le module ' + id + '.');
    return null;
  }
}

// Les chemins historiques restent réservés lorsque le dossier de l’application a été retiré.
export function proprietaireRoute(p) {
  // Les routes racine d’Actualités servent aussi les widgets ; seule sa gestion appartient à l’app.
  if (/^\/admin\/api\/prive\/actualites\//.test(p)) return 'actualites';
  if (/^\/(?:admin\/api\/prive\/fichiers|(?:api\/)?partage)(?:\/|$)/.test(p)) return 'fichiers';
  if (p === '/admin/api/prive/freebox/switch') return 'freebox';
  if (/^\/admin\/api\/prive\/notifications\/(?:historique|pauses)(?:\/|$)/.test(p)) return 'notifications';
  if (p === '/admin/api/prive/maison/activite') return 'maison';
  if (p === '/admin/api/prive/freebox/wifi' || p === '/admin/api/prive/freebox/wifi/occupation') return 'freebox';
  if (p.startsWith('/admin/api/prive/airvpn/')) return 'airvpn';
  if (/^\/admin\/api\/prive\/(xbox|playstation)\/jeu\//.test(p)) return p.split('/')[4];
  if (p.startsWith('/admin/api/prive/musique/') || p.startsWith('/api/musique/')) return 'musique';
  // Les données Enedis et l’énergie Maison sont aussi lues par des widgets sans icône d’app.
  return null;
}
