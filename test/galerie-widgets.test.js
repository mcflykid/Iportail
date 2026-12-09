// Libellés et icônes des entrées de la galerie « Ajouter un widget » (#876). Données fictives.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { iconeGalerie, nomGroupe } from '../web/admin/galerie-widgets.js';
import { ICONES_APPS, ICONES_SYSTEME } from '../web/public/icones-apps.js';

const racine = new URL('../', import.meta.url);
const fichiers = ['agregarr.svg', 'appletv.svg', 'plex.png'];   // un extrait d'assets/icons
const resoudre = (groupe, id, nomSlug) => iconeGalerie(groupe, id, nomSlug, { fichiers, systeme: ICONES_SYSTEME, apps: ICONES_APPS });
const existe = (chemin) => existsSync(new URL('.' + chemin, racine));

test('les apps natives et les services de la galerie ont leur icône, pas celle du portail', () => {
  const attendus = [
    ['Actualités', 'actualites', 'actualites', '/assets/icons-v2/systeme/actualites-180.png'],
    ['Apple TV', 'apple-tv', 'apple-tv', '/assets/icons/appletv.svg'],
    ['Cross-seed', 'cross-seed', 'cross-seed', '/assets/icons-v2/apps/cross-seed.png'],
    ['Cross-seed', 'crossseed', 'cross-seed', '/assets/icons-v2/apps/cross-seed.png'],
    ['Agregarr', 'agregarr', 'agregarr', '/assets/icons/agregarr.svg'],
  ];
  for (const [groupe, id, nomSlug, chemin] of attendus) {
    assert.equal(resoudre(groupe, id, nomSlug), chemin, groupe);
    assert.ok(existe(chemin), `${chemin} existe dans le dépôt`);
  }
});

test('une app sans icône connue garde l’icône du portail, sans en inventer une', () => {
  assert.equal(resoudre('Deunhealth', 'deunhealth', 'deunhealth'), '/assets/icons-v2/portail.png');
});

test('les entrées prévues gardent leur icône dédiée', () => {
  assert.equal(resoudre('Plex', 'plex', 'plex'), '/assets/icons-v2/plex.png');
  assert.equal(resoudre('Calendrier', 'calendrier', 'calendrier'), '/assets/icons-v2/pictos/widget-sorties.svg');
});

test('les noms de conteneurs prennent une majuscule sans toucher aux graphies connues (#876)', () => {
  assert.equal(nomGroupe('agregarr'), 'Agregarr');
  assert.equal(nomGroupe('cross-seed'), 'Cross-seed');
  assert.equal(nomGroupe('deunhealth'), 'Deunhealth');
  assert.equal(nomGroupe('crossseed'), 'Cross-seed');
  assert.equal(nomGroupe('qbittorrent'), 'qBittorrent');
  assert.equal(nomGroupe('constructor'), 'Constructor', 'un nom hérité de Object ne sert pas de libellé');
});

test('un nom d’icône sans extension est comparé en entier, sans perdre sa dernière lettre', () => {
  assert.equal(iconeGalerie('x', 'qbittorrent', 'x', { fichiers: ['qbittorrent'] }), '/assets/icons/qbittorrent');
  assert.notEqual(iconeGalerie('x', 'fooba', 'fooba', { fichiers: ['foobar'] }), '/assets/icons/foobar');
});
