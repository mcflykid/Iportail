import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Duplex } from 'node:stream';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';

const identifiants = { email: 'compte-fictif@example.invalid', password: 'mot-de-passe-de-test' };
const encoder = compte => Buffer.from(JSON.stringify(compte) + '\n').toString('base64');

test('reprend le compte Anycubic sans recréer son fichier et le restaure sur un volume neuf', async (t) => {
  const { migrerCompteAtelier3d } = await import('../server/prive/coffre-compte-atelier3d.js');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-atelier-compte-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const chemins = cheminsDonnees(dossier);
  await mkdir(join(chemins.atelier, 'private'), { recursive: true, mode: 0o700 });
  const ancien = join(chemins.atelier, 'private', 'anycubic-account');
  await writeFile(ancien, Buffer.from(encoder(identifiants), 'base64'), { mode: 0o600 });
  const ouvrir = () => creerCoffre({ dossier, env: {}, lectureStricte: true });
  assert.equal(migrerCompteAtelier3d(dossier, ouvrir), true);
  assert.equal(migrerCompteAtelier3d(dossier, ouvrir), false);
  await assert.rejects(readFile(ancien), { code: 'ENOENT' });
  assert.ok(!(await readFile(chemins.coffre)).includes(identifiants.password));
  const coffre = ouvrir();
  assert.ok(coffre.compteAtelier3d.lire() === encoder(identifiants));
  const phrase = 'Phrase fictive pour Atelier 3D';
  const { archive } = await creerPortabiliteCoffre(coffre, {}).exporter(phrase);
  const cible = creerCoffre({ dossier: join(dossier, 'cible'), env: {} });
  const outil = creerPortabiliteCoffre(cible, { MODULES_DESACTIVES: 'atelier3d' });
  const plan = await outil.apercu(archive, phrase);
  assert.deepEqual(plan.ajouts, ['ATELIER3D_COMPTE_ANYCUBIC']);
  await outil.importer(archive, phrase, plan.empreinte);
  assert.ok(cible.compteAtelier3d.lire() === encoder(identifiants));

  const dossierHistorique = join(dossier, 'cible-historique');
  const compteHistorique = cheminsDonnees(dossierHistorique).atelierCompte;
  const contenuHistorique = Buffer.from(encoder({ ...identifiants, email: 'autre-compte-fictif@example.invalid' }), 'base64');
  await mkdir(join(cheminsDonnees(dossierHistorique).atelier, 'private'), { recursive: true, mode: 0o700 });
  await writeFile(compteHistorique, contenuHistorique, { mode: 0o600 });
  const historique = creerCoffre({ dossier: dossierHistorique, env: {} });
  const importer = creerPortabiliteCoffre(historique, { MODULES_DESACTIVES: 'atelier3d' });
  const conflit = await importer.apercu(archive, phrase);
  assert.deepEqual(conflit.conflits, ['ATELIER3D_COMPTE_ANYCUBIC']);
  await assert.rejects(importer.importer(archive, phrase, conflit.empreinte), /conflit/);
  assert.equal(historique.compteAtelier3d.lire(), undefined);
  assert.deepEqual(await readFile(compteHistorique), contenuHistorique);
});

test('le canal confirme une écriture du lecteur et refuse un coffre modifié entre-temps', async () => {
  const { connecterCompteLecteur } = await import('../modules/atelier3d/serveur/canal-compte.mjs');
  let courant = encoder(identifiants);
  const envoyes = [];
  const canal = new Duplex({ read() {}, write(bloc, _, finir) { envoyes.push(JSON.parse(bloc)); finir(); } });
  connecterCompteLecteur(canal, { lire: () => courant, ecrire: valeur => { courant = valeur; } });
  assert.ok(envoyes[0].compte === courant);
  const nouveau = encoder({ ...identifiants, password: 'nouveau-fictif' });
  canal.emit('data', Buffer.from(JSON.stringify({ compte: nouveau }) + '\n'));
  assert.ok(courant === nouveau);
  assert.deepEqual(envoyes[1], { ok: true });
  courant = encoder({ ...identifiants, password: 'restaure-fictif' });
  canal.emit('data', Buffer.from(JSON.stringify({ compte: nouveau }) + '\n'));
  assert.equal(envoyes[2], undefined);
  assert.equal(canal.destroyed, true);
  assert.ok(courant !== nouveau);
  canal.destroy();
});

test('une écriture suivie d’une erreur de synchronisation ferme le canal sans annoncer un refus', async () => {
  const { connecterCompteLecteur } = await import('../modules/atelier3d/serveur/canal-compte.mjs');
  let courant = encoder(identifiants);
  const envoyes = [];
  const canal = new Duplex({ read() {}, write(bloc, _, finir) { envoyes.push(JSON.parse(bloc)); finir(); } });
  connecterCompteLecteur(canal, { lire: () => courant, ecrire(valeur) {
    courant = valeur;
    throw new Error('Synchronisation fictive impossible');
  } });
  const nouveau = encoder({ ...identifiants, password: 'autre-fictif' });
  canal.emit('data', Buffer.from(JSON.stringify({ compte: nouveau }) + '\n'));
  assert.equal(courant, nouveau);
  assert.equal(canal.destroyed, true);
  assert.equal(envoyes.length, 1);
});
