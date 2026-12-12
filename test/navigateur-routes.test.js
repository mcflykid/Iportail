import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerApplication } from './serveur-fixture.mjs';
import { viaMemoire } from './maison-http-memoire.mjs';
import { applicationDemo } from '../modules/actualites/serveur/publication.js';
import { identifiantVitrine } from '../server/vitrine.js';

const racine = new URL('../', import.meta.url);
const temoin = '/admin/api/prive/fichiers/recents';
const api = /^\/(?:admin\/)?api\//;
const relatif = /^[a-z][a-z0-9-]*(?:$|[/?])/;
const P = '/admin/api/prive/';
const prefixePartage = '/api/partage/';
const dossierPartage = 'partage-fictif';
const reglageVitrine = { page: 'page-essai', widget: 'electricite-essai' };

// Exemples issus des valeurs que le client sélectionne. Un chemin dynamique est sondé avec une valeur
// admise par sa famille, jamais avec un joker qui pourrait correspondre à une autre route.
const exemples = {
  ['GET ' + P + 'conteneur/{segment}']: ['bibliotheque-demo'],
  ['GET ' + P + 'appareil/{segment}']: ['freebox'],
  ['GET ' + P + 'boutique/service/{segment}']: ['freebox'],
  ['GET ' + P + 'camera/{segment}']: ['chambre'],
  ['POST ' + P + 'camera/{segment}/direct']: ['chambre'],
  ['GET ' + P + 'medias/{segment}']: ['recents', 'livres'],
  ['GET ' + P + 'service/{segment}']: ['freebox', 'appletv'],
  ['GET ' + P + 'service-riche/{segment}']: ['radarr'],
  ['GET ' + P + 'serveur/{segment}']: ['synology', 'freebox'],
  ['GET ' + P + 'supervision/{segment}']: ['freebox'],
  ['POST ' + P + 'notifications/centre/{segment}']: ['lire', 'effacer'],
  ['POST ' + P + 'atelier3d/{segment}']: ['compte', 'imprimante', 'dissociation'],
  ['POST ' + P + 'atelier3d/commandes/{segment}/preparer']: ['pause', 'reprise', 'arreter', 'modifier-bobine'],
  'GET /api/actualites/article/{segment}': [applicationDemo.articles[0].id],
  'GET /api/medias/{segment}': ['recents', 'livres'],
};

// Réponses de métier sur les données vides du test. La réponse générique du routeur est refusée.
const reponsesAttendues = {
  'POST /admin/api/connexion': [401, 'Identifiants incorrects.'],
  'POST /admin/api/reprendre-local': [403, 'Refusé'],
  ['POST ' + P + 'assistant/envoyer']: [404, 'Confirmation introuvable ou expirée.'],
  ['POST ' + P + 'assistant/bilan']: [404, 'Confirmation introuvable ou expirée.'],
  ['POST ' + P + 'fichiers/revoquer']: [404, 'Partage introuvable.'],
  ['POST ' + P + 'lumieres/commande']: [404, 'refus'],
  ['POST ' + P + 'scenes/activer']: [404, 'refus'],
};

// Expressions non résolues ou familles qui exigent des ressources absentes du volume fictif.
// Les entrées sont précises : une nouvelle expression opaque ou une exception devenue inutile fait échouer la garde.
const exceptions = {
  // Actions transmises par les formulaires de réglage et méthode calculée pour les vues enregistrées.
  'modules/actualites/portail/actualites-gestion.js': ['POST /admin/api/prive/actualites/{segment}'],
  'modules/actualites/portail/actualites.js': [
    'GET /admin/api/prive/actualites/article/{segment}',
    'GET /admin/api/prive/actualites/image/{segment}',
    'GET /api/actualites/image/{segment}',
    'POST /admin/api/prive/actualites/vues/{segment}',
    'api(CHEMIN + chemin)',
  ],
  // L’article public de démonstration est sondé. La fixture ne contient aucune image d’article.
  'modules/actualites/portail/widgets/actualites.js': ['GET /admin/api/prive/actualites/image/{segment}', 'GET /api/actualites/image/{segment}'],
  // Le relais vérifie encore l’activation de Maison avant chaque appel, y compris lors de l’annulation.
  'modules/assistant/portail/commande.js': ['api(chemin)'],
  // L’adresse d’aperçu passe par une fonction, le préfixe global est résolu aux points d’import.
  'modules/atelier3d/portail/consultation-fichiers.js': ['préfixe /admin/api/prive/atelier3d/fichiers-cloud/'],
  'modules/atelier3d/portail/libelles-atelier.js': ['préfixe /admin/api/prive/atelier3d/'],
  // Le wrapper relaie ses arguments. L’appel de liste construit son préfixe avec slice.
  'modules/fichiers/portail/fichiers.js': [
    "api(CHEMIN . slice ( 0 , - 1 ) + '/liste?' + new URLSearchParams ( { chemin : rel2 } ))",
    'appelAdmin(chemin)',
  ],
  // Les écritures HomeKit demandent un pont configuré. Le lecteur de Maison prend sa route en argument.
  'modules/maison/portail/maison-homekit.js': [
    'POST /admin/api/prive/maison/homekit/{segment}',
    'POST /admin/api/prive/maison/homekit/{segment}/{segment}',
  ],
  'modules/maison/portail/maison.js': ['GET /admin/api/prive/{segment}'],
  // Le lecteur construit les chemins à partir des pistes, albums et identifiants de bibliothèque.
  'modules/musique/portail/commun.js': ['GET /admin/api/prive/musique/{segment}', 'préfixe /api/musique/'],
  // Options HTTP, chemins et identifiants transmis à des fonctions de lecture ou d’action.
  'modules/notifications/portail/notifications.js': ['api(ROUTE + chemin)'],
  'modules/serveur/portail/serveur.js': ["api(chemin + '?fenetre=' + fenetre)"],
  'web/public/app-console.js': ['GET /admin/api/prive/{segment}/jeu/{segment}'],
  'web/public/connexion.js': ["lireReponsePortail('/admin/api/' + chemin)"],
  'web/public/fiche-service.js': ['api(chemin)', 'préfixe /admin/api/prive/services-supervises/'],
  // Les images demandent des identifiants présents dans les caches des sources.
  'web/public/app-console-vues.js': ['GET /admin/api/prive/avatar/{segment}'],
  'web/public/centre-controle.js': ['GET /admin/api/prive/widget-image/{segment}'],
  'web/public/visualisation.js': ['préfixe /api/image/'],
  'web/public/widget-lecture.js': ['préfixe /admin/api/prive/widget-image/', 'préfixe /api/image/'],
  'web/public/widget-medias.js': ['préfixe /admin/api/prive/medias/image/', 'préfixe /api/image/'],
  'web/public/widgets-appareils.js': ['GET /admin/api/prive/avatar/{segment}'],
  'web/public/widgets.js': [
    'GET /admin/api/prive/camera/{segment}/hls/stream.m3u8', // Relais vidéo absent de la fixture.
    'préfixe /admin/api/prive/widget-image/',
    'préfixe /api/image/',
    'préfixe /admin/api/prive/widget/', // Le helper reçoit le nom de la source en argument.
    'préfixe /api/widget/',
  ],
};

function* sources(dossier) {
  const url = new URL(dossier + '/', racine);
  if (!existsSync(url)) return;
  for (const entree of readdirSync(url, { withFileTypes: true })) {
    const chemin = dossier + '/' + entree.name;
    if (entree.isDirectory()) yield* sources(chemin);
    if (entree.isFile() && /\.(?:m?js|html)$/.test(chemin)) yield [chemin, readFileSync(new URL(chemin, racine), 'utf8')];
  }
}

// Les chaînes et commentaires sont traités d’un bloc. Le découpage suivant ne traverse pas les parenthèses,
// crochets et accolades des arguments. L’analyse se limite aux formes reconnues ci-dessous.
function jetons(source) {
  return [...source.matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\\r\n])*'|"(?:\\.|[^"\\\r\n])*"|`(?:\\.|[^`\\])*`|[\w$]+|=>|\?\.|\.{3}|&&|\|\||\?\?|[^\s]/g)]
    .filter(([texte]) => !texte.startsWith('//') && !texte.startsWith('/*')).map(([texte]) => texte);
}

const fermetures = { '(': ')', '[': ']', '{': '}' };
function decouper(tokens, debut = 0, fin = new Set()) {
  const pile = [], parties = [];
  let origine = debut;
  for (let i = debut; i < tokens.length; i++) {
    const mot = tokens[i];
    if (!pile.length && fin.has(mot)) {
      parties.push(tokens.slice(origine, i));
      return parties;
    }
    if (Object.hasOwn(fermetures, mot)) pile.push(fermetures[mot]);
    else if (pile.length && mot === pile.at(-1)) pile.pop();
    else if (!pile.length && mot === ',') {
      parties.push(tokens.slice(origine, i));
      origine = i + 1;
    }
  }
  parties.push(tokens.slice(origine));
  return parties;
}

function extraireConstantes(tokens) {
  const valeurs = new Map();
  for (const [i, mot] of tokens.entries()) {
    if (mot !== 'const' || tokens[i + 2] !== '=') continue;
    const nom = tokens[i + 1];
    const [valeur] = decouper(tokens, i + 3, new Set([';', ')', '}']));
    valeurs.set(nom, valeurs.has(nom) ? [] : valeur);
  }
  return valeurs;
}

const litteral = (token = '') => /^['"`]/.test(token);
const variable = /^[\w$]+$/;
const jetonDynamique = '{segment}';

function adresses(tokens, constantes, visites = new Set()) {
  if (!tokens?.length) return [];
  const [premier, suivant] = tokens;
  if (premier === '(') {
    const [groupe] = decouper(tokens, 1, new Set([')']));
    const reste = tokens.slice(groupe.length + 2);
    if (!reste.length || reste[0] === '+') return completer(adresses(groupe, constantes, visites), reste, constantes, visites);
  }
  if (litteral(premier)) {
    const texte = premier.slice(1, -1).replace(/\$\{[^{}]+\}/g, jetonDynamique);
    return completer([texte], tokens.slice(1), constantes, visites);
  }
  if (suivant === undefined || suivant === '+') {
    if (constantes.has(premier) && !visites.has(premier)) {
      const valeurs = adresses(constantes.get(premier), constantes, new Set([...visites, premier]));
      return completer(valeurs, tokens.slice(1), constantes, visites);
    }
  }
  // Deux branches dans un ternaire simple. Le préfixe de la requête privée ou publique peut y être choisi.
  const question = tokens.indexOf('?'), deuxPoints = tokens.indexOf(':', question + 1);
  if (question >= 0 && deuxPoints > question) {
    return [...adresses(tokens.slice(question + 1, deuxPoints), constantes, visites), ...adresses(tokens.slice(deuxPoints + 1), constantes, visites)];
  }
  return [];
}

function completer(valeurs, reste, constantes, visites) {
  if (!reste.length) return valeurs;
  if (reste[0] !== '+') return [];
  return valeurs.flatMap((valeur) => {
    if (/[?#]/.test(valeur)) return [valeur];
    const suffixes = adresses(reste.slice(1), constantes, visites);
    if (suffixes.length) return suffixes.map((suffixe) => valeur + suffixe);
    const [nom, suite] = reste.slice(1);
    // Une variable ou un encodeURIComponent peut former un segment. Les expressions composées restent à examiner.
    const finSegment = reste.indexOf('+', 1);
    const segment = reste.slice(1, finSegment < 0 ? undefined : finSegment);
    if (variable.test(nom ?? '') && /^(?:[\w$]+)(?:(?:\.|\?\.)[\w$]+)*$/.test(segment.join(''))) {
      return completer([valeur + jetonDynamique], finSegment < 0 ? [] : reste.slice(finSegment), constantes, visites);
    }
    if (nom === 'encodeURIComponent' && suite === '(') {
      const [argument] = decouper(reste, 3, new Set([')']));
      return completer([valeur + jetonDynamique], reste.slice(argument.length + 4), constantes, visites);
    }
    if (nom === 'new' && suite === 'URLSearchParams') return [valeur];
    return [];
  });
}

const premierArgument = new Set(['api', 'appelAdmin', 'fetch', 'jsonGet', 'json', 'lireSource', 'relireSource',
  'lireReponsePortail', 'lirePublic', 'imageSiDisponible', 'demande', 'lire']);
const positionChemin = new Map([['surveillerSource', 1], ['vivant', 1], ['remplirCadre', 2]]);
const optionsHttp = new Set(['api', 'appelAdmin', 'fetch', 'lireReponsePortail']);
const methodesHttp = /^(?:GET|HEAD|POST|PUT|PATCH|DELETE)$/;
const operateursLogiques = new Set(['&&', '||', '??', '?']);

function methodeDecomposition(tokens, constantes, visites) {
  if (tokens[0] === '(') {
    const [groupe] = decouper(tokens, 1, new Set([')']));
    if (groupe.length + 2 === tokens.length) return methodeDecomposition(groupe, constantes, visites);
  }
  const [condition] = decouper(tokens, 0, operateursLogiques);
  if (tokens[condition.length] === '&&') {
    // Dans une décomposition, le résultat faux ne fournit aucune propriété.
    const methode = methodeDecomposition(tokens.slice(condition.length + 1), constantes, visites);
    return methode === undefined ? undefined : null;
  }
  return methodeOptions(tokens, constantes, visites);
}

// Une propriété ultérieure écrase les précédentes, y compris celles d’une décomposition.
// undefined indique une absence de méthode, null une expression qui ne peut pas être résolue.
function methodeOptions(tokens, constantes, visites = new Set()) {
  const [premier] = tokens;
  if (tokens.length === 1 && constantes.has(premier) && !visites.has(premier)) {
    return methodeOptions(constantes.get(premier), constantes, new Set([...visites, premier]));
  }
  if (premier !== '{') return null;
  const champs = decouper(tokens, 1, new Set(['}']));
  if (champs.reduce((longueur, champ) => longueur + champ.length + 1, 1) !== tokens.length) return null;
  for (const [cle, separateur, ...valeur] of champs.reverse()) {
    if (cle === '...') {
      const methode = methodeDecomposition([separateur, ...valeur], constantes, visites);
      if (methode !== undefined) return methode;
    } else if (cle === '[' || cle?.includes('\\')) {
      return null;
    } else if (cle === 'method' || (litteral(cle) && cle.slice(1, -1) === 'method')) {
      const methode = separateur === ':' ? methodeLitterale(valeur, constantes) : methodeLitterale([cle], constantes);
      return methode ?? null;
    } else if (['get', 'set', 'async', '*'].includes(cle) && ['method', '['].includes(separateur)) {
      return null;
    }
  }
}

function methodeLitterale(tokens, constantes, visites = new Set()) {
  if (tokens.length !== 1) return null;
  const [token] = tokens;
  if (constantes.has(token) && !visites.has(token)) {
    return methodeLitterale(constantes.get(token), constantes, new Set([...visites, token]));
  }
  const valeur = litteral(token) && token.slice(1, -1);
  return methodesHttp.test(valeur) ? valeur : null;
}

function relever(source, fichier = '', corpus = new Map()) {
  const appels = [], ecarts = new Set();
  if (fichier.endsWith('.html')) {
    for (const [, chemin] of source.matchAll(/\b(?:src|href|action)\s*=\s*["'](\/(?:admin\/)?api\/[^"']+)["']/g)) appels.push({ chemin, methode: 'GET' });
    return { appels, ecarts: [] };
  }
  const tokens = jetons(source), constantes = extraireConstantes(tokens);
  if (fichier) {
    for (const [, imports, chemin] of source.matchAll(/\bimport\s*\{([^}]+)\}\s*from\s*['"](\.\.?\/[^'"]+)['"]/g)) {
      const url = new URL(chemin, new URL(fichier, racine));
      const importe = corpus.get(url.href);
      if (!importe) continue;
      const exportees = extraireConstantes(jetons(importe));
      for (const importation of imports.split(',')) {
        const [nom, alias = nom] = importation.trim().split(/\s+as\s+/);
        const valeur = exportees.get(nom);
        if (valeur && !constantes.has(alias)) constantes.set(alias, valeur);
      }
    }
  }
  const cheminsTraites = new Set();
  const getPartage = fichier === 'web/public/partage.js' ? constantes.get('get') ?? [] : null;
  const positionFetch = getPartage?.indexOf('fetch') ?? -1;
  const optionsPartage = positionFetch >= 0 ? decouper(getPartage, positionFetch + 2, new Set([')']))[1] ?? [] : null;
  for (const [i, mot] of tokens.entries()) {
    const estPropriete = ['src', 'href', 'action', 'chemin'].includes(mot) && tokens[i + 1] === ':';
    // Dans la page de partage, get et les liens construits par url complètent la même base.
    const estPartage = getPartage && (mot === 'get' || (mot === 'url' && tokens[i - 1] === ':' && ['src', 'href'].includes(tokens[i - 2])));
    const estAppel = tokens[i + 1] === '(' && (estPartage || premierArgument.has(mot) || positionChemin.has(mot))
      && tokens[i - 1] !== 'function';
    const estAffectation = ['src', 'href', 'action'].includes(mot) && tokens[i - 1] === '.' && tokens[i + 1] === '=';
    if (!estPropriete && !estAppel && !estAffectation) continue;
    const parametres = decouper(tokens, i + 2, new Set(estAppel ? [')'] : [';', '}', ')']));
    const valeur = parametres[positionChemin.get(mot) ?? 0] ?? [];
    const attendRelatif = mot === 'api' || mot === 'appelAdmin';
    const chemins = adresses(estPartage ? ['base', '+', ...valeur] : valeur, constantes).map((chemin) =>
      attendRelatif && relatif.test(chemin) ? '/admin/api/' + chemin : chemin).filter((chemin) => api.test(chemin))
      .map((chemin) => chemin.split(/[?#]/, 1)[0]);
    for (const chemin of chemins) cheminsTraites.add(chemin);
    const option = estPartage && mot === 'get' ? optionsPartage : optionsHttp.has(mot) ? parametres[1] ?? [] : [];
    const methode = option?.length === 0 ? 'GET' : methodeOptions(option ?? [], constantes);
    if (!chemins.length && !estPartage && !attendRelatif && !valeur.some((t) => litteral(t) && api.test(t.slice(1)))) continue;
    if (!chemins.length || methode === null) {
      ecarts.add(mot + '(' + valeur.join(' ') + ')');
      continue;
    }
    for (const chemin of chemins) appels.push({ chemin, methode: methode ?? 'GET' });
  }
  // Les objets de configuration et listes de ressources contiennent aussi des URL de lecture.
  // Une URL déjà attribuée à un appel garde la méthode de cet appel.
  const cheminsConnus = [...cheminsTraites];
  for (const [i, token] of tokens.entries()) {
    if (!litteral(token)) continue;
    const chemin = token.slice(1, -1).split(/[?#]/, 1)[0];
    if (!api.test(chemin) || cheminsTraites.has(chemin)) continue;
    if (tokens[i + 1] === '+' || chemin.endsWith('/') || chemin.includes('${')) {
      const prefixe = chemin.split('${', 1)[0];
      if (!cheminsConnus.some((connu) => connu.startsWith(prefixe))) ecarts.add('préfixe ' + chemin);
    } else {
      appels.push({ chemin, methode: 'GET' });
    }
  }
  return { appels, ecarts: [...ecarts] };
}

// Une requête par méthode et par chemin, en mémoire, avec le routeur réel et une vraie session de test.
async function sonder(serveur, { chemin, methode }, entetes, donnees = {}) {
  const body = ['GET', 'HEAD'].includes(methode) ? undefined : JSON.stringify(donnees);
  const headers = { host: 'localhost', ...entetes, ...(body && { 'content-type': 'application/json' }) };
  const { statut, corps } = await viaMemoire(serveur, chemin, { method: methode, headers, body });
  const json = corps[0] === 123 ? JSON.parse(corps.toString()) : null;
  return { statut, erreur: json?.erreur, json };
}

function* fichiersClient() {
  yield* sources('web/public');
  for (const id of readdirSync(new URL('modules/', racine))) yield* sources('modules/' + id + '/portail');
}

function variantes({ chemin, methode }, vitrine, partage) {
  if (!chemin.includes(jetonDynamique)) return [chemin];
  if (chemin === '/api/vitrine/{segment}') return ['/api/vitrine/' + vitrine];
  if (chemin.startsWith(prefixePartage + jetonDynamique + '/')) return [chemin.replace(jetonDynamique, partage)];
  return (exemples[methode + ' ' + chemin] ?? []).map((exemple) => chemin.replace(jetonDynamique, exemple));
}

test('relever les lectures, écritures et préfixes API du navigateur', () => {
  const source = [
    "const CHEMIN = 'prive/fichiers/';",
    "api(CHEMIN + 'recents');",
    "fetch('/admin/api/prive/module/commande', { method: 'POST' });",
    "surveillerSource(carte, prive ? '/admin/api/prive/lecture' : '/api/widget/lecture', maj);",
    "jsonGet('/api/test/' + encodeURIComponent(id) + '?a=' + filtre);",
    "// api('prive/commentaire');",
  ].join('\n');
  assert.deepEqual(relever(source), { ecarts: [], appels: [
    { methode: 'GET', chemin: temoin },
    { methode: 'POST', chemin: '/admin/api/prive/module/commande' },
    { methode: 'GET', chemin: '/admin/api/prive/lecture' },
    { methode: 'GET', chemin: '/api/widget/lecture' },
    { methode: 'GET', chemin: '/api/test/{segment}' },
  ] });
});

test('les options de fetch résolvent les décompositions et signalent une méthode indéterminée', () => {
  const source = `
    const methode = 'POST';
    const options = { method: methode };
    fetch('/api/ecriture', { ...options, headers: { method: 'DELETE' } });
    fetch('/api/variable', options);
    fetch('/api/ordre', { ...options, method: 'PATCH' });
    fetch('/api/priorite', { method: 'PATCH', ...options });
    fetch('/api/ecrasee', { ...dynamic(), method: 'PUT' });
    fetch('/api/indeterminee', { method: 'GET', ...dynamic() });
    fetch('/api/conditionnelle', { method: 'GET', ...(condition && { method: 'POST' }) });
    fetch('/api/edition', { method: 'POST', ...(condition && { body }) });
    fetch('/api/lecture', { headers: { method: 'DELETE' } });
  `;
  assert.deepEqual(relever(source), {
    appels: [
      { chemin: '/api/ecriture', methode: 'POST' },
      { chemin: '/api/variable', methode: 'POST' },
      { chemin: '/api/ordre', methode: 'PATCH' },
      { chemin: '/api/priorite', methode: 'POST' },
      { chemin: '/api/ecrasee', methode: 'PUT' },
      { chemin: '/api/edition', methode: 'POST' },
      { chemin: '/api/lecture', methode: 'GET' },
    ],
    ecarts: ["fetch('/api/indeterminee')", "fetch('/api/conditionnelle')"],
  });
});

test('le client de partage fournit ses cinq lectures au contrat', () => {
  const fichier = 'web/public/partage.js';
  const { appels, ecarts } = relever(readFileSync(new URL(fichier, racine), 'utf8'), fichier);
  assert.deepEqual(ecarts, []);
  assert.deepEqual([...new Set(appels.map(({ methode, chemin }) => methode + ' ' + chemin))].sort(),
    ['acces', 'fichier', 'info', 'liste', 'zip'].map((action) => 'GET /api/partage/{segment}/' + action));
});

test('les adresses appelées par le navigateur sont servies dans leur rôle (#924)', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-routes-client-'));
  let portail, publicSeul;
  t.after(async () => {
    try { await Promise.all([portail?.fermer(), publicSeul?.fermer()]); }
    finally { await rm(dossier, { recursive: true, force: true }); }
  });
  const racineFichiers = join(dossier, 'fictif');
  await mkdir(join(racineFichiers, dossierPartage), { recursive: true });
  await writeFile(join(racineFichiers, dossierPartage, 'note.txt'), 'Données fictives');
  const sansReseau = async () => { throw Object.assign(new Error('Réseau coupé (test)'), { code: 'ECONNREFUSED' }); };
  const options = { journal() {}, appelerHttp: sansReseau, appelerSupervision: sansReseau, appelerSourcesPrivees: sansReseau,
    transportBoutique: sansReseau, annoncesLan: { lire: () => [], demarrer() {}, arreter() {} } };
  const env = { DEV: '1', ATELIER3D_COMMANDES: '1', FICHIERS_RACINE: racineFichiers,
    CAMERA_CHAMBRE_URL: 'https://camera.invalid/image', AIDOT_USERNAME: 'compte-fictif', AIDOT_PASSWORD: 'code-fictif' };
  const modulesActifs = readdirSync(new URL('modules/', racine)).filter((id) => existsSync(new URL('modules/' + id + '/manifest.json', racine)));
  portail = creerApplication({ ...options, role: 'tout', env, modulesActifs, dossierDonnees: join(dossier, 'prive') });
  publicSeul = creerApplication({ ...options, role: 'public', env: { DEV: '1' }, dossierDonnees: join(dossier, 'public') });
  const disposition = JSON.parse(await readFile(new URL('test/exemples/catalogue.json', racine), 'utf8'));
  disposition.widgets[reglageVitrine.widget] = { type: 'prive-appareil', label: 'Essai', config: { appareil: 'enedis' } };
  disposition.pages.push({ id: reglageVitrine.page,
    elements: [{ type: 'widget', id: reglageVitrine.widget, col: 0, lig: 0, w: 2, h: 2 }] });
  const enregistrement = portail.stockage.ecrire(disposition);
  assert.equal(enregistrement.ok, true, enregistrement.erreurs?.join(', '));
  const vitrine = identifiantVitrine(reglageVitrine.widget, portail.stockage.lire().widgets[reglageVitrine.widget]);
  const entetesAdmin = () => {
    const cookie = portail.auth.nomCookie + '=' + portail.auth.creerSession().jeton;
    return { cookie, origin: 'http://localhost', 'x-csrf': portail.auth.session({ headers: { cookie }, passif: true }).csrf };
  };
  const cree = await sonder(portail.admin, { chemin: P + 'fichiers/partager', methode: 'POST' }, entetesAdmin(),
    { chemin: dossierPartage, duree: '1h' });
  assert.equal(cree.statut, 200, cree.erreur);
  const partage = cree.json.id;
  assert.match(partage, /^[A-Za-z0-9_-]{22}$/);
  const routes = new Map(), ecarts = new Set(), echecs = [];
  const fichiers = [...fichiersClient()];
  const corpus = new Map(fichiers.map(([fichier, contenu]) => [new URL(fichier, racine).href, contenu]));
  for (const [fichier, contenu] of fichiers) {
    const inventaire = relever(contenu, fichier, corpus);
    for (const ecart of inventaire.ecarts) ecarts.add(fichier + ' · ' + ecart);
    for (const appel of inventaire.appels) {
      const cle = appel.methode + ' ' + appel.chemin;
      const chemins = variantes(appel, vitrine, partage);
      if (chemins.length) routes.set(cle, { ...appel, fichier, chemins });
      else ecarts.add(fichier + ' · ' + cle);
    }
  }
  assert.ok(routes.has('GET ' + temoin), 'Le client doit fournir le cas témoin de Fichiers > Récents.');
  for (const methode of ['GET', 'POST']) {
    for (const chemin of ['atelier3d/fichiers-imprimante', 'atelier3d/fichiers-imprimante/apercu']) {
      assert.ok(routes.has(methode + ' ' + P + chemin), methode + ' ' + chemin);
    }
  }
  const sondages = new Set();
  for (const [cle, appel] of routes) {
    const admin = appel.chemin.startsWith('/admin/');
    const entetes = admin ? entetesAdmin() : {};
    for (const chemin of appel.chemins) {
      const identifiant = appel.methode + ' ' + chemin;
      if (sondages.has(identifiant)) continue;
      sondages.add(identifiant);
      const estPartage = chemin.startsWith(prefixePartage);
      const parametres = chemin === P + 'sorties' ? '?debut=2026-01-01&fin=2026-01-07'
        : estPartage && chemin.endsWith('/fichier') ? '?chemin=note.txt' : '';
      const requete = { ...appel, chemin: chemin + parametres };
      // L’écoute publique intégrée sert les partages créés sur l’écoute d’administration du même portail.
      const serveur = admin || chemin.startsWith('/api/vitrine/') ? portail.admin : estPartage ? portail.publique : publicSeul.publique;
      const { statut, erreur } = await sonder(serveur, requete, entetes);
      const attendue = reponsesAttendues[appel.methode + ' ' + chemin];
      if (estPartage ? statut !== 200 : attendue ? statut !== attendue[0] || erreur !== attendue[1] : statut === null || [401, 403, 404, 405, 423, 429, 500].includes(statut)) {
        echecs.push(appel.methode + ' ' + chemin + ' · ' + statut + ' · ' + appel.fichier);
      }
      if (appel.chemin === temoin) {
        assert.equal(statut, 200, cle + ' doit répondre avec une vraie session sur le rôle privé');
        assert.equal((await sonder(portail.admin, appel, {})).statut, 401, cle + ' exige une session');
        assert.equal((await sonder(publicSeul.publique, appel, {})).statut, 404, cle + ' est privé');
        assert.equal((await sonder(portail.admin, { ...appel, methode: 'POST' }, entetes)).statut, 405, cle + ' est en lecture seule');
      }
    }
  }
  assert.deepEqual(echecs.sort(), [], 'Routes absentes ou méthodes refusées.');
  assert.deepEqual([...ecarts].sort(), Object.entries(exceptions).flatMap(([fichier, motifs]) =>
    motifs.map((motif) => fichier + ' · ' + motif)).sort(), 'Mettre à jour uniquement les expressions dynamiques documentées.');
  t.diagnostic(sondages.size + ' couples méthode et chemin vérifiés, ' + ecarts.size + ' exceptions documentées.');
});
