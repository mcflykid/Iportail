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
  assert.throws(() => creerMentions(source.dossier, { coffre: { ...source.coffre, relireReglage: () => undefined } }),
    /Reprise des mentions légales indisponible/);
  assert.deepEqual(readFileSync(source.fichier), brut);
  assert.equal(creerMentions(source.dossier, { coffre: source.coffre })().conditions.title, 'Conditions du portail fictif');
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
