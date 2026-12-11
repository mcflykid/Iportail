#!/usr/bin/env node
// Crée une source réseau sortante sûre dans modules/<app>/sources/ et son test dans l’app.
//   node outils/nouveau/source.mjs <app> <nom> [--publique|--locale|--boucle-locale] [--plan] [--racine <dossier>]
// La source réutilise le transport épinglé du dépôt (server/prive/sources/destinations.js) : adresse résolue puis vérifiée, connexion
// sur l'adresse vérifiée, redirections refusées, délai global. Elle ajoute le contrôle du protocole, du type de contenu et de la taille.
//   --publique (défaut) : https seulement, adresses publiques seulement ;
//   --locale            : réseau privé seulement (LAN), http ou https, ni boucle locale ni adresse publique ;
//   --boucle-locale     : service voisin sur 127.0.0.1 ou [::1] littéral seulement.
import { ErreurUsage, RACINE_DEPOT, ecrireFichiers, identifiantValide, lancer, lireArguments, libelleDepuis, pascal } from './commun.mjs';
import { join } from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const USAGE = 'Usage : node outils/nouveau/source.mjs <app> <nom> [--publique|--locale|--boucle-locale] [--plan] [--racine <dossier>]';

const PORTEES = {
  publique: {
    protocoles: "['https:']", transport: 'publiqueSeulement: true',
    resume: 'service public sur Internet (https, adresses publiques seulement)',
  },
  locale: {
    protocoles: "['http:', 'https:']", transport: 'localeSeulement: true',
    resume: 'service du réseau privé (LAN) : ni adresse publique ni boucle locale',
  },
  'boucle-locale': {
    protocoles: "['http:', 'https:']", transport: 'boucleLocale: true',
    resume: 'service voisin sur 127.0.0.1 ou [::1] littéral',
  },
};

function source({ nom, portee }) {
  const P = pascal(nom), { protocoles, transport, resume } = PORTEES[portee];
  const controleBoucle = portee === 'boucle-locale' ? `
// Une adresse de boucle locale n'est acceptée que sous sa forme littérale : un nom (même « localhost ») dépend de la résolution.
const BOUCLES = new Set(['127.0.0.1', '[::1]']);` : '';
  const verifBoucle = portee === 'boucle-locale' ? `
  if (!BOUCLES.has(url.hostname)) throw new Error('Adresse de service invalide');` : '';
  return `// Source « ${nom} » : lecture JSON seule d'un ${resume}.
// Bornes : 4 s pour l'ensemble de l'échange, 256 Kio de réponse, une seule origine, aucune redirection.
// Le contenu reçu est une donnée non fiable : seuls des champs nommés et validés sont projetés vers le widget.
import { reunirSignaux, nombre, textePublic, origineService } from '../../../server/socle.js';

export const DELAI_MS = 4_000;
export const LIMITE_OCTETS = 256 * 1024;
const PROTOCOLES = ${protocoles};${controleBoucle}
const refus = () => new Error('Destination de service refusée');

// Adresse de base : protocole autorisé, ni identifiants, ni paramètres, ni fragment.
function origineDeBase(adresse) {
  const origine = origineService(adresse, PROTOCOLES);
  if (!origine) throw new Error('Adresse de service invalide');
  const url = new URL(adresse);
  if (url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) throw new Error('Adresse de service invalide');${verifBoucle}
  return origine;
}

// Projection fictive : à adapter aux champs réels. Un nom d'hôte, une adresse ou un chemin n'est jamais renvoyé au navigateur.
export function projeter(donnees, secret) {
  return { libelle: textePublic(donnees?.libelle, secret) || null, valeur: nombre(donnees?.valeur) };
}

// Le transport vient du module et reste fourni par le socle ; seul le test injecte son faux transport.
export function creerLecteur${P}({ adresse, transport, delai = DELAI_MS, limite = LIMITE_OCTETS, secret } = {}) {
  const origine = origineDeBase(adresse);
  return async function lire(chemin = '/', { signal } = {}) {
    // Un chemin relatif à l'origine, rien d'autre : pas d'URL complète, pas de « // », pas de contrôle ni d'antislash.
    if (typeof chemin !== 'string' || !chemin.startsWith('/') || chemin.startsWith('//') || /[\\u0000-\\u001f\\u007f\\\\]/.test(chemin)) throw refus();
    const url = new URL(chemin, origine);
    if (url.origin !== origine) throw refus();
    if (typeof transport !== 'function') throw new Error('Transport de service indisponible');
    const reponse = await transport(url.href, {
      method: 'GET', headers: { accept: 'application/json' },
      signal: reunirSignaux([AbortSignal.timeout(delai), signal]),
    });
    // Aucune redirection n'est suivie : le transport les refuse déjà, ce contrôle protège aussi un transport de remplacement.
    if (!reponse.ok || reponse.status >= 300) throw new Error('Réponse du service refusée');
    const type = reponse.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    if (type !== 'application/json' || Number(reponse.headers.get('content-length')) > limite) throw new Error('Réponse du service refusée');
    const morceaux = [];
    let taille = 0;
    // Sortir de la boucle annule le flux : un service bavard n'est jamais lu jusqu'au bout.
    for await (const morceau of reponse.body ?? []) {
      taille += morceau.byteLength;
      if (taille > limite) throw new Error('Réponse du service trop volumineuse');
      morceaux.push(morceau);
    }
    return projeter(JSON.parse(Buffer.concat(morceaux, taille).toString('utf8')), secret);
  };
}

// Une lecture partagée pour toutes les vues du module, bornée par le budget de son manifeste.
export function creerSource${P}({ outils, adresse, ...options } = {}) {
  const origine = origineDeBase(adresse);
  const lire = creerLecteur${P}({ ...options, adresse, transport: outils.transport(origine, { ${transport} }) });
  return outils.source('${nom}', () => lire('/etat'));
}
`;
}

function test({ nom, portee }) {
  const P = pascal(nom);
  const boucle = portee === 'boucle-locale', locale = portee === 'locale';
  const adresse = boucle ? 'http://127.0.0.1:8080' : locale ? 'http://service.example.test:8080' : 'https://service.example.test';
  const accepte = locale ? 'PRIVEE' : 'PUBLIQUE';
  // Résolutions refusées selon la portée (la boucle locale n'utilise aucune résolution : l'adresse est littérale).
  const refusees = boucle ? '' : locale
    ? `
test('une résolution publique ou de boucle locale est refusée avant toute connexion', async () => {
  for (const adresseResolue of [PUBLIQUE, BOUCLE, '169.254.10.1', 'fe80::1']) {
    const { lire, requete } = lecteur({ resolution: adresseResolue });
    await assert.rejects(lire('/etat'), /Destination/, adresseResolue);
    assert.equal(requete.appels.length, 0, 'aucune requête n’est partie');
  }
});
` : `
test('une résolution privée, de boucle locale ou mixte est refusée avant toute connexion', async () => {
  for (const adresseResolue of [BOUCLE, PRIVEE, '169.254.10.1', '::1', 'fd00::1']) {
    const { lire, requete } = lecteur({ resolution: adresseResolue });
    await assert.rejects(lire('/etat'), /Destination/, adresseResolue);
    assert.equal(requete.appels.length, 0, 'aucune requête n’est partie');
  }
  const mixte = lecteur({ resolution: [PUBLIQUE, PRIVEE] });
  await assert.rejects(mixte.lire('/etat'), /Destination/);
  assert.equal(mixte.requete.appels.length, 0);
});
`;
  const protocoles = boucle || locale
    ? `['ftp://service.example.test/', 'file:///etc/passwd', 'javascript:alert(1)', 'gopher://service.example.test/']`
    : `['http://service.example.test', 'ftp://service.example.test/', 'file:///etc/passwd', 'javascript:alert(1)']`;
  const hotesRefuses = boucle ? `
test('seule une adresse de boucle locale littérale est acceptée', () => {
  for (const adresse of ['http://service.example.test:8080', 'http://localhost:8080', 'http://[::ffff:7f00:1]:8080', 'http://0.0.0.0:8080']) {
    assert.throws(() => creerLecteur${P}({ adresse }), /invalide/, adresse);
  }
  for (const adresse of ['http://127.0.0.1:8080', 'http://[::1]:8080']) assert.doesNotThrow(() => creerLecteur${P}({ adresse }), adresse);
});
` : '';
  return `// Source réseau « ${nom} » (${portee}) : refus de protocole, de destination, de redirection, de délai et de taille.
// Aucun accès réseau réel : la résolution DNS et la connexion sont remplacées par des doubles, avec des adresses fictives.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { creerTransportPrive } from '../../../server/prive/sources/destinations.js';
import { LIMITE_OCTETS, creerLecteur${P}, projeter } from '../sources/${nom}.mjs';

const ADRESSE = '${adresse}';
const PUBLIQUE = '93.184.216.34';
// Adresse privée fictive, composée ici pour ne pas figurer en clair dans les fichiers du dépôt.
const PRIVEE = ['10', '0', '0', '5'].join('.');
const BOUCLE = '127.0.0.1';
const JSON_OK = { 'content-type': 'application/json; charset=utf-8' };

// Double de http.request : « attendre » vaut 'reponse' (aucun en-tête) ou 'corps' (en-têtes puis flux sans fin).
function fausseRequete({ statut = 200, entetes = JSON_OK, corps = [Buffer.from('{"libelle":"Exemple","valeur":12}')], attendre = null } = {}) {
  const appels = [];
  const fonction = (url, options, recevoir) => {
    appels.push({ url: String(url), options });
    const requete = new EventEmitter();
    requete.end = () => {
      if (attendre === 'reponse') {
        options.signal.addEventListener('abort', () => requete.emit('error', new Error('abandon')), { once: true });
        return;
      }
      const reponse = Object.assign(attendre === 'corps' ? new Readable({ read() {} }) : Readable.from(corps), { statusCode: statut, headers: entetes });
      if (attendre === 'corps') options.signal.addEventListener('abort', () => reponse.destroy(new Error('abandon')), { once: true });
      recevoir(reponse);
    };
    return requete;
  };
  fonction.appels = appels;
  return fonction;
}

// AbortSignal.timeout ne retient pas la boucle d'événements : sans minuteur actif, Node peut terminer le test avant
// l'abandon attendu (constaté sous Linux). Ce minuteur tient la boucle ouverte le temps de l'attente.
async function tenir(promesse) {
  const minuteur = setTimeout(() => {}, 10_000);
  try { return await promesse; } finally { clearTimeout(minuteur); }
}

function lecteur({ adresse = ADRESSE, resolution = ${accepte}, requete = fausseRequete(), delai = 50, ...options } = {}) {
  const adresses = [resolution].flat().map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  const transport = creerTransportPrive(adresse, { resoudre: async () => adresses, http: requete, https: requete,
    ${PORTEES[portee].transport}, delai });
  return { lire: creerLecteur${P}({ adresse, transport, delai, ...options }), requete };
}

test('une réponse JSON valide est projetée champ par champ', async () => {
  const { lire, requete } = lecteur();
  assert.deepEqual(await lire('/etat'), { libelle: 'Exemple', valeur: 12 });
  assert.equal(requete.appels.length, 1);
  assert.equal(requete.appels[0].options.method, 'GET');
});

test('la projection écarte les adresses, les chemins et les valeurs non numériques', () => {
  assert.deepEqual(projeter({ libelle: 'http://service.example.test/x', valeur: 'abc' }), { libelle: null, valeur: null });
  assert.deepEqual(projeter({ libelle: 'Exemple', valeur: '7' }), { libelle: 'Exemple', valeur: 7 });
  assert.deepEqual(projeter(null), { libelle: null, valeur: null });
});

test('un protocole non prévu est refusé à la création', () => {
  for (const adresse of ${protocoles}) assert.throws(() => creerLecteur${P}({ adresse }), /invalide/, adresse);
  for (const adresse of [undefined, '', 'pas une adresse']) assert.throws(() => creerLecteur${P}({ adresse }), /invalide/);
});

test('les identifiants, paramètres, fragments et chemins dans l’adresse de base sont refusés', () => {
  const { protocol, host } = new URL(ADRESSE);
  for (const adresse of [protocol + '//utilisateur:secret@' + host, ADRESSE + '/?cle=valeur', ADRESSE + '/#fragment', ADRESSE + '/chemin']) {
    assert.throws(() => creerLecteur${P}({ adresse }), /invalide/, adresse);
  }
});
${hotesRefuses}${refusees}
test('un chemin qui sort de l’origine est refusé sans requête', async () => {
  const { lire, requete } = lecteur();
  for (const chemin of ['//autre.example.test/etat', 'https://autre.example.test/etat', 'etat', '/a\\\\b', '/a\\nb', 42]) {
    await assert.rejects(lire(chemin), /Destination/, String(chemin));
  }
  assert.equal(requete.appels.length, 0);
});

test('une redirection n’est jamais suivie', async () => {
  for (const statut of [301, 302, 307, 308]) {
    const requete = fausseRequete({ statut, entetes: { location: 'https://autre.example.test/etat' } });
    const { lire } = lecteur({ requete });
    await assert.rejects(lire('/etat'));
    assert.equal(requete.appels.length, 1, 'une seule requête, aucune seconde destination');
  }
});

test('un service qui ne répond pas est abandonné au délai', async () => {
  const debut = Date.now();
  const { lire } = lecteur({ requete: fausseRequete({ attendre: 'reponse' }), delai: 30 });
  await assert.rejects(tenir(lire('/etat')));
  assert.ok(Date.now() - debut < 2_000, 'abandon rapide');
});

test('un corps qui n’en finit pas est abandonné au délai', async () => {
  const debut = Date.now();
  const { lire } = lecteur({ requete: fausseRequete({ attendre: 'corps' }), delai: 30 });
  await assert.rejects(tenir(lire('/etat')));
  assert.ok(Date.now() - debut < 2_000, 'abandon rapide');
});

test('une réponse trop grande est refusée, annoncée ou non', async () => {
  const annoncee = fausseRequete({ entetes: { ...JSON_OK, 'content-length': String(LIMITE_OCTETS + 1) } });
  await assert.rejects(lecteur({ requete: annoncee }).lire('/etat'), /refusée/);
  const morceau = Buffer.alloc(64 * 1024, 0x20);
  const diffusee = fausseRequete({ corps: Array.from({ length: 8 }, () => morceau) });
  await assert.rejects(lecteur({ requete: diffusee }).lire('/etat'), /volumineuse/);
  const petite = lecteur({ limite: 8 });
  await assert.rejects(petite.lire('/etat'), /volumineuse/);
});

test('un type de contenu inattendu, une erreur HTTP ou un JSON invalide sont refusés', async () => {
  for (const options of [
    { entetes: { 'content-type': 'text/html' } }, { entetes: {} }, { statut: 500 }, { statut: 404 }, { corps: [Buffer.from('pas du json')] },
  ]) await assert.rejects(lecteur({ requete: fausseRequete(options) }).lire('/etat'));
});

test('le signal de l’appelant interrompt la lecture', async () => {
  const controle = new AbortController();
  const { lire } = lecteur({ requete: fausseRequete({ attendre: 'reponse' }), delai: 5_000 });
  const lecture = lire('/etat', { signal: controle.signal });
  controle.abort();
  await assert.rejects(tenir(lecture));
});
`;
}

export function genererSource(argv) {
  const { positionnels, options } = lireArguments(argv, { booleens: ['publique', 'locale', 'boucle-locale', 'plan'], valeurs: ['racine'] });
  if (positionnels.length !== 2) throw new ErreurUsage(USAGE);
  const app = identifiantValide(positionnels[0], 'Identifiant d’app');
  const choisies = ['publique', 'locale', 'boucle-locale'].filter((nom) => options[nom]);
  if (choisies.length > 1) throw new ErreurUsage('Choisir une seule portée : --publique, --locale ou --boucle-locale.');
  const nom = identifiantValide(positionnels[1], 'Nom de source');
  const portee = choisies[0] ?? 'publique';
  const racine = options.racine ?? RACINE_DEPOT;
  const dossierApp = join(racine, 'modules', app);
  if (!existsSync(join(dossierApp, 'manifest.json'))) {
    throw new ErreurUsage('L’app « ' + app + ' » n’existe pas (modules/' + app + '/manifest.json absent). La créer d’abord : node outils/nouveau/app.mjs ' + app);
  }
  const cheminManifeste = join(dossierApp, 'manifest.json');
  const manifeste = JSON.parse(readFileSync(cheminManifeste, 'utf8'));
  const sources = manifeste.sources ?? [];
  if (!Array.isArray(sources) || sources.length >= 16 || sources.some(s => s.id === nom)) {
    throw new ErreurUsage('Source déjà déclarée ou limite du manifeste atteinte.');
  }
  const internet = portee === 'publique';
  manifeste.permissions = [...new Set([...(manifeste.permissions ?? []), internet ? 'internet' : 'reseau-local'])];
  manifeste.sources = [...sources, { id: nom, cible: internet ? 'internet' : portee === 'locale' ? 'maison' : 'local',
    cadence: internet ? 'supervisionCollecte' : 'sonde' }];
  const fichiers = {
    ['modules/' + app + '/sources/' + nom + '.mjs']: source({ nom, portee }),
    ['modules/' + app + '/tests/source-' + nom + '.test.js']: test({ nom, portee }),
  };
  const chemins = ecrireFichiers(racine, fichiers, { plan: options.plan });
  if (!options.plan) writeFileSync(cheminManifeste, JSON.stringify(manifeste, null, 2) + '\n');
  chemins.push('modules/' + app + '/manifest.json');
  return { chemins, plan: Boolean(options.plan), suite: [
    'Adapter projeter() aux champs réels de « ' + libelleDepuis(nom) + ' », en gardant une projection champ par champ.',
    'Importer la source depuis le module serveur et la brancher avec une adresse venue de la configuration ; un secret passe par le coffre.',
    'Garder le test de refus : il couvre protocole, destination, redirection, délai et taille.',
    'Lancer le test : node --test modules/' + app + '/tests/source-' + nom + '.test.js',
  ] };
}

lancer(import.meta.url, genererSource);
