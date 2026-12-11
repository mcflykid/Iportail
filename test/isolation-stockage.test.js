import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerOutils } from '../server/prive/outils-modules.js';

async function preparer(t) {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'quota-module-'));
  t.after(() => rm(dossierDonnees, { recursive: true, force: true }));
  const messages = [];
  const env = { MODULE_ALPHA_PLAFOND_OCTETS: '10' };
  const stockage = (id = 'alpha') => creerOutils(id, { permissions: ['stockage'] },
    { dossierDonnees, env, journal: message => messages.push(message) }).stockage;
  return { dossierDonnees, messages, stockage, env };
}

test('quota par app, remplacement atomique et réarmement de l’alerte', async t => {
  const { stockage, messages } = await preparer(t);
  const a = stockage();
  await a.ecrire('texte', '12345678');
  assert.equal(messages.length, 1);
  assert.match(messages[0], /alpha/);
  await assert.rejects(a.ecrire('texte', 'abc'), { code: 'QUOTA_MODULE' });
  assert.equal(String(await a.lire('texte')), '12345678');
  await a.ecrire('texte', 'ab');
  await a.ecrire('sous/plein', '12345678');
  assert.equal(messages.length, 2);
  assert.deepEqual(await a.mesurer(), { octets: 10, plafond: 10, alerte: true });
  await assert.rejects(a.ecrire('trop', '1'), { code: 'QUOTA_MODULE' });
  await stockage('beta').ecrire('texte', 'indépendant');
  assert.equal(await a.supprimer('texte'), true);
});

test('deux instances réservent dans la même enveloppe et comptent un temporaire retrouvé', async t => {
  const { stockage, dossierDonnees } = await preparer(t);
  const base = join(dossierDonnees, 'modules', 'alpha');
  await mkdir(base, { recursive: true });
  await writeFile(join(base, '.reste.tmp'), '1234');
  await symlink(dossierDonnees, join(base, 'lien'));
  const resultats = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => stockage().ecrire('n' + i, 'é')));
  assert.equal(resultats.filter(r => r.status === 'fulfilled').length, 3);
  assert.ok(resultats.filter(r => r.status === 'rejected').every(r => r.reason.code === 'QUOTA_MODULE'));
  assert.equal((await stockage().mesurer()).octets, 10);
});

test('le relevé HP existant et ses temporaires appartiennent à son quota dans les deux rangements', async t => {
  for (const range of [false, true]) {
    const { dossierDonnees, stockage, env } = await preparer(t);
    env.MODULE_HP_PLAFOND_OCTETS = '10';
    let ancien = dossierDonnees;
    if (range) {
      const generation = '00000000-0000-0000-0000-000000000001';
      await writeFile(join(dossierDonnees, 'stockage.json'), JSON.stringify({ version: 1, generation }));
      ancien = join(dossierDonnees, 'v1', generation, 'modules', 'hp', 'cache');
      await mkdir(ancien, { recursive: true, mode: 0o700 });
    }
    await writeFile(join(ancien, 'imprimante-encre.json'), '1234567');
    await writeFile(join(ancien, 'imprimante-encre.json.tmp'), '12');
    const hp = stockage('hp');
    assert.equal((await hp.mesurer()).octets, 9);
    await assert.rejects(hp.ecrire('texte', '12'), { code: 'QUOTA_MODULE' });
    assert.equal(await hp.lire('imprimante-encre.json'), null);
  }
});

test('deux processus sur le même volume ne réservent pas les mêmes octets', async t => {
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const { dossierDonnees, stockage } = await preparer(t);
  const enfants = ['un', 'deux'].map(nom => {
    const code = `
      import { creerOutils } from ${JSON.stringify(new URL('../server/prive/outils-modules.js', import.meta.url).href)};
      const s = creerOutils('alpha', { permissions: ['stockage'] }, {
        dossierDonnees: process.argv[1], env: { MODULE_ALPHA_PLAFOND_OCTETS: '10' },
      }).stockage;
      process.once('message', async () => {
        try { await s.ecrire(process.argv[2], '1234567890'); process.send('ok'); }
        catch (e) { process.send(e.code); }
        process.disconnect();
      });
      process.send('pret');
    `;
    const enfant = spawn(process.execPath, ['--input-type=module', '-e', code, dossierDonnees, nom], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    t.after(() => enfant.kill());
    return { enfant, pret: once(enfant, 'message'), fin: once(enfant, 'close') };
  });
  await Promise.all(enfants.map(e => e.pret));
  const resultats = enfants.map(({ enfant }) => once(enfant, 'message').then(([resultat]) => resultat));
  for (const { enfant } of enfants) enfant.send('ecrire');
  assert.deepEqual((await Promise.all(resultats)).sort(), ['QUOTA_MODULE', 'ok']);
  await Promise.all(enfants.map(e => e.fin));
  assert.equal((await stockage().mesurer()).octets, 10);
});

test('une nouvelle instance ne répète pas l’alerte tant que le seuil de réarmement n’est pas franchi', async t => {
  const { stockage, messages } = await preparer(t);
  await stockage().ecrire('a', '12345678');
  await stockage().ecrire('b', '1');
  assert.equal(messages.length, 1);
  await stockage().supprimer('a');
  await stockage().ecrire('c', '1234567');
  assert.equal(messages.length, 2);
});

test('la réservation d’une rafale de mille écritures ne dépasse pas le dernier octet', async t => {
  const { stockage } = await preparer(t);
  const a = stockage();
  const resultats = await Promise.allSettled(Array.from({ length: 1000 }, (_, i) => a.ecrire('n' + i, 'x')));
  assert.equal(resultats.filter(r => r.status === 'fulfilled').length, 10);
  assert.equal(resultats.filter(r => r.reason?.code === 'QUOTA_MODULE').length, 990);
  assert.equal((await a.mesurer()).octets, 10);
});

test('les fichiers vides ne permettent pas une croissance illimitée et la suppression reste possible', async t => {
  const { closeSync, openSync } = await import('node:fs');
  const { dossierDonnees, stockage } = await preparer(t);
  const base = join(dossierDonnees, 'modules', 'alpha');
  await mkdir(base, { recursive: true });
  for (let i = 0; i < 10_000; i++) closeSync(openSync(join(base, 'vide' + i), 'wx'));
  await assert.rejects(stockage().ecrire('encore', ''), { code: 'QUOTA_MODULE' });
  assert.equal(await stockage().supprimer('vide0'), true);
});
