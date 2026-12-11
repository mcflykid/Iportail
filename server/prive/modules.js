// Les manifestes livrés avec le code indiquent ce qui est installé. Les données modifiables du portail ne contiennent aucun module exécutable.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { creerStatique } from '../statique.js';
import { CADENCES, PLANCHERS } from '../../web/public/cadences-sources.js';
export { manifestesReserves } from './routes-reservees.js';

const charger = createRequire(import.meta.url);
export const identifiantModuleValide = (id) => /^[a-z][a-z0-9-]*$/.test(id);
// Seule version vivante du contrat de module (docs/etude/architecture-modules.md, § 5.3).
const CONTRAT_MODULES = 1;
// « environnement » et « donnees-portail » sont des droits hérités, plus larges que le contrat : la liste des apps
// qui les déclarent est figée par test/contrat-modules.test.js et ne peut que diminuer.
export const PERMISSIONS = Object.freeze(['internet', 'reseau-local', 'coffre', 'stockage', 'sous-processus', 'environnement', 'donnees-portail']);
const CLE_COFFRE = /^[A-Z][A-Z0-9_]{1,63}$/;

// Champs du contrat qui touchent à la sécurité : une valeur invalide écarte le module au lieu d’être ignorée.
const liste = (v, valide, max) => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max || new Set(v).size !== v.length || !v.every(valide)) throw new Error();
  return v;
};
// Préfixe réservé : chemin absolu en minuscules, hors des fichiers statiques et des espaces entiers du socle.
const ESPACES_SOCLE = new Set(['/admin', '/admin/api', '/admin/api/prive', '/api', '/app', '/admin/app']);
const routeValide = (r) => typeof r === 'string' && r.length <= 120 && /^(?:\/[a-z0-9-]+)+\/?$/.test(r)
  && !ESPACES_SOCLE.has(r.replace(/\/$/, '')) && !/^\/(?:admin\/)?app\//.test(r);

// Champ « sources » (budget de rafraîchissement, étude § 5.5) : `{ "id", "cible": "local|maison|internet", "cadence": "<clé de
// CADENCES>" }`, avec `justification` (texte) si la cadence est plus rapide que le plancher de la cible, et `limite`
// `{ "appels", "fenetre" (secondes) }` si le fournisseur en impose une. Une déclaration invalide écarte le module.
const CHAMPS_SOURCE = new Set(['id', 'cible', 'cadence', 'justification', 'limite']);
const entier = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
function sourceDeclaree(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s) || !Object.keys(s).every((k) => CHAMPS_SOURCE.has(k))) return false;
  if (!identifiantModuleValide(s.id ?? '') || !Object.hasOwn(PLANCHERS, s.cible) || !Object.hasOwn(CADENCES, s.cadence)) return false;
  if (s.justification !== undefined && !(typeof s.justification === 'string' && s.justification.trim().length >= 10
    && s.justification.length <= 160)) return false;
  if (CADENCES[s.cadence] < PLANCHERS[s.cible] && s.justification === undefined) return false;
  const l = s.limite;
  return l === undefined || (l && typeof l === 'object' && Object.keys(l).length === 2
    && entier(l.appels, 1, 100_000) && entier(l.fenetre, 1, 86_400));
}
const lireSources = (v) => liste(v, sourceDeclaree, 16).map(({ id, cible, cadence, justification, limite }) => {
  const s = { id, cible, cadence, ...(justification && { justification: justification.trim() }) };
  return Object.freeze(limite ? { ...s, limite: Object.freeze({ appels: limite.appels, fenetre: limite.fenetre * 1000 }) } : s);
});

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
    ...(meta.iconeNative === true && { iconeNative: true }),
    aLaUne: meta.aLaUne === true,
    nouveautes: textes(meta.nouveautes, 8),
    donnees: textes(meta.donnees, 10),
    emplacementDonnees: texte(meta.emplacementDonnees, 160),
    accesReseau: textes(meta.accesReseau, 8),
    reglagesEffacables: meta.reglagesEffacables === true,
    version: typeof meta.version === 'string' && /^\d+\.\d+\.\d+$/.test(meta.version) ? meta.version : null,
    iportailMin: typeof meta.iportailMin === 'string' && /^\d+\.\d+\.\d+$/.test(meta.iportailMin) ? meta.iportailMin : null,
    prerequis: textes(meta.prerequis, 8), widgets: textes((Array.isArray(meta.widgets) ? meta.widgets : []).map((w) => w?.nom ?? w), 12),
    dependances: textes(meta.dependances, 8).filter(identifiantModuleValide), indispensable: meta.indispensable === true,
  };
}

// Widgets de l’app, forme détaillée du manifeste : { "id": "<type>", "nom": "…", "alias": ["<ancien type>"] }. Le rendu est
// portail/widgets/<id>.js ; l’identifiant et ses alias sont les types déjà enregistrés dans les dispositions (placements gardés).
// Une entrée texte (ancienne forme) ou sans fichier n’est qu’un libellé du catalogue.
const widgetsDeclares = (meta, dossier) => (Array.isArray(meta.widgets) ? meta.widgets : []).slice(0, 12)
  .filter((w) => identifiantModuleValide(w?.id ?? '') && existsSync(join(dossier, 'portail', 'widgets', w.id + '.js')))
  .map((w) => ({ id: w.id, feuilleWidget: existsSync(join(dossier, 'portail', 'widgets', w.id + '.css')), types: [w.id, ...(Array.isArray(w.alias) ? w.alias : []).filter(identifiantModuleValide).slice(0, 4)] }));

// Widgets des apps données, par type de placement : script et feuille servis sous /app/modules/<id>/. Le premier déclaré l’emporte.
export function widgetsDesModules(manifestes, ids) {
  const resultat = {};
  for (const id of ids) {
    const meta = manifestes.get(id);
    for (const w of meta?.widgets ?? []) {
      const base = `/app/modules/${id}`;
      const feuille = w.feuilleWidget ? `${base}/widgets/${w.id}.css` : meta.feuille ? `${base}/${id}.css` : null;
      for (const type of w.types) {
        resultat[type] ??= { module: id, script: `${base}/widgets/${w.id}.js`, feuille };
      }
    }
  }
  return resultat;
}

// Interface et actions contextuelles d’une app privée, découvertes sans charger son code dans les apps hôtes.
function lireInterfacePrivee(meta, fiche) {
  const ui = meta.interfacePrivee;
  if (!ui || meta.portee !== 'privee' || meta.sessionReelle !== true) return null;
  const actions = Object.fromEntries(Object.entries(ui.actions ?? {}).filter(([contexte, texte]) =>
    identifiantModuleValide(contexte) && typeof texte === 'string' && texte.trim() && texte.length <= 60).slice(0, 12));
  return { label: fiche.nom, categorie: fiche.categorie, iconeNative: fiche.iconeNative === true,
    sessionReelle: true, chemins: textes(ui.chemins, 8), actions,
    amorcesRecherche: textes(ui.amorcesRecherche, 24),
    moduleRecherche: typeof ui.moduleRecherche === 'string' && identifiantModuleValide(ui.moduleRecherche) ? ui.moduleRecherche : null };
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
      if (meta.contrat !== CONTRAT_MODULES) {
        journal('[modules] Contrat inconnu pour le module ' + id + '.');
        continue;
      }
      const permissions = liste(meta.permissions, (x) => PERMISSIONS.includes(x), PERMISSIONS.length);
      const cles = liste(meta.cles, (x) => typeof x === 'string' && CLE_COFFRE.test(x), 16);
      const routes = liste(typeof meta.routes === 'string' ? [meta.routes] : meta.routes, routeValide, 8);
      const sources = lireSources(meta.sources);
      if (new Set(sources.map((x) => x.id)).size !== sources.length) throw new Error();
      if (meta.sessionReelle !== undefined && typeof meta.sessionReelle !== 'boolean') throw new Error();
      if (meta.activationAChaud !== undefined && typeof meta.activationAChaud !== 'boolean') throw new Error();
      // Point d’extension de la recherche universelle : `"recherche": { "type": "Article" }`. Une déclaration invalide est ignorée.
      const typeRecherche = typeof meta.recherche?.type === 'string' ? meta.recherche.type.trim().slice(0, 30) : '';
      const fiche = lireFiche(meta);
      manifestes.set(id, { portee: meta.portee, sessionReelle: meta.sessionReelle === true, recherche: typeRecherche ? { type: typeRecherche } : null,
        interfacePrivee: lireInterfacePrivee(meta, fiche), activationAChaud: meta.activationAChaud === true, permissions, cles, routes, sources, fiche, dossier: join(racine, id),
        widgets: widgetsDeclares(meta, join(racine, id)), feuille: existsSync(join(racine, id, 'portail', id + '.css')) });
    } catch {
      journal('[modules] Impossible de charger le module ' + id + '.');
    }
  }
  return manifestes;
}

export function creerModules({ manifestes, desactives = new Set(), ...contexte }) {
  const { racine, env, journal, publicSeulement = false } = contexte;
  manifestes ??= lireManifestesModules(racine, journal);
  const ignores = new Set([...(env.MODULES_DESACTIVES || '').split(',').map(id => id.trim()), ...desactives]);
  const modules = new Map();
  const enAttente = new Map([...manifestes].filter(([id, meta]) =>
    !ignores.has(id) && (!publicSeulement || meta.portee === 'publique')));
  while (enAttente.size) {
    const restants = enAttente.size;
    for (const [id, meta] of enAttente) {
      if ((meta.fiche?.dependances ?? []).some(dependance => !modules.has(dependance))) continue;
      enAttente.delete(id);
      const instance = creerModule(id, meta, contexte);
      if (instance) modules.set(id, instance);
    }
    // Une dépendance exclue, défaillante ou cyclique laisse le module hors du registre.
    if (enAttente.size === restants) break;
  }
  return modules;
}

// Instancie un seul module. Le dossier vient du manifeste : intégré (modules/) ou distribué avec l’image.
// L’app reçoit ses outils selon ses permissions, et les accès propres que l’hôte lui réserve (`services[id]`).
export function creerModule(id, meta, contexte) {
  const { racine, journal, versionWeb, services = {}, publicSeulement = false } = contexte;
  const dossier = meta.dossier ?? join(racine, id);
  try {
    let instance = {};
    if (!publicSeulement && existsSync(join(dossier, 'module.mjs'))) {
      const api = charger(join(dossier, 'module.mjs'));
      // Chargés seulement avec un module.mjs : le rôle public n’ouvre ni le transport ni le stockage.
      const { creerOutils } = charger('./outils-modules.js');
      instance = api.creerModule
        ? api.creerModule({ ...(Object.hasOwn(services, id) ? services[id] : {}), ...creerOutils(id, meta, contexte) }) : api;
      if (!instance) return null;
    }
    // Point de branchement « sources » : sources.mjs, lectures sans écriture appelées par le socle. Chargé à la première
    // lecture, dans les deux rôles : le rôle public n’ouvre jamais module.mjs, mais il lit les sources des apps publiques.
    const fichierSources = join(dossier, 'sources.mjs');
    let sources;
    const chargerSources = existsSync(fichierSources) ? () => (sources ??= import(pathToFileURL(fichierSources).href)) : null;
    return { ...instance, ...meta, chargerSources, servirInterface: existsSync(join(dossier, 'portail'))
      ? creerStatique(join(dossier, 'portail'), { cache: 'private, no-cache', version: versionWeb }) : null };
  } catch {
    journal('[modules] Impossible de charger le module ' + id + '.');
    return null;
  }
}

// Un chemin appartient-il à l’un des préfixes réservés ? « /a/b/ » couvre ce qui suit ; « /a/b » couvre aussi « /a/b » lui-même.
export const dansRoutes = (routes, p) => (routes ?? []).some((r) => r.endsWith('/') ? p.startsWith(r) : p === r || p.startsWith(r + '/'));

// Propriétaire d’un chemin d’après le champ « routes » des manifestes. L’hôte y passe aussi les manifestes livrés avec
// l’image : un chemin reste réservé (404) quand son app est désactivée ou que son dossier a été retiré.
export function creerProprietaireRoute(...listes) {
  const prefixes = listes.flatMap((manifestes) => [...manifestes].flatMap(([id, meta]) => (meta.routes ?? []).map((r) => [r, id])))
    .sort(([a], [b]) => b.length - a.length);
  return (p) => prefixes.find(([r]) => dansRoutes([r], p))?.[1] ?? null;
}
