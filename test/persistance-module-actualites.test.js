import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('la persistance Actualités ouvre uniquement sa base et protège les deux clés attribuées', async t => {
  const { persistanceActualites } = await import('../server/prive/persistance-actualites.js');
  const { creerMoteur } = await import('../modules/actualites/serveur/index.js');
  const dossier = mkdtempSync(join(tmpdir(), 'depot-lecteur-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const valeurs = new Map(), coffre = { lire: k => valeurs.get(k), relireValeur: k => valeurs.get(k), ecrire: (k,v) => valeurs.set(k,v) };
  const persistance = persistanceActualites(dossier, coffre);
  assert.throws(() => persistance.coffre.lire('EXEMPLE_ETRANGER'));
  const ouvrir = () => creerMoteur({ persistance });
  ouvrir().abonner([{ url: 'https://journal.example/flux', titre: 'Journal', categorie: '' }]);
  assert.equal(ouvrir().reglages().sources[0].titre, 'Journal');
  assert.deepEqual([...valeurs.keys()].sort(), ['ACTUALITES_ABONNEMENTS', 'ACTUALITES_INDEX_KEY']);
  const temoin = join(dossier, 'temoin'); writeFileSync(temoin, 'protégé');
  rmSync(join(dossier, 'actualites/actualites.sqlite'));
  symlinkSync(temoin, join(dossier, 'actualites/actualites.sqlite'));
  assert.throws(ouvrir);
  assert.equal(readFileSync(temoin, 'utf8'), 'protégé');
});

test('la persistance refuse les dossiers et les journaux SQLite qui sont des liens', async t => {
  const { persistanceActualites } = await import('../server/prive/persistance-actualites.js');
  const d = mkdtempSync(join(tmpdir(), 'base-lecteur-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  mkdirSync(join(d, 'voisin')); symlinkSync(join(d, 'voisin'), join(d, 'actualites'));
  const acces = persistanceActualites(d);
  assert.throws(() => acces.avecBase(() => {}));
  rmSync(join(d, 'actualites')); mkdirSync(join(d, 'actualites'));
  symlinkSync(join(d, 'voisin/note'), join(d, 'actualites/actualites.sqlite-wal'));
  assert.throws(() => acces.avecBase(() => {}));
});

test('une base historique est reprise vers le coffre et cesse d’être lisible sans celui-ci', async t => {
  const { creerMoteur } = await import('../outils/actualites-volume.mjs');
  const { creerCoffre } = await import('../server/prive/coffre.js');
  const dossier = mkdtempSync(join(tmpdir(), 'reprise-lecteur-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const ancien = creerMoteur({ dossier });
  ancien.abonner([{ url: 'https://journal.example/ancien', titre: 'Historique', categorie: 'Archives' }]);
  const lecteur = creerMoteur({ dossier, coffre: creerCoffre({ dossier, env: {} }) });
  assert.equal(lecteur.reglages().sources[0].titre, 'Historique');
  assert.throws(() => ancien.reglages(), /coffre est requis/);
});
