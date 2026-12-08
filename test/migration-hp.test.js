import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { creerCoffre } from '../server/prive/coffre.js';
import { CLE_DISPOSITION } from '../server/prive/disposition-coffre.js';
import { CLE_CATALOGUE, lireCatalogueEncode, migrerCatalogueApps } from '../server/prive/catalogue-coffre.js';

const disposition = new URL('./exemples/catalogue.json', import.meta.url);
const ancienEtat = new URL('./exemples/migration-hp/ancien-catalogue.json', import.meta.url);

async function demarrer(t, dossier, env = {}) {
  const app = creerApplication({ role: 'prive', dossierDonnees: dossier, env, journal() {} });
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const session = app.auth.creerSession();
  const base = 'http://127.0.0.1:' + app.admin.address().port;
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const lire = (chemin) => fetch(base + chemin, { headers: { cookie } });
  const { csrf } = await (await lire('/admin/api/etat')).json();
  const desinstaller = () => fetch(base + '/admin/api/prive/catalogue-apps/hp/desinstaller', {
    method: 'POST', headers: { cookie, origin: base, 'x-csrf': csrf },
  });
  let ferme = false;
  const fermer = async () => {
    if (ferme) return;
    ferme = true;
    app.admin.close();
    app.admin.closeAllConnections();
    await app.fermer();
  };
  t.after(fermer);
  const { apps } = await (await lire('/admin/api/prive/catalogue-apps')).json();
  return { hp: apps.find((a) => a.id === 'hp'), lire, desinstaller, fermer };
}

async function dossierTemporaire(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-migration-hp-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  return dossier;
}

test('la migration conserve HP, le raccourci et le cache d’encre dans une installation existante', async (t) => {
  const dossier = await dossierTemporaire(t);
  const etat = join(dossier, 'modules-catalogue.json');
  const fichierDisposition = join(dossier, 'disposition.json');
  const cache = join(dossier, 'imprimante-encre.json');
  await cp(disposition, fichierDisposition);
  await cp(ancienEtat, etat);
  const encreFictive = '{"noir":72}';
  await writeFile(cache, encreFictive);

  const premiere = await demarrer(t, dossier);
  assert.equal(premiere.hp.origine, 'distribution');
  assert.equal(premiere.hp.statut, 'active');
  assert.equal((await premiere.lire('/app/modules/hp/hp.js')).status, 200);
  const stocke = JSON.parse(await readFile(etat, 'utf8'));
  assert.deepEqual(stocke.installes, ['guide', 'hp']);
  assert.ok(stocke.rev > 7);
  assert.equal(await readFile(cache, 'utf8'), encreFictive);
  const coffre = creerCoffre({ dossier, env: {}, lectureStricte: true });
  assert.deepEqual(Buffer.from(coffre.lire(CLE_DISPOSITION), 'base64'), await readFile(disposition));
  const retrait = await premiere.desinstaller();
  assert.equal(retrait.status, 200);
  assert.equal((await retrait.json()).app.statut, 'disponible');
  assert.equal(await readFile(cache, 'utf8'), encreFictive);
  assert.equal((await premiere.lire('/admin/api/prive/appareil/hp')).status, 200);
  const apresRetrait = JSON.parse(await readFile(etat, 'utf8'));
  assert.deepEqual(apresRetrait.installes, ['guide']);
  await premiere.fermer();

  const seconde = await demarrer(t, dossier);
  assert.equal(seconde.hp.statut, 'disponible');
  assert.equal((await seconde.lire('/app/modules/hp/hp.js')).status, 404);
  assert.equal((await seconde.lire('/admin/api/prive/hp/historique')).status, 404);
  assert.equal((await seconde.lire('/admin/api/etat')).status, 200, 'le portail répond sans l’app');
  assert.equal(JSON.parse(await readFile(etat, 'utf8')).rev, apresRetrait.rev);
});

test('HP reste disponible sur un portail neuf après ses premiers réglages', async (t) => {
  const dossier = await dossierTemporaire(t);
  const premiere = await demarrer(t, dossier);
  assert.equal(premiere.hp.statut, 'disponible');
  await premiere.fermer();
  await cp(disposition, join(dossier, 'disposition.json'));
  assert.equal((await demarrer(t, dossier)).hp.statut, 'disponible');
});

test('le transfert du catalogue historique dans le coffre conserve HP et sa désactivation', async (t) => {
  const dossier = await dossierTemporaire(t);
  const fichier = join(dossier, 'modules-catalogue.json');
  const ancien = JSON.parse(await readFile(ancienEtat, 'utf8'));
  await writeFile(fichier, JSON.stringify({ ...ancien, desactives: ['hp'] }));
  const ouvrir = () => creerCoffre({ dossier, env: {}, lectureStricte: true });

  assert.equal(migrerCatalogueApps(dossier, ouvrir, { hpDeplace: true }), true);
  assert.equal(migrerCatalogueApps(dossier, ouvrir, { hpDeplace: true }), false);
  const choix = lireCatalogueEncode(ouvrir().lire(CLE_CATALOGUE));
  assert.deepEqual(choix.installes, ['guide', 'hp']);
  assert.deepEqual(choix.desactives, ['hp']);
  assert.ok(choix.migrations.includes('hp-optionnel'));
  assert.equal((await demarrer(t, dossier)).hp.statut, 'desactivee');
});

test('la migration conserve une désactivation enregistrée et respecte le réglage serveur', async (t) => {
  const dossier = await dossierTemporaire(t);
  const etat = join(dossier, 'modules-catalogue.json');
  const ancien = JSON.parse(await readFile(ancienEtat, 'utf8'));
  await writeFile(etat, JSON.stringify({ ...ancien, desactives: ['hp'] }));
  const premiere = await demarrer(t, dossier, { MODULES_DESACTIVES: 'hp' });
  assert.equal(premiere.hp.motif.code, 'serveur');
  assert.equal((await premiere.lire('/app/modules/hp/hp.js')).status, 404);
  await premiere.fermer();
  const seconde = await demarrer(t, dossier);
  assert.equal(seconde.hp.statut, 'desactivee');
  assert.deepEqual(JSON.parse(await readFile(etat, 'utf8')).desactives, ['hp']);
});
