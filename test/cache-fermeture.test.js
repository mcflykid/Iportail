import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cacheSource, signalCollecte } from '../server/sources/commun.js';
import { attendreAvant } from './fixtures/attente-bornee.mjs';
import { creerApplication } from './serveur-fixture.mjs';

test('fermer() attend la collecte en vol et ne laisse aucune écriture après son retour', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-fermeture-'));
  const marqueur = join(dossier, 'ecriture.txt');
  t.after(() => rm(dossier, { recursive: true, force: true }));

  let liberer, ecritures = 0;
  const lire = cacheSource(async () => {
    await new Promise((resoudre) => { liberer = resoudre; });
    await writeFile(marqueur, 'relevé');
    ecritures++;
    return { etat: 'ok' };
  }, null, { duree: 0 });

  const application = creerApplication({ dossierDonnees: dossier, env: { ROLE: 'tout' }, journal() {} });
  const lecture = lire();
  await new Promise((resoudre) => setImmediate(resoudre));
  const fermeture = application.fermer();
  liberer();
  await attendreAvant(fermeture, 2_000, 'la fermeture attend la fin de la collecte');
  assert.equal(ecritures, 1);
  await lecture;

  assert.equal(await readFile(marqueur, 'utf8'), 'relevé');
  // Aucune nouvelle collecte n'est lancée après la fermeture : le dernier relevé reste servi (pas de faux échec
  // pour un lecteur tardif), et aucune écriture ne survient plus tard.
  assert.deepEqual(await lire(), { etat: 'ok' });
  await lire.attendre();
  assert.equal(ecritures, 1);
  assert.equal(await readFile(marqueur, 'utf8'), 'relevé');
});

test('une collecte qui ne se libère jamais est annulée : fermer() rend la main, sans écriture ensuite', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-annulation-'));
  const marqueur = join(dossier, 'ecriture.txt');
  t.after(() => rm(dossier, { recursive: true, force: true }));
  let signalVu, liberer;
  const finPolie = Promise.withResolvers();
  // Source qui respecte le signal : elle n'écrit que si la collecte n'a pas été annulée.
  const polie = cacheSource(async () => {
    signalVu = signalCollecte();
    await new Promise((resoudre) => signalVu.addEventListener('abort', resoudre, { once: true }));
    try {
      if (!signalCollecte().aborted) await writeFile(marqueur, 'relevé');
      return { etat: 'ok' };
    } finally {
      finPolie.resolve();
    }
  }, null, { duree: 0 });
  // Source qui ignore le signal : elle ne rend la main que bien plus tard.
  const sourde = cacheSource(() => new Promise((resoudre) => { liberer = () => resoudre({ etat: 'ok' }); }), null, { duree: 0 });

  const application = creerApplication({ dossierDonnees: dossier, env: { ROLE: 'tout' }, journal() {} });
  const lectures = [polie().catch((e) => e), sourde().catch((e) => e)];
  await new Promise((resoudre) => setImmediate(resoudre));
  await attendreAvant(application.fermer({ attente: 50 }), 2_000, 'l’arrêt reste borné malgré une collecte bloquée');
  assert.equal(signalVu.aborted, true, 'la source a reçu l’annulation');
  liberer();
  await Promise.all(lectures);
  await attendreAvant(finPolie.promise, 2_000, 'la source coopérative termine après l’annulation');
  await new Promise(setImmediate);
  await assert.rejects(readFile(marqueur, 'utf8'), { code: 'ENOENT' });
  // La collecte tardive de la source sourde ne remplit pas le cache après la fermeture.
  await assert.rejects(sourde(), { statut: 503 });
});

test('l’arrêt n’attend pas les collectes pour couper la supervision, et ferme les écoutes en dernier', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-ordre-arret-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const ordre = [];
  const bloquee = cacheSource(() => new Promise(() => {}), null, { duree: 0 });
  const application = creerApplication({ dossierDonnees: dossier, env: { ROLE: 'tout' }, journal() {} });
  assert.ok(application.supervision, 'la supervision existe en rôle complet');
  const arreterOrigine = application.supervision.arreter.bind(application.supervision);
  application.supervision.arreter = () => { ordre.push('supervision'); return arreterOrigine(); };
  void bloquee().catch(() => {});
  await new Promise((resoudre) => setImmediate(resoudre));
  const ecoute = { close(rappel) { ordre.push('écoute'); rappel(); } };
  const fermeture = application.fermer({ ecoutes: [ecoute], attente: 200 });
  await new Promise((resoudre) => setImmediate(resoudre));
  assert.deepEqual(ordre, ['supervision'], 'supervision coupée tout de suite, collecte encore en vol');
  await attendreAvant(fermeture, 2_000, 'la fermeture termine malgré une collecte bloquée');
  assert.deepEqual(ordre, ['supervision', 'écoute']);
});
