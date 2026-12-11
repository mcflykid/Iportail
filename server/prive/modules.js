// Les manifestes livrés avec le code indiquent ce qui est installé. Les données modifiables du portail ne contiennent aucun module exécutable.
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import paquet from '../../package.json' with { type: 'json' };
import { normaliserContributionsModule } from '../contributions-modules.js';
import { creerReceptionNotificationsModules } from '../supervision/contributions-modules.js';
import { versionAuMoins } from './version-modules.js';
import { modeleWidget } from '../widgets-modules.js';
import { routeValide } from './index-routes-modules.js';
import { lireInterface } from './interfaces-modules.js';
export { interfacesDesModules } from './interfaces-modules.js';
import { creerStatique } from '../statique.js';
import { CADENCES, PLANCHERS } from '../../web/public/cadences-sources.js';
export { manifestesReserves } from './routes-reservees.js';

const charger = createRequire(import.meta.url);
export const identifiantModuleValide = (id) => typeof id === 'string' && !Object.hasOwn(Object.prototype, id) && /^[a-z][a-z0-9-]*$/.test(id);
// Seule version vivante du contrat de module (docs/etude/architecture-modules.md, § 5.3).
const CONTRAT_MODULES = 1;
export const PERMISSIONS = Object.freeze(['internet', 'reseau-local', 'coffre', 'stockage', 'sous-processus', 'installation-locale', 'actions-modules']);
const CLE_COFFRE = /^[A-Z][A-Z0-9_]{1,63}$/;

// Champs du contrat qui touchent à la sécurité : une valeur invalide écarte le module au lieu d’être ignorée.
const liste = (v, valide, max) => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max || new Set(v).size !== v.length || !v.every(valide)) throw new Error();
  return v;
};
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
    .map(e => join(racine, e.name, 'portail')).filter(chemin => lstatSync(chemin, { throwIfNoEntry: false })?.isDirectory()).sort();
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
const estFichier = chemin => lstatSync(chemin, { throwIfNoEntry: false })?.isFile() === true;
const widgetsDeclares = (meta, dossier) => (Array.isArray(meta.widgets) ? meta.widgets : []).slice(0, 12)
  .filter((w) => identifiantModuleValide(w?.id ?? '') && estFichier(join(dossier, 'portail', 'widgets', w.id + '.js')))
  .map((w) => ({ id: w.id, ...modeleWidget(w), feuilleWidget: estFichier(join(dossier, 'portail', 'widgets', w.id + '.css')), types: [w.id, ...(Array.isArray(w.alias) ? w.alias : []).filter(identifiantModuleValide).slice(0, 4)] }));

// Widgets des apps données, par type de placement : script et feuille servis sous /app/modules/<id>/. Un type ambigu est indisponible.
export function widgetsDesModules(manifestes, ids) {
  const resultat = new Map(), actifs = new Set(ids);
  for (const [id, meta] of manifestes) {
    for (const w of meta?.widgets ?? []) {
      const base = `/app/modules/${id}`;
      const feuille = w.feuilleWidget ? `${base}/widgets/${w.id}.css` : meta.feuille ? `${base}/${id}.css` : null;
      for (const type of w.types) {
        resultat.set(type, resultat.has(type) ? null : { ...(w.formats && { id: w.id, nom: w.nom, formats: w.formats, variantes: w.variantes, prive: meta.portee === 'privee' }), module: id, script: `${base}/widgets/${w.id}.js`, feuille });
      }
    }
  }
  return Object.fromEntries([...resultat].filter(([, widget]) => widget && actifs.has(widget.module)));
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
      if (!lstatSync(fichier).isFile()) throw new Error();
      const dossier = join(racine, id);
      for (const nom of ['module.mjs', 'sources.mjs', 'portail', 'portail/widgets']) {
        const entree = lstatSync(join(dossier, nom), { throwIfNoEntry: false });
        if (entree && !(nom.endsWith('.mjs') ? entree.isFile() : entree.isDirectory())) throw new Error();
      }
      const meta = JSON.parse(readFileSync(fichier, 'utf8'));
      if (meta.id !== id || !['publique', 'privee'].includes(meta.portee)) throw new Error();
      if (meta.contrat !== CONTRAT_MODULES) {
        journal('[modules] Contrat inconnu pour le module ' + id + '.');
        continue;
      }
      if (meta.iportailMin !== undefined && (typeof meta.iportailMin !== 'string' || !/^\d+\.\d+\.\d+$/.test(meta.iportailMin) || meta.iportailMin.length > 40)) throw new Error();
      const permissions = liste(meta.permissions, (x) => PERMISSIONS.includes(x), PERMISSIONS.length);
      const cles = liste(meta.cles, (x) => typeof x === 'string' && CLE_COFFRE.test(x), 16);
      const routes = liste(typeof meta.routes === 'string' ? [meta.routes] : meta.routes, route => routeValide(route, id), 8);
      const sources = lireSources(meta.sources);
      if (new Set(sources.map((x) => x.id)).size !== sources.length) throw new Error();
      if (meta.lecturePublique !== undefined && (meta.lecturePublique !== true || meta.portee !== 'publique'
        || !existsSync(join(racine, id, 'sources.mjs')))) throw new Error();
      if (meta.cacheLecturePublique !== undefined && (!meta.lecturePublique || meta.cacheLecturePublique !== 'private, no-store')) throw new Error();
      if (meta.aliasLecturePublique !== undefined && (meta.aliasLecturePublique !== true || !meta.lecturePublique
        || !routeValide('/api/' + id, id))) throw new Error();
      if (meta.sessionReelle !== undefined && typeof meta.sessionReelle !== 'boolean') throw new Error();
      if (meta.activationAChaud !== undefined && typeof meta.activationAChaud !== 'boolean') throw new Error();
      // Point d’extension de la recherche universelle : `"recherche": { "type": "Article" }`. Une déclaration invalide est ignorée.
      const typeRecherche = typeof meta.recherche?.type === 'string' ? meta.recherche.type.trim().slice(0, 30) : '';
      const fiche = lireFiche(meta);
      manifestes.set(id, { ...lireInterface(meta, dossier), contributions: normaliserContributionsModule(meta), lecturePublique: meta.lecturePublique === true, cacheLecturePublique: meta.cacheLecturePublique ?? 'no-store', aliasLecturePublique: meta.aliasLecturePublique === true, portee: meta.portee, sessionReelle: meta.sessionReelle === true, recherche: typeRecherche ? { type: typeRecherche } : null,
        activationAChaud: meta.activationAChaud === true, permissions, cles, routes, sources, interfacePrivee: lireInterfacePrivee(meta, fiche), fiche, dossier,
        widgets: widgetsDeclares(meta, join(racine, id)), feuille: estFichier(join(racine, id, 'portail', id + '.css')) });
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
    if (meta.fiche?.iportailMin && !versionAuMoins(contexte.versionPortail ?? paquet.version, meta.fiche.iportailMin)) {
      journal?.('[modules] Version du portail incompatible pour ' + id + '.');
      return null;
    }
    let instance = {}, enregistree;
    const pilote = contexte.env?.IPORTAIL_ISOLER_FICHE_JEU === '1' && contexte.pilotesLecture?.get(id);
    if (pilote && !publicSeulement) {
      // La politique vient de l’hôte. Aucun autre point d’entrée du paquet ne doit ensuite être importé dans le cœur.
      if (meta.portee !== 'privee' || existsSync(join(dossier, 'sources.mjs'))) throw new Error();
      const { chargerPiloteLecture } = charger('./pilote-lecture.js');
      instance = chargerPiloteLecture(id, join(dossier, 'module.mjs'), pilote);
    } else if (!publicSeulement && existsSync(join(dossier, 'module.mjs'))) {
      const api = charger(join(dossier, 'module.mjs'));
      // Chargés seulement avec un module.mjs : le rôle public n’ouvre ni le transport ni le stockage.
      const { creerOutils } = charger('./outils-modules.js');
      const declarations = meta.contributions?.notifications;
      const recevoir = declarations && typeof contexte.notifier === 'function'
        ? creerReceptionNotificationsModules({ id, declarations, notifier: contexte.notifier }) : () => false;
      const emission = declarations && Object.keys(declarations).length ? {
        notifier: (type, detail) => !!enregistree && contexte.instanceActive?.(id, enregistree) === true && recevoir(type, detail),
      } : {};
      const propres = Object.hasOwn(services, id) ? services[id] : {};
      const servicesAutorises = meta.permissions?.includes('installation-locale') ? propres
        : Object.fromEntries(Object.entries(propres).filter(([nom]) => nom !== 'installationLocale'));
      instance = api.creerModule
        ? api.creerModule({ ...servicesAutorises, ...creerOutils(id, meta, contexte), ...emission }) : api;
      if (!instance) return null;
    }
    // Point de branchement « sources » : sources.mjs, lectures sans écriture appelées par le socle. Chargé à la première
    // lecture, dans les deux rôles : le rôle public n’ouvre jamais module.mjs, mais il lit les sources des apps publiques.
    const fichierSources = join(dossier, 'sources.mjs');
    let sources;
    const chargerSources = existsSync(fichierSources) ? () => (sources ??= import(pathToFileURL(fichierSources).href)) : null;
    const lecture = typeof instance.lecture === 'function' ? instance.lecture
      : Object.hasOwn(contexte.lectures ?? {}, id) ? contexte.lectures[id] : undefined;
    return enregistree = { ...instance, ...meta, lecture, chargerSources, servirInterface: existsSync(join(dossier, 'portail'))
      ? creerStatique(join(dossier, 'portail'), { cache: 'private, no-cache', version: versionWeb }) : null };
  } catch {
    journal('[modules] Impossible de charger le module ' + id + '.');
    return null;
  }
}

// Un chemin appartient-il à l’un des préfixes réservés ? « /a/b/ » couvre ce qui suit ; « /a/b » couvre aussi « /a/b » lui-même.
export const dansRoutes = (routes, p) => (routes ?? []).some((r) => r.endsWith('/') ? p.startsWith(r) : p === r || p.startsWith(r + '/'));

export function accepteRoutePublique(module, chemin) {
  return module?.portee === 'publique' && chemin.startsWith('/api/') && module.acceptePublic?.(chemin);
}

// Les lectures déclarées sont accessibles par leur adresse de module et, sur demande, par un alias.
export function resoudreLectureModule(modules, chemin) {
  const canonique = /^\/api\/modules\/([a-z][a-z0-9-]*)(\/[a-z0-9/-]{1,120})?$/.exec(chemin);
  if (canonique) return { id: canonique[1], chemin: canonique[2] ?? '/' };
  const alias = /^\/api\/([a-z][a-z0-9-]*)(\/.*)?$/.exec(chemin);
  if (alias && alias[2] !== '/' && modules.get(alias[1])?.aliasLecturePublique) {
    return { id: alias[1], chemin: alias[2] ?? '/' };
  }
  return null;
}

// Propriétaire d’un chemin d’après le champ « routes » des manifestes. L’hôte y passe aussi les manifestes livrés avec
// l’image : un chemin reste réservé (404) quand son app est désactivée ou que son dossier a été retiré.
export function creerProprietaireRoute(...listes) {
  const ambigue = Symbol('route réservée'), proprietaires = new Map(), declarations = new Set();
  for (const liste of listes) for (const [id, meta] of liste) for (const route of meta.routes ?? []) {
    const cle = route.replace(/\/$/, '');
    if (proprietaires.has(cle) && proprietaires.get(cle) !== id) proprietaires.set(cle, ambigue);
    else proprietaires.set(cle, id);
    declarations.add(route);
  }
  const prefixes = [...declarations].sort((a, b) => b.length - a.length);
  return chemin => {
    const route = prefixes.find(r => dansRoutes([r], chemin));
    return route ? proprietaires.get(route.replace(/\/$/, '')) : null;
  };
}
