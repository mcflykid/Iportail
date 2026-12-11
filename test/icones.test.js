import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { ACCES } from '../server/prive/acces.js';
import { SERVICES_PRIVES } from '../server/disposition.js';
import { FAMILLES, familleDe, natureDe } from '../web/public/services-modele.js';

const appareils = ['xbox', 'playstation', 'appletv', 'imprimante', 'freebox', 'netgear', 'synology', 'hue', 'prive-camera'];
const nouveaux = new Set(appareils.map((id) => id + '.svg'));
const anciens = new Set(readdirSync(new URL('../assets/icons/', import.meta.url)));
const dossier = new URL('../assets/icons-v2/', import.meta.url);
const base = new URL('../docs/icones-comparaison.html', import.meta.url);
const entree = (nom) => readFileSync(new URL(nom, dossier));
const nomValide = (nom) => /^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:png|svg)$/.test(nom);
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function crc32(octets) {
  let crc = 0xffffffff;
  for (const octet of octets) {
    crc ^= octet;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function verifierPNG(octets, fichier) {
  assert.ok(octets.length <= 150 * 1024, fichier);
  assert.deepEqual(octets.subarray(0, 8), signature, fichier);
  assert.equal(octets.readUInt32BE(8), 13, fichier);
  assert.equal(octets.toString('ascii', 12, 16), 'IHDR', fichier);
  assert.equal(octets.readUInt32BE(16), 512, fichier);
  assert.equal(octets.readUInt32BE(20), 512, fichier);
  assert.ok([2, 3].includes(octets[25]), fichier + ' doit être opaque');
  assert.equal(octets.readUInt32BE(29), crc32(octets.subarray(12, 29)), fichier);
  for (let offset = 8; offset + 12 <= octets.length;) {
    const taille = octets.readUInt32BE(offset);
    const type = octets.toString('ascii', offset + 4, offset + 8);
    assert.notEqual(type, 'tRNS', fichier + ' doit être opaque');
    offset += taille + 12;
    assert.ok(offset <= octets.length, fichier);
    if (type === 'IEND') {
      assert.equal(taille, 0, fichier);
      assert.equal(offset, octets.length, fichier);
      return;
    }
  }
  assert.fail(fichier + ' sans bloc IEND');
}

const BALISES = new Set(['svg', 'path', 'g', 'defs', 'linearGradient', 'stop']);
const ATTRIBUTS = new Set(['xmlns', 'width', 'height', 'viewBox', 'd', 'fill', 'stroke', 'stroke-width', 'stroke-linecap',
  'stroke-linejoin', 'opacity', 'transform', 'id', 'x2', 'y2', 'stop-color', 'offset']);
function verifierSVG(octets, fichier) {
  assert.ok(octets.length <= 40 * 1024, fichier);
  const texte = octets.toString('utf8').trim();
  assert.doesNotMatch(texte, /<(?:script|foreignObject|image)\b|@import|@font-face|\bon[a-z]+\s*=|\bhref\s*=|data\s*:/i, fichier);
  assert.doesNotMatch(texte, /url\(\s*(?!#[a-z][\w-]*\))/i, fichier);
  assert.match(texte, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, fichier);
  const taille = fichier.startsWith('pictos/') ? 24 : 512;
  assert.match(texte, new RegExp(`width="${taille}" height="${taille}" viewBox="0 0 24 24"`), fichier);
  const pile = [];
  let position = 0;
  for (const balise of texte.matchAll(/<(\/?)([a-zA-Z]+)((?:\s+[\w-]+="[^"<>]*")*)\s*(\/?)>/g)) {
    assert.equal(texte.slice(position, balise.index).trim(), '', fichier);
    position = balise.index + balise[0].length;
    const [, ferme, nom, attributs, unique] = balise;
    assert.ok(BALISES.has(nom), fichier + ' · ' + nom);
    if (ferme) assert.equal(pile.pop(), nom, fichier);
    else {
      if (!unique) pile.push(nom);
      for (const [, cle, valeur] of attributs.matchAll(/([\w-]+)="([^"]*)"/g)) {
        assert.ok(ATTRIBUTS.has(cle), fichier + ' · ' + cle);
        assert.ok(cle === 'xmlns' || !/https?:|\/\/|&|@|\\/.test(valeur), fichier + ' · ' + cle);
      }
    }
  }
  assert.equal(position, texte.length, fichier);
  assert.deepEqual(pile, [], fichier);
  if (taille === 24) {
    assert.match(texte, /fill="none" stroke="currentColor" stroke-width="1\.7" stroke-linecap="round" stroke-linejoin="round"/, fichier);
    assert.doesNotMatch(texte, /#[0-9a-f]|url\(/i, fichier);
  }
}

test('les nouvelles icônes d’app ont un homologue exact et respectent le format', () => {
  const liste = readdirSync(dossier, { withFileTypes: true });
  const fichiers = liste.filter((x) => x.isFile());
  assert.ok(fichiers.some(({ name }) => name === 'portail.png'));
  for (const { name } of fichiers) {
    assert.ok(nomValide(name) && (anciens.has(name) || nouveaux.has(name)), name);
    (name.endsWith('.svg') ? verifierSVG : verifierPNG)(entree(name), name);
  }
  assert.deepEqual(liste.filter((x) => x.isDirectory()).map(({ name }) => name).sort(), ['apps', 'divers', 'dossiers', 'familles', 'pictos', 'systeme']);
});

function verifierVariantes(repertoire, noms) {
  const fichiers = [];
  for (const nom of noms) for (const variante of [nom, nom + '-sombre']) {
    fichiers.push([variante + '.png', 1024], [variante + '-180.png', 180]);
  }
  for (const [nom, taille] of fichiers) {
    const octets = entree(repertoire + '/' + nom);
    assert.deepEqual(octets.subarray(0, 8), signature, nom);
    assert.equal(octets.toString('ascii', 12, 16), 'IHDR', nom);
    assert.equal(octets.readUInt32BE(16), taille, nom);
    assert.equal(octets.readUInt32BE(20), taille, nom);
    assert.equal(octets.readUInt32BE(29), crc32(octets.subarray(12, 29)), nom);
    assert.ok(octets.length <= (taille === 180 ? 64 : 1024) * 1024, nom);
  }
}

test('les icônes système existent en clair et en sombre dans les deux tailles PNG', () => {
  const noms = ['reglages', 'bibliotheque', 'fichiers', 'maison', 'actualites', 'calendrier'];
  assert.equal(readdirSync(new URL('systeme/', dossier)).length, noms.length * 4);
  verifierVariantes('systeme', noms);
});

test('les deux thèmes de TV ont les deux tailles PNG et utilisent le petit format à l’affichage', async () => {
  const { ICONE_TV, cheminIconeApp, cheminSecoursApp } = await import('../web/public/icones-apps.js');
  const noms = ['tv-180', 'tv-sombre-180', 'tv', 'tv-sombre'];
  assert.equal(ICONE_TV, '/assets/icons-v2/divers/tv.png');
  for (const nom of noms) {
    const chemin = '/assets/icons-v2/divers/' + nom + '.png';
    assert.equal(cheminIconeApp(chemin, false), '/assets/icons-v2/divers/tv-180.png');
    assert.equal(cheminIconeApp(chemin, true), '/assets/icons-v2/divers/tv-sombre-180.png');
    assert.equal(cheminSecoursApp(chemin, 'tv'), ICONE_TV);
  }
  assert.equal(cheminIconeApp('/assets/icons-v2/divers/tv-autre.png', true), '/assets/icons-v2/divers/tv-autre.png');
  assert.equal(cheminIconeApp('/assets/icons/freebox.svg', true), '/assets/icons/freebox.svg');
  verifierVariantes('divers', ['tv']);
  assert.notDeepEqual(entree('divers/tv-180.png'), entree('divers/tv-sombre-180.png'));
});

test('les chemins historiques Apple TV suivent le thème des raccourcis sans remplacer les icônes personnalisées', async () => {
  const { cheminIconeApp, cheminSecoursApp } = await import('../web/public/icones-apps.js');
  const chemins = ['/assets/icons/appletv.svg', '/assets/icons-v2/appletv.svg'];
  const base = '/assets/icons-v2/apps/appletv';
  for (const suffixe of ['', '-180', '-sombre', '-sombre-180']) chemins.push(base + suffixe + '.png');
  for (const chemin of chemins) {
    assert.equal(cheminIconeApp(chemin, false, 'lecteur-fictif'), base + '-180.png', chemin);
    assert.equal(cheminIconeApp(chemin, true, 'lecteur-fictif'), base + '-sombre-180.png', chemin);
    assert.equal(cheminSecoursApp(chemin, 'lecteur-fictif'), '/assets/icons/appletv.svg', chemin);
  }
  for (const id of ['tv', 'appletv']) {
    const personnalisee = '/assets/icons-v2/apps/appletv-personnalisee.png';
    assert.equal(cheminIconeApp(personnalisee, false, id), personnalisee);
    assert.equal(cheminIconeApp(personnalisee, true, id), personnalisee);
    assert.equal(cheminSecoursApp(personnalisee, id), personnalisee);
  }
});

test('les apps du registre ont leurs quatre PNG et résolvent le thème sans modifier la disposition', async () => {
  const { ICONES_APPS, cheminIconeApp } = await import('../web/public/icones-apps.js');
  const ids = 'plex kavita seerr qbittorrent tautulli prowlarr sonarr radarr profilarr agregarr posterizarr synology freebox hp netgear dockhand'.split(' ');
  assert.ok(ids.every(id => Object.hasOwn(ICONES_APPS, id)), 'les anciens choix restent disponibles');
  const idsRegistre = Object.keys(ICONES_APPS);
  const natives = ['airvpn', 'appletv', 'appstore', 'atelier3d', 'playstation', 'serveur', 'xbox', 'meteo', 'horloge', 'guide', 'notifications', 'musique', 'assistant'];   // voir test/icones-natives.test.js
  const actifs = readdirSync(new URL('apps/', dossier)).filter((nom) => nom.endsWith('.png'));
  assert.equal(actifs.length, new Set([...idsRegistre, ...natives]).size * 4);
  verifierVariantes('apps', idsRegistre);
  const disposition = JSON.parse(readFileSync(new URL('../data/disposition.defaut.json', import.meta.url)));
  for (const id of ids) {
    const ancien = disposition.apps[id]?.icone ?? '/assets/icons/' + ICONES_APPS[id][1];
    assert.equal(cheminIconeApp(ancien, false, id), '/assets/icons-v2/apps/' + id + '-180.png');
    assert.equal(cheminIconeApp(ancien, true, id), '/assets/icons-v2/apps/' + id + '-sombre-180.png');
    assert.notDeepEqual(entree('apps/' + id + '-180.png'), entree('apps/' + id + '-sombre-180.png'));
  }
  // Alias sans fichier (Jellyseerr) : résolu par son chemin même sous un autre identifiant, sans requête vers un fichier absent.
  for (const ancien of ['/assets/icons/jellyseerr.svg', '/assets/icons-v2/jellyseerr.svg']) {
    assert.equal(cheminIconeApp(ancien, false, 'jelly'), '/assets/icons-v2/apps/seerr-180.png');
    assert.equal(cheminIconeApp(ancien, true, 'jelly'), '/assets/icons-v2/apps/seerr-sombre-180.png');
    assert.equal(cheminIconeApp(ancien, false), '/assets/icons-v2/apps/seerr-180.png');
  }
  // Les deux alias historiques sans fichier restent résolus.
  assert.equal(cheminIconeApp('/assets/icons/homeassistant.svg', true, 'domotique'), '/assets/icons-v2/familles/maison-sombre-180.png');
  // Choix de l’utilisateur préservés : une autre icône, un ancien Seerr sous un autre id ou TV restent intacts.
  assert.equal(cheminIconeApp('/assets/icons/seerr.svg', false, 'autre'), '/assets/icons/seerr.svg');
  assert.equal(cheminIconeApp('/assets/icons/lidarr.svg', false, 'kavita'), '/assets/icons/lidarr.svg');
  assert.equal(cheminIconeApp('/assets/icons/kavita.svg', false, 'plex'), '/assets/icons/kavita.svg');
  assert.equal(cheminIconeApp('/assets/icons-v2/apps/kavita.png', true, 'plex'), '/assets/icons-v2/apps/kavita-sombre-180.png');
  assert.equal(cheminIconeApp('/assets/icons/filebrowser.svg', true, 'filebrowser'), '/assets/icons-v2/apps/filebrowser-sombre-180.png');
});

test('le registre des pictogrammes et les huit variantes de dossiers sont complets et sûrs', () => {
  const index = JSON.parse(entree('pictos/index.json'));
  const pictos = readdirSync(new URL('pictos/', dossier)).filter((nom) => nom !== 'index.json').sort();
  assert.deepEqual(Object.values(index).sort(), pictos);
  for (const [id, fichier] of Object.entries(index)) {
    assert.match(id, /^(systeme|widget|piece|glyphe|meteo)-[a-z0-9-]+$/);
    assert.equal(fichier, id + '.svg');
    assert.ok(nomValide(fichier));
    verifierSVG(entree('pictos/' + fichier), 'pictos/' + fichier);
  }
  const couleurs = ['bleu', 'gris', 'jaune', 'orange', 'rose', 'rouge', 'vert', 'violet'].map((id) => id + '.svg');
  assert.deepEqual(readdirSync(new URL('dossiers/', dossier)).filter(nom => nom.endsWith('.svg')).sort(), couleurs);
  for (const nom of couleurs) verifierSVG(entree('dossiers/' + nom), 'dossiers/' + nom);
});

test('la comparaison locale montre toutes les sources et ne charge aucun script ni fichier distant', () => {
  const page = readFileSync(base, 'utf8');
  assert.doesNotMatch(page, /<script\b|(?:src|href)=["'](?:https?:|\/\/)/i);
  // Les icônes v2 ont été branchées dans assets/icons : seules les anciennes icônes (hors nouveaux appareils) figurent encore en « Avant » sur la planche.
  for (const nom of anciens) if (!nouveaux.has(nom)) assert.ok(page.includes('../assets/icons/' + nom + '"'), nom);
  for (const [, src] of page.matchAll(/<img src="([^"]+)"/g)) assert.ok(readFileSync(new URL(src, base)).length, src);
});


test('les six familles et les neuf appareils correspondent au registre et figurent sur la planche', () => {
  const page = readFileSync(base, 'utf8');
  const familles = FAMILLES.map((nom) => nom.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll(' ', '-') + '.svg').sort();
  assert.deepEqual(readdirSync(new URL('familles/', dossier)).filter(nom => nom.endsWith('.svg')).sort(), familles);
  for (const nom of familles) {
    assert.ok(nomValide(nom));
    verifierSVG(entree('familles/' + nom), 'familles/' + nom);
    assert.ok(page.includes('icons-v2/familles/' + nom + '"'));
  }
  for (const id of appareils) {
    assert.ok(id === 'prive-camera' ? familleDe(id) === 'Maison' :
      natureDe(id) === 'materiel' && (id === 'netgear' || Object.hasOwn(ACCES, id) || SERVICES_PRIVES.includes(id)));
    verifierSVG(entree(id + '.svg'), id + '.svg');
    assert.ok(page.includes('icons-v2/' + id + '.svg"'));
  }
});

test('les PNG de Kavita, Seerr et TV, ainsi que le résolveur, entrent dans le contexte et l’image Docker', () => {
  const ignore = readFileSync(new URL('../.dockerignore', import.meta.url), 'utf8').split('\n');
  const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  for (const motif of ['!assets/', '!assets/**', '!web/', '!web/**']) assert.ok(ignore.includes(motif), motif);
  for (const copie of ['COPY assets ./assets', 'COPY web ./web']) assert.ok(dockerfile.includes(copie), copie);
  // Aucune exclusion de fichier ne vise les variantes sombres ou les petits formats.
  assert.ok(ignore.every((l) => !/^(?!#|!)\S*(?:\.png|icons-v2|-sombre|-180)/.test(l)));
  for (const [dossierIcone, id] of [['apps', 'kavita'], ['apps', 'seerr'], ['divers', 'tv']]) {
    for (const suffixe of ['', '-180', '-sombre', '-sombre-180']) assert.ok(entree(dossierIcone + '/' + id + suffixe + '.png').length > 0);
  }
});

test('le repli des raccourcis Plex, Kavita et Seerr garde un dessin dédié', async () => {
  const { cheminIconeApp, cheminSecoursApp } = await import('../web/public/icones-apps.js');
  assert.equal(cheminSecoursApp('/assets/icons/plex.png', 'plex'), '/assets/icons-v2/apps/plex.png');
  assert.equal(cheminIconeApp('/assets/icons/plex.png', true, 'lecture-fictive'), '/assets/icons-v2/apps/plex-sombre-180.png');
  assert.equal(cheminSecoursApp('/assets/icons/plex.png', 'lecture-fictive'), '/assets/icons-v2/apps/plex.png');
  assert.equal(cheminSecoursApp('/assets/icons/kavita.svg', 'kavita'), '/assets/icons-v2/apps/kavita.png');
  assert.equal(cheminSecoursApp('/assets/icons/jellyseerr.svg', 'jelly'), '/assets/icons-v2/apps/seerr.png');
  assert.equal(cheminSecoursApp('/assets/icons/seerr.svg', 'seerr'), '/assets/icons-v2/apps/seerr.png');
  assert.equal(cheminSecoursApp('/assets/icons-v2/apps/kavita.png', 'x'), '/assets/icons-v2/apps/kavita.png');
  assert.equal(cheminSecoursApp(null, 'seerr', true), '/assets/icons-v2/apps/seerr.png');
  // Les autres apps gardent leur repli d’origine ; un choix personnalisé n’est pas touché.
  assert.equal(cheminSecoursApp('/assets/icons/sonarr.svg', 'sonarr'), '/assets/icons/sonarr.svg');
  assert.equal(cheminSecoursApp('/assets/icons/lidarr.svg', 'kavita'), '/assets/icons/lidarr.svg');
  // Un logo retiré a pour repli le dessin vectoriel de sa famille.
  assert.equal(cheminSecoursApp('/assets/icons/komga.svg', 'kavita'), '/assets/icons-v2/familles/medias.svg');
});
