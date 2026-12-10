// Carte des routes (#811, étape 0) : filet du découpage de server/index.js. Le comportement doit rester identique.
// Chaque requête est jouée sans réseau, avec des données fictives, et son statut et ses en-têtes utiles sont comparés
// à l'instantané test/exemples/carte-routes.json. Le corps n'est pas comparé. Une différence arrête le découpage :
// on cherche le changement de comportement, on ne corrige pas l'instantané. Régénérer (sur main seulement) :
// CARTE_ROUTES_ACTUALISER=1 node --test test/carte-routes.test.js
import assert from 'node:assert/strict';
import test from 'node:test';
import { Agent, request } from 'node:http';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { creerApplication } from './serveur-fixture.mjs';
import { cheminsDonnees } from '../server/chemins-donnees.js';

const RACINE = fileURLToPath(new URL('..', import.meta.url));
const INSTANTANE = fileURLToPath(new URL('./exemples/carte-routes.json', import.meta.url));
const ACTUALISER = process.env.CARTE_ROUTES_ACTUALISER === '1';
const HEX = 'a'.repeat(24), PARTAGE = 'A'.repeat(22);

const PUBLIQUES = ['/health', '/api/modules', '/api/recherche?q=x', '/api/disposition', '/api/vitrine/' + HEX, '/api/mentions-legales',
  '/api/meteo', '/api/actualites', '/api/actualites?vue=app', '/api/actualites/article/' + HEX, '/api/actualites/image/' + HEX,
  '/api/medias/recents', '/api/medias/inconnu1', '/api/widget/lecture', '/api/widget/disques/nexus', '/api/widget/inconnu',
  '/api/image/' + HEX, '/api/partage/' + PARTAGE + '/info', '/api/partage/' + PARTAGE + '/fichier', '/api/musique/x', '/api/inconnu',
  '/robots.txt', '/', '/manifest.webmanifest', '/partage/' + PARTAGE, '/share/x', '/app/style.css', '/app/inconnu.js',
  '/app/modules/meteo/inconnu.js', '/icones-boutique/x.png', '/fonds/x.jpg', '/assets/icons/portail.png', '/assets/inconnu.png',
  '/admin', '/admin/', '/admin/app/admin.css', '/admin/app/atelier.html', '/admin/inconnu'];

const P = '/admin/api/prive/';
const PRIVEES = ['/admin/api/etat', '/admin/api/reprendre-local', '/admin/api/installer', '/admin/api/installer/confirmer',
  '/admin/api/connexion', '/admin/api/deconnexion', '/admin/api/inconnu', '/admin/api/journal-acces', '/admin/api/ressources',
  '/admin/api/securite/mot-de-passe-requis', '/admin/api/mot-de-passe', '/admin/api/disposition',
  ...['inconnu', 'modules', 'widget/lecture', 'widget/inconnu', 'widget-image/' + HEX, 'recherche?q=x', 'medias/recents',
    'medias/image/' + HEX, 'informations', 'securite/verrouiller', 'securite/deverrouiller', 'securite/codes-secours',
    'securite/sessions', 'securite/sessions/revoquer-autres', 'securite/nouveautes', 'securite/nouveautes/vu', 'securite/inconnu',
    'journal-connexions', 'journal-connexions/effacer', 'appareils-detectes', 'catalogue-apps', 'catalogue-apps/inconnue/installer',
    'telecommande', 'service/appletv', 'service/plex', 'service/inconnu', 'diagnostic', 'echeances', 'echeances/verifier',
    'reseau', 'notifications/discord', 'notifications/discord/salon/test', 'notifications/bilan/matin', 'notifications/non-lues',
    'notifications/centre', 'notifications/centre/lire', 'notifications/historique', 'services-supervises',
    'services-supervises/plex', 'services-supervises/plex/maintenance', 'smart', 'supervision/cpu', 'supervision/notifications',
    'supervision/capteurs', 'supervision/inconnue', 'lecture', 'actualites', 'actualites/vues', 'actualites/inconnu',
    'activite-tableaux', 'journal-activite', 'avatar/' + HEX, 'activite', 'activite/' + HEX, 'freebox/wifi', 'freebox/details',
    'freebox/switch', 'freebox/autoriser', 'xbox/autoriser', 'hue/appairer', 'serveur/nexus', 'serveur/synology/baies', 'enedis',
    'appareil/netgear', 'appareil/inconnu', 'camera', 'camera/liste', 'camera/chambre', 'camera/inconnue/flux',
    'camera/chambre/rtsp', 'camera/chambre/direct', 'camera/inconnue/hls/stream.m3u8', 'lumieres', 'lumieres/aidot',
    'lumieres/aidot/etat', 'lumieres/aidot/reessayer', 'lumieres/historique', 'lumieres/commande', 'maison/activite',
    'maison/energie', 'maison/homekit', 'maison/homekit/chambre/appairer', 'maison/inconnu', 'scenes', 'scenes/activer',
    'fichiers/etat', 'fichiers/liste', 'fichiers/inconnu', 'boutique/liste', 'boutique/service/plex',
    'sorties?debut=2026-01-01&fin=2026-01-31', 'sorties', 'service-riche/plex', 'machines', 'suggestions-docker',
    'decouverte-conteneurs', 'decouverte-conteneurs/accepter', 'conteneurs', 'conteneurs-resume', 'conteneur/inconnu', 'acces',
    'acces/plex', 'acces/plex/reveler', 'acces/cloudflared', 'coffre/exporter', 'coffre/inconnu', 'airvpn/etat', 'musique/x',
  ].map((suite) => P + suite)];

const METHODES = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH'];
const ENTETES = ['allow', 'cache-control', 'retry-after', 'x-source-non-configuree', 'x-source-preparation', 'location'];

// Aucun appel réseau : chaque sortie HTTP échoue tout de suite.
const sansReseau = async () => { throw Object.assign(new Error('réseau coupé (test)'), { code: 'ECONNREFUSED' }); };
const OPTIONS_SANS_RESEAU = { appelerHttp: sansReseau, appelerSupervision: sansReseau, appelerSourcesPrivees: sansReseau,
  fetchFreeboxPlayer: sansReseau, transportBoutique: sansReseau, annoncesLan: { lire: () => [], demarrer() {}, arreter() {} } };

// Connexions réutilisées : des milliers de connexions neuves épuiseraient les ports locaux.
const agent = new Agent({ keepAlive: true, maxSockets: 1 });
function envoyer(port, hote, chemin, { methode = 'GET', entetes = {} } = {}) {
  return new Promise((resoudre, rejeter) => {
    const req = request({ agent, host: '127.0.0.1', port, path: chemin, method: methode,
      headers: { host: hote + ':' + port, 'content-length': '0', ...entetes } }, (res) => {
      const ligne = [res.statusCode, ...ENTETES.map((nom) => res.headers[nom] ?? ''), res.headers['set-cookie'] ? 'cookie' : ''];
      res.resume();
      res.on('end', () => resoudre(ligne.join('|').replace(/\|+$/, '')));
    });
    req.setTimeout(8000, () => req.destroy(new Error('délai dépassé : ' + methode + ' ' + chemin)));
    req.on('error', rejeter);
    req.end();
  });
}

async function monter(nom, options) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-carte-' + nom + '-'));
  await options.preparer?.(dossier);
  const app = creerApplication({ journal() {}, ...OPTIONS_SANS_RESEAU, role: options.role, env: options.env ?? {},
    dossierDonnees: dossier });
  const ecouter = (serveur) => serveur && new Promise((ok) => serveur.listen(0, '127.0.0.1', () => ok(serveur.address().port)));
  const ports = { admin: await ecouter(app.admin), publique: await ecouter(app.publique) };
  const fermer = async () => {
    agent.destroy();
    for (const serveur of [app.admin, app.publique]) serveur?.closeAllConnections();
    await app.fermer({ ecoutes: [app.admin, app.publique], attente: 50 });
    await rm(dossier, { recursive: true, force: true });
  };
  const session = (verrouillee = false) => {
    const { jeton } = app.auth.creerSession();
    if (verrouillee) app.auth.modifierVerrouSession(jeton, true);
    const cookie = app.auth.nomCookie + '=' + jeton;
    return { cookie, csrf: app.auth.session({ headers: { cookie }, passif: true }).csrf };
  };
  return { app, ports, fermer, session };
}

async function jouerCarte() {
  const carte = {};
  // Installation de démonstration ordinaire, hors poste local : anonyme, vraie session, session verrouillée.
  const tout = await monter('tout', { role: 'tout' });
  try {
    for (const ecoute of ['publique', 'admin']) {
      for (const chemin of PUBLIQUES) for (const methode of ['GET', 'HEAD', 'POST']) {
        carte[`tout ${ecoute} anonyme ${methode} ${chemin}`] = await envoyer(tout.ports[ecoute], 'portail.test', chemin, { methode });
      }
    }
    const origine = 'http://portail.test:' + tout.ports.admin;
    for (const chemin of PRIVEES) for (const methode of METHODES) {
      const etats = {
        anonyme: {},
        etrangere: { origin: 'https://ailleurs.example' },
        session: () => { const s = tout.session(); return { cookie: s.cookie, 'x-csrf': s.csrf, origin: origine }; },
        'sans-csrf': () => ({ cookie: tout.session().cookie, origin: origine }),
        'mauvaise-origine': () => { const s = tout.session(); return { cookie: s.cookie, 'x-csrf': s.csrf, origin: 'https://ailleurs.example' }; },
        verrouillee: () => { const s = tout.session(true); return { cookie: s.cookie, 'x-csrf': s.csrf, origin: origine }; },
      };
      for (const [etat, entetes] of Object.entries(etats)) {
        // Les variantes d'origine et de jeton ne concernent que les écritures.
        if (['etrangere', 'sans-csrf', 'mauvaise-origine'].includes(etat) && ['GET', 'HEAD'].includes(methode)) continue;
        carte[`tout admin ${etat} ${methode} ${chemin}`] = await envoyer(tout.ports.admin, 'portail.test', chemin,
          { methode, entetes: typeof entetes === 'function' ? entetes() : entetes });
      }
    }
  } finally { await tout.fermer(); }

  // Poste local sans mot de passe (mode essai réglé « sans mot de passe »), sur la boucle locale.
  const local = await monter('local', { role: 'prive', env: { DEV: '1' }, async preparer(dossier) {
    const fichier = cheminsDonnees(dossier).modeLocal;
    await mkdir(dirname(fichier), { recursive: true });
    await writeFile(fichier, JSON.stringify({ actif: true }));
  } });
  try {
    const origine = 'http://localhost:' + local.ports.admin;
    for (const chemin of [...PRIVEES, ...PUBLIQUES]) for (const methode of ['GET', 'POST']) {
      carte[`local admin poste-local ${methode} ${chemin}`] = await envoyer(local.ports.admin, 'localhost', chemin,
        { methode, entetes: methode === 'GET' ? {} : { origin: origine } });
    }
  } finally { await local.fermer(); }

  // Rôle public : lecture seule, aucune route privée ni module.mjs.
  const publique = await monter('public', { role: 'public' });
  try {
    for (const chemin of [...PUBLIQUES, ...PRIVEES.slice(0, 20)]) for (const methode of ['GET', 'HEAD', 'POST']) {
      carte[`public publique anonyme ${methode} ${chemin}`] = await envoyer(publique.ports.publique, 'portail.test', chemin, { methode });
    }
  } finally { await publique.fermer(); }
  return carte;
}

// Chemins déclarés par le serveur (chaînes et expressions des routes), hors pilotes privés : le découpage les déplace
// sans en changer un seul caractère. Et l'ensemble des fichiers de server/prive/ importés statiquement ailleurs est figé.
async function fichiersServeur(dossier = join(RACINE, 'server')) {
  const sortie = [];
  for (const entree of await readdir(dossier, { withFileTypes: true })) {
    const chemin = join(dossier, entree.name);
    if (entree.isDirectory()) sortie.push(...await fichiersServeur(chemin));
    else if (/\.(?:js|mjs)$/.test(entree.name)) sortie.push(chemin);
  }
  return sortie;
}
async function declarationsStatiques() {
  const chemins = [], importsPrives = new Set();
  for (const fichier of await fichiersServeur()) {
    const rel = relative(RACINE, fichier).split('\\').join('/');
    if (rel.startsWith('server/prive/')) continue;
    const code = await readFile(fichier, 'utf8');
    for (const [trouve] of code.matchAll(/'\/(?:admin\/)?api\/[^'\n]*'|\/\^\\\/(?:admin\\\/)?api[^\n]*?\$\//g)) chemins.push(trouve);
    for (const [, cible] of code.matchAll(/^import [^;]*? from '(\.[^']+)'/gm)) {
      const absolu = resolve(dirname(fichier), cible);
      if (relative(RACINE, absolu).split('\\').join('/').startsWith('server/prive/')) importsPrives.add(relative(RACINE, absolu));
    }
  }
  return { chemins: chemins.sort(), importsPrives: [...importsPrives].sort() };
}

test('la carte des routes (statuts, en-têtes, sessions, origines, rôles) reste identique', { timeout: 600_000 }, async () => {
  const carte = await jouerCarte();
  const statique = await declarationsStatiques();
  const instantane = { statique, carte };
  if (ACTUALISER) {
    await writeFile(INSTANTANE, JSON.stringify(instantane, null, 1) + '\n');
    return;
  }
  const attendu = JSON.parse(await readFile(INSTANTANE, 'utf8'));
  assert.deepEqual(statique.importsPrives, attendu.statique.importsPrives, 'fichiers privés importés hors de server/prive/');
  assert.deepEqual(statique.chemins, attendu.statique.chemins, 'chemins déclarés par le serveur');
  const ecarts = Object.keys({ ...attendu.carte, ...carte }).filter((cle) => carte[cle] !== attendu.carte[cle])
    .map((cle) => `${cle} : attendu ${attendu.carte[cle]}, obtenu ${carte[cle]}`);
  assert.deepEqual(ecarts, [], 'carte des routes');
});
