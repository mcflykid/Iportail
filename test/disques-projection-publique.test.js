// Baies de disques en visiteur : la route publique ne donne que les pastilles d'état (numéro et état).
// Le modèle et la température de chaque disque restent réservés à la route privée, avec une vraie session.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';

const MODELE = 'MODELE-FICTIF-4000';

// Faux /sys : un disque SATA fixe avec son modèle et sa sonde de température.
async function fauxSys(racine) {
  const disque = join(racine, 'block', 'sda');
  await mkdir(join(disque, 'device', 'hwmon', 'hwmon3'), { recursive: true });
  await mkdir(join(disque, 'queue'), { recursive: true });
  await writeFile(join(disque, 'removable'), '0\n');
  await writeFile(join(disque, 'device', 'model'), MODELE + '\n');
  await writeFile(join(disque, 'device', 'hwmon', 'hwmon3', 'temp1_input'), '41000\n');
}

async function montage(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-disques-public-'));
  const sys = join(dossier, 'sys');
  await fauxSys(sys);
  const app = creerApplication({ role: 'tout', dossierDonnees: join(dossier, 'donnees'), journal() {}, env: { DISQUES_SYS: sys } });
  const origine = await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', () =>
    resolve('http://127.0.0.1:' + app.admin.address().port)));
  t.after(async () => {
    await new Promise((resolve) => { app.admin.close(resolve); app.admin.closeAllConnections(); });
    await app.supervision?.arreter();
    await app.arreterModules?.();
    await rm(dossier, { recursive: true, force: true });
  });
  const { jeton } = app.auth.creerSession();
  return { origine, cookie: app.auth.nomCookie + '=' + jeton };
}

test('route publique des disques : pastilles d’état seulement, avec ou sans session', async (t) => {
  const { origine, cookie } = await montage(t);
  for (const entetes of [{}, { cookie }]) {
    const reponse = await fetch(origine + '/api/widget/disques/nexus', { headers: entetes });
    assert.equal(reponse.status, 200);
    const texte = await reponse.text();
    assert.ok(!texte.includes(MODELE), 'le modèle du disque ne sort pas en public');
    const json = JSON.parse(texte);
    assert.deepEqual(json, { demo: false, nom: 'Serveur', baies: [{ numero: 1, etat: 'ok' }] });
  }
});

test('route privée des disques : le modèle et la température exigent une vraie session', async (t) => {
  const { origine, cookie } = await montage(t);
  assert.equal((await fetch(origine + '/admin/api/prive/widget/disques/nexus')).status, 401);
  const reponse = await fetch(origine + '/admin/api/prive/widget/disques/nexus', { headers: { cookie } });
  assert.equal(reponse.status, 200);
  const [baie] = (await reponse.json()).baies;
  assert.equal(baie.nom, MODELE);
  assert.equal(baie.temperature, 41);
});
