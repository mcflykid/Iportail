// Le Serveur (la machine qui héberge Iportail), le NAS Synology et la Freebox restent séparés (demande du propriétaire).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerCarteNexus } from '../server/prive/sources/serveurs.js';

const lire = async (module) => {
  const dossier = new URL(`../modules/${module}/portail/`, import.meta.url);
  const noms = (await readdir(dossier)).filter((n) => n.endsWith('.js'));
  return (await Promise.all(noms.map((n) => readFile(new URL(n, dossier), 'utf8')))).join('\n');
};

test('la carte Serveur ne lit ni le NAS ni la box, même configurés', async () => {
  const racine = await mkdtemp(join(tmpdir(), 'separe-'));
  try {
    const carte = await creerCarteNexus({ SUPERVISION_RACINE: racine, DISQUES_SYS: racine,
      SYNOLOGY_URL: 'https://nas.example.test:5001', FREEBOX_URL: 'http://box.example.test' })();
    assert.doesNotMatch(JSON.stringify(carte), /synology|freebox|\bnas\b/i);
    assert.deepEqual([carte.volumes, carte.disques], [[], []]);
  } finally { await rm(racine, { recursive: true, force: true }); }
});

test('chaque app ne demande que les données de sa machine', async () => {
  const routes = (texte) => [...new Set(texte.match(/prive\/(?:serveur\/\w+|supervision\/\w+|freebox[\w/]*|synology[\w/]*)/g))].sort();
  assert.deepEqual(routes(await lire('serveur')), ['prive/serveur/nexus', 'prive/supervision/capteurs', 'prive/supervision/cpu', 'prive/supervision/memoire',
    'prive/supervision/reseau']);
  assert.deepEqual(routes(await lire('synology')), ['prive/serveur/synology', 'prive/supervision/nas', 'prive/synology/dsm']);
  // Aucun lien ni libellé d’une autre machine dans l’app Serveur, feuille de style comprise.
  const feuille = await readFile(new URL('../modules/serveur/portail/serveur.css', import.meta.url), 'utf8');
  assert.doesNotMatch(await lire('serveur') + feuille, /synology|freebox|\bnas\b/i);
  assert.doesNotMatch(await lire('synology'), /Freebox/);
});
