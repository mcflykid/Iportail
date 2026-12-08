import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lireEtatCatalogue } from '../server/prive/catalogue-apps.js';
import { ecrireCatalogueCoffre } from '../server/prive/catalogue-coffre.js';
import { lireManifestesModules } from '../server/prive/modules.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerApplication } from './serveur-fixture.mjs';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';

test('migre et restaure les choix d’apps sur un catalogue initialisé automatiquement', async (t) => {
  const { migrerCatalogueApps } = await import('../server/prive/catalogue-coffre.js');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-catalogue-coffre-'));
  let app;
  t.after(async () => {
    try { if (app) await app.fermer({ ecoutes: [app.admin] }); }
    finally { await rm(dossier, { recursive: true, force: true }); }
  });
  const fichier = join(dossier, 'modules-catalogue.json');
  const etat = { version: 1, rev: 12, installes: ['hp', 'app-inconnue'], desactives: ['fichiers'], migrations: ['hp-optionnel'] };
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
  const manifestes = lireManifestesModules(fileURLToPath(new URL('../modules', import.meta.url)));
  const defaut = lireEtatCatalogue(destination, () => {}, { coffre, manifestes, hpDeplace: true });
  assert.deepEqual(defaut.installes, []);
  assert.ok(defaut.desactives.includes('maison'));
  assert.ok(defaut.desactives.includes('actualites'), 'hors du cœur sur un volume neuf');
  assert.ok(!defaut.desactives.includes('meteo') && !defaut.desactives.includes('appstore'));
  const outil = creerPortabiliteCoffre(coffre, { MODULES_DESACTIVES: 'hp' });
  const plan = await outil.apercu(archive, phrase);
  assert.deepEqual(plan.conflits, []);
  assert.deepEqual(plan.ajouts, ['CATALOGUE_CHOIX_APPS']);
  await outil.importer(archive, phrase, plan.empreinte);
  assert.deepEqual(lireEtatCatalogue(destination, () => {}, { coffre }), etat);
  app = creerApplication({ dossierDonnees: destination, env: { MODULES_DESACTIVES: 'hp' }, role: 'prive', journal() {} });
  await new Promise((ok, non) => app.admin.once('error', non).listen(0, '127.0.0.1', ok));
  const { jeton } = app.auth.creerSession();
  const base = 'http://127.0.0.1:' + app.admin.address().port;
  const actifs = await fetch(base + '/admin/api/prive/modules', {
    headers: { Cookie: app.auth.nomCookie + '=' + jeton },
  }).then(r => r.json());
  assert.ok(actifs.modules.includes('actualites'));
  assert.ok(!actifs.modules.includes('fichiers') && !actifs.modules.includes('hp') && !actifs.modules.includes('app-inconnue'));
  ecrireCatalogueCoffre(coffre, destination, { ...etat, installes: ['guide'] });
  const conflit = await outil.apercu(archive, phrase);
  assert.deepEqual(conflit.conflits, ['CATALOGUE_CHOIX_APPS']);
});

test('un ancien catalogue automatique vide garde ses apps actives après export et restauration', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-catalogue-ancien-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const source = join(dossier, 'source');
  const destination = join(dossier, 'destination');
  const ancien = { version: 1, rev: 1, installes: [], desactives: [], migrations: ['hp-optionnel'] };
  const coffreSource = creerCoffre({ dossier: source, env: {} });
  ecrireCatalogueCoffre(coffreSource, source, ancien);
  const phrase = 'Phrase fictive pour le catalogue';
  const { archive } = await creerPortabiliteCoffre(coffreSource, {}).exporter(phrase);
  const coffre = creerCoffre({ dossier: destination, env: {} });
  const manifestes = lireManifestesModules(fileURLToPath(new URL('../modules', import.meta.url)));
  const options = { coffre, manifestes, hpDeplace: true };
  assert.ok(lireEtatCatalogue(destination, () => {}, options).desactives.includes('maison'));
  const outil = creerPortabiliteCoffre(coffre, {});
  const plan = await outil.apercu(archive, phrase);
  assert.deepEqual(plan.ajouts, ['CATALOGUE_CHOIX_APPS']);
  await outil.importer(archive, phrase, plan.empreinte);
  assert.deepEqual(lireEtatCatalogue(destination, () => {}, options), ancien);

  const dossierAncien = join(dossier, 'cible-ancienne');
  const coffreAncien = creerCoffre({ dossier: dossierAncien, env: {} });
  ecrireCatalogueCoffre(coffreAncien, dossierAncien, ancien);
  ecrireCatalogueCoffre(coffreSource, source, { ...ancien, rev: 2, desactives: ['maison'] });
  const aRestaurer = await creerPortabiliteCoffre(coffreSource, {}).exporter(phrase);
  const outilAncien = creerPortabiliteCoffre(coffreAncien, {});
  const planAncien = await outilAncien.apercu(aRestaurer.archive, phrase);
  assert.deepEqual(planAncien.conflits, []);
  await outilAncien.importer(aRestaurer.archive, phrase, planAncien.empreinte);
  assert.deepEqual(lireEtatCatalogue(dossierAncien, () => {}, { coffre: coffreAncien }).desactives, ['maison']);
});
