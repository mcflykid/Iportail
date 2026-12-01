import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre, VARIABLES_COFFRE } from '../server/prive/coffre-portable.js';

test('le démarrage reprend les accès privés montés ou fournis par l’environnement', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'iportail-acces-configures-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const dossier = join(parent, 'donnees');
  const fournisseur = join(parent, 'entree-protegee');
  await mkdir(dossier, { mode: 0o700 });
  const xbox = 'jeton-xbox-fictif-'.repeat(160);
  const psn = 'jeton-psn-fictif-'.repeat(160);
  const freebox = 'jeton-freebox-fictif-1';
  const hue = 'cle-hue-fictive-abcdef0123';
  const enedis = 'jeton-enedis-fictif-abc';
  const flux = 'rtsp://essai:exemple-fictif@camera.invalid:554/aperçu';
  await writeFile(fournisseur, psn + '\n', { mode: 0o600 });
  const env = {
    XBOX_CLIENT_ID: 'client-xbox-fictif', XBOX_REFRESH_TOKEN: xbox,
    PSN_CLIENT_ID: 'client-psn-fictif', PSN_CLIENT_SECRET_FILE: fournisseur, PSN_REFRESH_TOKEN: 'jeton-psn-de-renouvellement-fictif',
    FREEBOX_URL: 'https://freebox.invalid', FREEBOX_APP_TOKEN: freebox,
    HUE_URL: 'https://hue.invalid', HUE_APP_KEY: hue,
    AIDOT_COUNTRY: 'France', AIDOT_REGION: 'eu',
    MYELECTRICALDATA_TOKEN: enedis, CAMERA_ENTREE_RTSP: flux,
  };
  const journaux = [];
  const app = creerApplication({ dossierDonnees: dossier, env, role: 'prive',
    journal: m => journaux.push(m), appelerHttp: async () => { throw new Error('appel simulé'); } });
  t.after(() => app.arreterModules());
  const ouvrir = chemin => creerCoffre({ dossier: chemin, env: {}, variablesAutorisees: VARIABLES_COFFRE, lectureStricte: true });
  const coffre = ouvrir(dossier);
  const attendues = { XBOX_REFRESH_TOKEN: xbox, PSN_CLIENT_SECRET: psn, FREEBOX_APP_TOKEN: freebox, HUE_APP_KEY: hue,
    AIDOT_COUNTRY: 'France', AIDOT_REGION: 'eu', MYELECTRICALDATA_TOKEN: enedis, CAMERA_ENTREE_RTSP: flux };
  for (const [nom, valeur] of Object.entries(attendues)) assert.ok(coffre.lire(nom) === valeur, nom);
  const donnees = await readFile(join(dossier, 'coffre.json'), 'utf8');
  assert.ok([xbox, psn, freebox, hue, enedis, flux].every(valeur => !donnees.includes(valeur) && !journaux.join('\n').includes(valeur)));
  const redemarre = creerApplication({ dossierDonnees: dossier, env: { ...env, XBOX_REFRESH_TOKEN: 'autre-jeton-fictif' },
    role: 'prive', journal() {}, appelerHttp: async () => { throw new Error('appel simulé'); } });
  t.after(() => redemarre.arreterModules());
  assert.equal(await readFile(join(dossier, 'coffre.json'), 'utf8'), donnees);
  const phrase = 'Phrase fictive pour les accès';
  const { archive } = await creerPortabiliteCoffre(coffre, env).exporter(phrase);
  const cible = ouvrir(join(parent, 'cible'));
  const origines = { FREEBOX_URL_ORIGINES: env.FREEBOX_URL, HUE_URL_ORIGINES: env.HUE_URL };
  const sansOrigineCamera = await creerPortabiliteCoffre(cible, origines).apercu(archive, phrase);
  assert.deepEqual(sansOrigineCamera.conflits, ['CAMERA_ENTREE_RTSP']);
  const outil = creerPortabiliteCoffre(cible, { ...origines, CAMERA_ENTREE_RTSP_ORIGINES: 'rtsp://camera.invalid:554' });
  const plan = await outil.apercu(archive, phrase);
  assert.deepEqual(plan.conflits, []);
  await outil.importer(archive, phrase, plan.empreinte);
  for (const [nom, valeur] of Object.entries(attendues)) assert.ok(cible.lire(nom) === valeur, nom);
  assert.equal(await readFile(fournisseur, 'utf8'), psn + '\n');
});
