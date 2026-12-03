import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerStockage, valider, projectionPublique } from '../server/disposition.js';
import { lireManifestesModules } from '../server/prive/modules.js';

const fichierDefaut = new URL('../data/disposition.defaut.json', import.meta.url).pathname;
const brut = () => JSON.parse(readFileSync(fichierDefaut, 'utf8'));
const lecture = (d, options) => {
  const v = valider(d, { lectureHistorique: true, ...options });
  assert.equal(v.ok, true, v.erreurs?.join(' | '));
  return v.disposition;
};

test('le Dock migre l’App Store depuis la page privée sans déplacer les autres éléments', () => {
  const ancienne = brut();
  ancienne.reglages.appStorePropose = true;
  const page = ancienne.pages.find((p) => p.prive);
  const temoin = lecture(ancienne);
  page.elements.push({ type: 'systeme', id: 'appstore', col: 11, lig: 5, w: 1, h: 1 });
  const migree = lecture(ancienne);
  assert.deepEqual(migree.dock.slice(-2), ['appstore', 'reglages']);
  assert.deepEqual(migree.pages, temoin.pages);
  assert.deepEqual(migree.profils, temoin.profils);
  assert.deepEqual(lecture(migree), migree);
});

test('la migration retire la page devenue vide sans invalider son profil', () => {
  const ancienne = brut();
  const id = 'ancien-appstore';
  ancienne.pages.push({ id, prive: true, elements: [{ type: 'systeme', id: 'appstore', col: 0, lig: 0, w: 1, h: 1 }] });
  ancienne.profils = [{ id: 'prive', nom: 'Privé', icone: 'maison', public: false, pages: [id] }];
  const migree = lecture(ancienne);
  assert.equal(migree.pages.some((page) => page.id === id), false);
  assert.ok(migree.profils.every((profil) => !profil.pages.includes(id)));
});

test('le stockage rétablit les icônes fixes dans l’ordre sans prendre une place aux quatre apps', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'appstore-stockage-'));
  try {
    const fichierDefaut = new URL('./exemples/catalogue.json', import.meta.url).pathname;
    const stockage = creerStockage({ dossierDonnees: dossier, fichierDefaut });
    const apps = ['plex', 'kavita', 'seerr', 'tautulli'];
    for (const dock of [apps, ['reglages', 'appstore', ...apps, 'appstore', 'qbittorrent']]) {
      const rep = stockage.ecrire({ ...stockage.lire(), dock });
      assert.equal(rep.ok, true, rep.erreurs?.join(' | '));
      assert.deepEqual(rep.disposition.dock, [...apps, 'appstore', 'reglages']);
    }
    const relu = creerStockage({ dossierDonnees: dossier, fichierDefaut }).lire();
    assert.deepEqual(relu, stockage.lire());
  } finally { rmSync(dossier, { recursive: true, force: true }); }
});

test('le stockage suit la disponibilité du module sans redémarrage', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'appstore-disponibilite-'));
  let actif = false;
  try {
    const stockage = creerStockage({ dossierDonnees: dossier, fichierDefaut, appStoreActif: () => actif });
    assert.deepEqual(stockage.lire().dock, ['reglages']);
    actif = true;
    assert.deepEqual(stockage.lire().dock, ['appstore', 'reglages']);
    actif = false;
    assert.deepEqual(stockage.lire().dock, ['reglages']);
  } finally { rmSync(dossier, { recursive: true, force: true }); }
});

test('un module App Store omis est ignoré lors de la relecture du Dock', () => {
  const manifestes = lireManifestesModules(new URL('../modules/', import.meta.url).pathname);
  manifestes.delete('appstore');
  const d = brut();
  d.dock = ['appstore', 'reglages'];
  assert.deepEqual(lecture(d, { manifestes }).dock, ['reglages']);
});

test('la projection publique conserve Réglages et écarte l’App Store et son ancien marqueur', () => {
  const d = lecture(brut());
  assert.equal(JSON.stringify(projectionPublique(d)).includes('appstore'), false);
  assert.equal(projectionPublique(d).dock.at(-1), 'reglages');
});
