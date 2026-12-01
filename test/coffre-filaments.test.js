import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerApplication } from './serveur-fixture.mjs';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';

const nom = 'ATELIER3D_FICHES_FILAMENT';
const phrase = 'Phrase fictive du transfert des filaments';
const etat = { v: 1, fiches: [{ id: 'a'.repeat(32), nom: 'Bobine fictive', matiere: 'PLA', sku: 'FICTIF-1',
  temperature: 42, heures: 3, empreintePhoto: 'c'.repeat(64) }] };
const encoder = valeur => Buffer.from(JSON.stringify(valeur)).toString('base64');

function volume(t) {
  const dossier = mkdtempSync(join(tmpdir(), 'iportail-filaments-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  return dossier;
}

test('les préférences des filaments sont portables avec le module désactivé', async t => {
  const source = creerCoffre({ dossier: volume(t), env: {} });
  assert.throws(() => source.ecrire(nom, encoder({ ...etat, chemin: '../fictif' })), /invalide/);
  source.ecrire(nom, encoder(etat));
  const { archive } = await creerPortabiliteCoffre(source, {}).exporter(phrase);
  const dossier = volume(t);
  const env = { MODULES_DESACTIVES: 'atelier3d' };
  const cible = creerCoffre({ dossier, env });
  const portable = creerPortabiliteCoffre(cible, env);
  const plan = await portable.apercu(archive, phrase);
  assert.deepEqual(plan.ajouts, [nom]);
  await portable.importer(archive, phrase, plan.empreinte);
  const app = creerApplication({ dossierDonnees: dossier, env, journal() {} });
  try { assert.deepEqual(JSON.parse(Buffer.from(cible.lire(nom), 'base64')), etat); }
  finally { await app.arreterModules(); await app.supervision.arreter(); }
  assert.deepEqual((await portable.apercu(archive, phrase)).identiques, [nom]);
});
