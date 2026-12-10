import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { creerMentions } from '../server/mentions.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';

const exemple = new URL('./exemples/volume-historique/mentions-legales.json', import.meta.url);
const phrase = 'Phrase fictive du transfert des mentions';
const nom = 'PORTAIL_MENTIONS_LEGALES';

function volume(t) {
  const dossier = mkdtempSync(join(tmpdir(), 'iportail-mentions-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  return { dossier, fichier: cheminsDonnees(dossier).mentions, coffre: creerCoffre({ dossier, env: {} }) };
}

test('#928 : une rubrique Cookies vide conserve son titre et affiche la notice par défaut', t => {
  const { dossier, fichier } = volume(t);
  const { cookies: defaut } = creerMentions(dossier)();
  const title = 'Cookies du portail fictif';
  writeFileSync(fichier, JSON.stringify({ cookies: { title, blocks: [] } }), { mode: 0o600 });
  const { cookies } = creerMentions(dossier)();
  assert.equal(cookies.title, title);
  assert.deepEqual(cookies.blocks, defaut.blocks);
});

test('la reprise et le transfert conservent le texte que le portail public publie', async t => {
  const source = volume(t);
  const brut = { ...JSON.parse(readFileSync(exemple, 'utf8')), horsFormat: 'note-fictive-non-publiee' };
  writeFileSync(source.fichier, JSON.stringify(brut), { mode: 0o600 });
  const textePublic = creerMentions(source.dossier)();
  assert.equal(textePublic.conditions.title, 'Conditions du portail fictif');
  const lire = creerMentions(source.dossier, { coffre: source.coffre, journalActif: true });
  assert.deepEqual(creerMentions(source.dossier)(), textePublic);
  assert.ok(lire().confidentialite.blocks.length > textePublic.confidentialite.blocks.length);
  assert.ok(source.coffre.lire(nom));
  assert.doesNotMatch(readFileSync(source.fichier, 'utf8'), /note-fictive-non-publiee/);
  assert.equal(statSync(source.fichier).mode & 0o777, 0o600);

  const cible = volume(t);
  const { archive } = await creerPortabiliteCoffre(source.coffre, {}).exporter(phrase);
  const portable = creerPortabiliteCoffre(cible.coffre, {});
  const plan = await portable.apercu(archive, phrase);
  assert.deepEqual(plan.ajouts, [nom]);
  await portable.importer(archive, phrase, plan.empreinte);
  creerMentions(cible.dossier, { coffre: cible.coffre });
  assert.deepEqual(creerMentions(cible.dossier)(), textePublic);
  assert.deepEqual((await portable.apercu(archive, phrase)).identiques, [nom]);
});

test('la relecture du coffre précède le remplacement du fichier hérité', t => {
  const source = volume(t);
  const brut = readFileSync(exemple);
  writeFileSync(source.fichier, brut, { mode: 0o600 });
  const journaux = [];
  const lire = creerMentions(source.dossier, { coffre: { ...source.coffre, relireReglage: () => undefined },
    journal: message => journaux.push(message),
  });
  assert.equal(lire().conditions.title, 'Conditions du portail fictif');
  assert.ok(journaux.some(m => m.includes('Reprise des mentions légales')));
  assert.deepEqual(readFileSync(source.fichier), brut);
  assert.equal(creerMentions(source.dossier, { coffre: source.coffre })().conditions.title, 'Conditions du portail fictif');
});

test('un import hors ligne refuse un texte local différent avant toute écriture', async t => {
  const source = volume(t);
  writeFileSync(source.fichier, readFileSync(exemple), { mode: 0o600 });
  creerMentions(source.dossier, { coffre: source.coffre });
  const { archive } = await creerPortabiliteCoffre(source.coffre, {}).exporter(phrase);
  const cible = volume(t);
  const autre = { ...JSON.parse(readFileSync(exemple)), conditions: { title: 'Conditions locales fictives', blocks: [['p', ['Autre texte']]] } };
  writeFileSync(cible.fichier, JSON.stringify(autre), { mode: 0o600 });
  const portable = creerPortabiliteCoffre(cible.coffre, {});
  const plan = await portable.apercu(archive, phrase);
  assert.deepEqual(plan.conflits, [nom]);
  await assert.rejects(portable.importer(archive, phrase, plan.empreinte), /conflit/);
  assert.equal(cible.coffre.lire(nom), undefined);
  assert.equal(creerMentions(cible.dossier)().conditions.title, 'Conditions locales fictives');
  const tronque = '{"conditions":';
  writeFileSync(cible.fichier, tronque, { mode: 0o600 });
  const planTronque = await portable.apercu(archive, phrase);
  assert.deepEqual(planTronque.conflits, [nom]);
  await assert.rejects(portable.importer(archive, phrase, planTronque.empreinte), /conflit/);
  assert.equal(cible.coffre.lire(nom), undefined);
  assert.equal(readFileSync(cible.fichier, 'utf8'), tronque);
});

test('une source valide proche de 200 Kio conserve sa taille et le journal remplace la confidentialité vide', t => {
  const source = volume(t);
  const fragments = ['p', Array(40).fill('a'.repeat(4000))];
  const reste = ['p', [...Array(11).fill('b'.repeat(4000)), '']];
  const brut = { conditions: { title: 'Conditions longues fictives', blocks: [fragments, reste] } };
  reste[1][11] = 'c'.repeat(200 * 1024 - Buffer.byteLength(JSON.stringify(brut)) - 10);
  const texte = JSON.stringify(brut);
  assert.equal(Buffer.byteLength(texte), 200 * 1024 - 10);
  writeFileSync(source.fichier, texte, { mode: 0o600 });
  const publique = creerMentions(source.dossier)();
  const relue = creerMentions(source.dossier, { coffre: source.coffre, journalActif: true })();
  assert.deepEqual(creerMentions(source.dossier)(), publique);
  assert.ok(source.coffre.lire(nom));
  assert.ok(Buffer.byteLength(readFileSync(source.fichier)) > 200 * 1024);
  assert.equal(relue.confidentialite.blocks[0][0], 'h2');
  assert.equal(relue.confidentialite.blocks[0][1][0], 'Journal des accès');
});

test('un lien de mentions est ignoré dans les deux rôles et reste en place', t => {
  const source = volume(t);
  const ailleurs = volume(t);
  writeFileSync(ailleurs.fichier, readFileSync(exemple), { mode: 0o600 });
  symlinkSync(ailleurs.fichier, source.fichier);
  assert.equal(creerMentions(source.dossier, { coffre: source.coffre })().conditions.title, 'Conditions d’utilisation');
  assert.equal(creerMentions(source.dossier)().conditions.title, 'Conditions d’utilisation');
  assert.equal(source.coffre.lire(nom), undefined);
  assert.equal(statSync(ailleurs.fichier).mode & 0o777, 0o600);
});
