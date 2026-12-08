import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerCoffre, REGLAGES_PRIVES_COFFRE } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';
import { CLE_DECOUVERTE, creerDecouverteConteneurs, refusEncodesValides } from '../server/prive/decouverte-conteneurs.js';

const phrase = 'Phrase fictive du transfert des refus';
const encoder = (objet) => Buffer.from(JSON.stringify(objet)).toString('base64');

function volume(t) {
  const dossier = mkdtempSync(join(tmpdir(), 'iportail-decouverte-coffre-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const coffre = creerCoffre({ dossier, env: {} });
  const decouverte = creerDecouverteConteneurs({ coffre, dossier, lireSuivis: () => [],
    lireNoms: async () => ['exemple-web', 'exemple-media'].map((nom) => ({ nom, etat: 'running' })) });
  return { dossier, coffre, decouverte };
}

test('les refus de découverte passent par l’export et l’import du coffre', async (t) => {
  const source = volume(t);
  assert.ok(source.decouverte.refuser('exemple-web'));
  const { archive } = await creerPortabiliteCoffre(source.coffre, {}).exporter(phrase);
  const cible = volume(t);
  const portable = creerPortabiliteCoffre(cible.coffre, {});
  const plan = await portable.apercu(archive, phrase);
  assert.deepEqual(plan.ajouts, [CLE_DECOUVERTE]);
  await portable.importer(archive, phrase, plan.empreinte);
  assert.deepEqual((await cible.decouverte.proposer()).propositions.map((p) => p.nom), ['exemple-media']);
  assert.deepEqual((await portable.apercu(archive, phrase)).identiques, [CLE_DECOUVERTE]);
});

test('un contenu invalide ou trop gros est refusé, à l’écriture comme à l’import', (t) => {
  const { coffre } = volume(t);
  const reglage = REGLAGES_PRIVES_COFFRE[CLE_DECOUVERTE];
  const refuses = [
    encoder({ version: 2, refuses: [] }), encoder({ version: 1, refuses: ['<img src=x onerror=alert(1)>'] }),
    encoder({ version: 1, refuses: ['exemple-web', 'exemple-web'] }), encoder({ version: 1, refuses: [], autre: 1 }),
    encoder({ version: 1, refuses: ['a'.repeat(64)] }),
    encoder({ version: 1, refuses: Array.from({ length: 201 }, (_, i) => 'exemple-' + i) }),
    'x'.repeat(reglage.limite + 1), 'pas-du-base64!',
  ];
  assert.equal(refusEncodesValides(encoder({ version: 1, refuses: ['exemple-web'] })), true);
  for (const valeur of refuses) {
    assert.equal(refusEncodesValides(valeur), false);
    assert.equal(reglage.valider(valeur), false, 'le même contrôle sert à l’import');
    assert.throws(() => coffre.ecrire(CLE_DECOUVERTE, valeur));
  }
});
