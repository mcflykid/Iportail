import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lireEtatCatalogue } from '../server/prive/catalogue-apps.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerApplication } from './serveur-fixture.mjs';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';

test('migre et restaure les choix d’apps sur un catalogue initialisé automatiquement', async (t) => {
  const { migrerCatalogueApps } = await import('../server/prive/catalogue-coffre.js');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-catalogue-coffre-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, 'modules-catalogue.json');
  const etat = { version: 1, rev: 12, installes: ['hp'], desactives: ['fichiers'], migrations: ['hp-optionnel'] };
  await writeFile(fichier, JSON.stringify(etat), { mode: 0o600 });
  const ouvrir = () => creerCoffre({ dossier, env: {}, lectureStricte: true });
  assert.equal(migrerCatalogueApps(dossier, ouvrir), true);
  assert.equal(migrerCatalogueApps(dossier, ouvrir), false);
  await assert.rejects(readFile(fichier), { code: 'ENOENT' });
  assert.deepEqual(lireEtatCatalogue(dossier, () => {}, { coffre: ouvrir() }), etat);
  const phrase = 'Phrase fictive pour le catalogue';
  const { archive } = await creerPortabiliteCoffre(ouvrir(), {}).exporter(phrase);
  const destination = join(dossier, 'cible');
  const coffre = creerCoffre({ dossier: destination, env: {} });
  assert.deepEqual(lireEtatCatalogue(destination, () => {}, { coffre, hpDeplace: true }).installes, []);
  const outil = creerPortabiliteCoffre(coffre, { MODULES_DESACTIVES: 'hp' });
  const plan = await outil.apercu(archive, phrase);
  assert.deepEqual(plan.conflits, []);
  assert.deepEqual(plan.ajouts, ['CATALOGUE_CHOIX_APPS']);
  await outil.importer(archive, phrase, plan.empreinte);
  assert.deepEqual(lireEtatCatalogue(destination, () => {}, { coffre }), etat);
  const app = creerApplication({ dossierDonnees: destination, env: { MODULES_DESACTIVES: 'hp' }, role: 'prive', journal() {} });
  await new Promise((ok, non) => app.admin.once('error', non).listen(0, '127.0.0.1', ok));
  t.after(() => new Promise(ok => { app.admin.close(ok); app.admin.closeAllConnections(); }));
  const { jeton } = app.auth.creerSession();
  const base = 'http://127.0.0.1:' + app.admin.address().port;
  const actifs = await fetch(base + '/admin/api/prive/modules', {
    headers: { Cookie: app.auth.nomCookie + '=' + jeton },
  }).then(r => r.json());
  assert.ok(actifs.modules.includes('actualites'));
  assert.ok(!actifs.modules.includes('fichiers') && !actifs.modules.includes('hp'));
  const { ecrireCatalogueCoffre } = await import('../server/prive/catalogue-coffre.js');
  ecrireCatalogueCoffre(coffre, destination, { ...etat, installes: ['guide'] });
  const conflit = await outil.apercu(archive, phrase);
  assert.deepEqual(conflit.conflits, ['CATALOGUE_CHOIX_APPS']);
});
