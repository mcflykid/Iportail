import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { creerStockage, projectionPublique } from '../server/disposition.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';

const defaut = new URL('../data/disposition.defaut.json', import.meta.url);
const alias = 'serveur-factice-disposition';
const phrase = 'Phrase fictive du test de disposition';
const nom = 'PORTAIL_DISPOSITION';

function volume(t) {
  const dossier = mkdtempSync(join(tmpdir(), 'iportail-disposition-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  return { dossier, chemins: cheminsDonnees(dossier), ouvrir: () => creerCoffre({ dossier, env: {}, lectureStricte: true }) };
}

test('la reprise retire le nom privé du disque partagé et de ses copies, sans changer le rendu public ni la restauration', async t => {
  const source = volume(t);
  mkdirSync(source.chemins.sauvegardes, { mode: 0o700 });
  const document = JSON.parse(readFileSync(defaut));
  document.rev = 2;
  document.reglages.equipements = { synology: alias };
  document.reglages.maison = { tarifKwh: 0.21 };
  const ancienne = JSON.stringify(document);
  writeFileSync(source.chemins.disposition, ancienne, { mode: 0o600 });
  writeFileSync(join(source.chemins.sauvegardes, 'disposition-000001.json'), ancienne, { mode: 0o600 });
  const options = { dossierDonnees: source.dossier, fichierDefaut: defaut };
  const publiqueAvant = projectionPublique(creerStockage({ ...options, lectureSeule: true }).lire());
  const coffre = source.ouvrir();
  let stockage = creerStockage({ ...options, coffre });
  assert.equal(stockage.lire().reglages.equipements.synology, alias);
  assert.ok(source.ouvrir().lire(nom));
  assert.doesNotMatch(readFileSync(source.chemins.disposition, 'utf8'), new RegExp(alias));
  assert.equal(statSync(source.chemins.disposition).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(source.chemins.sauvegardes), ['disposition-000001.json.enc']);
  const historique = join(source.chemins.sauvegardes, 'disposition-000001.json.enc');
  assert.equal(statSync(historique).mode & 0o777, 0o600);
  const chiffre = readFileSync(historique);
  assert.doesNotMatch(chiffre.toString(), new RegExp(alias));
  assert.equal(source.ouvrir().historiqueDisposition.dechiffrer('disposition-000001.json', chiffre).toString(), ancienne);
  assert.throws(() => source.ouvrir().historiqueDisposition.dechiffrer('disposition-000002.json', chiffre), /illisible/);
  assert.deepEqual(projectionPublique(creerStockage({ ...options, lectureSeule: true }).lire()), publiqueAvant);
  stockage = creerStockage({ ...options, coffre: source.ouvrir() });
  const modifiee = structuredClone(stockage.lire());
  modifiee.reglages.maison.tarifKwh = 0.18;
  assert.equal(stockage.ecrire(modifiee).ok, true);

  const cible = volume(t);
  const coffreCible = cible.ouvrir();
  const destination = creerStockage({ dossierDonnees: cible.dossier, fichierDefaut: defaut, coffre: coffreCible });
  const { archive } = await creerPortabiliteCoffre(source.ouvrir(), {}).exporter(phrase);
  const portable = creerPortabiliteCoffre(coffreCible, {});
  const plan = await portable.apercu(archive, phrase);
  assert.deepEqual(plan.ajouts, [nom]);
  await portable.importer(archive, phrase, plan.empreinte);
  assert.equal(destination.lire().reglages.equipements.synology, alias);
  assert.equal(destination.lire().reglages.maison.tarifKwh, 0.18);
  assert.doesNotMatch(readFileSync(cible.chemins.disposition, 'utf8'), new RegExp(alias));
  assert.deepEqual((await portable.apercu(archive, phrase)).identiques, [nom]);
});

test('la source reste intacte si la relecture du coffre échoue, puis la reprise aboutit au redémarrage', t => {
  const source = volume(t);
  const document = JSON.parse(readFileSync(defaut));
  document.reglages.equipements = { synology: alias };
  const ancienne = JSON.stringify(document);
  writeFileSync(source.chemins.disposition, ancienne, { mode: 0o600 });
  const coffre = source.ouvrir();
  const options = { dossierDonnees: source.dossier, fichierDefaut: defaut };
  const journaux = [];
  assert.throws(() => creerStockage({ ...options, journal: message => journaux.push(message),
    coffre: { ...coffre, historiqueDisposition: { ...coffre.historiqueDisposition, relire: () => undefined } },
  }), erreur => /Reprise de la disposition/.test(erreur.message) && !erreur.message.includes(alias));
  assert.equal(readFileSync(source.chemins.disposition, 'utf8'), ancienne);
  assert.doesNotMatch(journaux.join('\n'), new RegExp(alias));
  assert.equal(creerStockage({ ...options, coffre: source.ouvrir() }).lire().reglages.equipements.synology, alias);
  const partagee = readFileSync(source.chemins.disposition, 'utf8');
  assert.doesNotMatch(partagee, new RegExp(alias));
  assert.throws(() => creerStockage({ ...options, coffre: { ...coffre, lire: () => undefined } }), /Reprise de la disposition/);
  assert.equal(readFileSync(source.chemins.disposition, 'utf8'), partagee);
});
