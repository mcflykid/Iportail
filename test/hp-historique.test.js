// Historique d'encre : un relevé par jour, 90 au plus, écrit de façon atomique et lu derrière une vraie session.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerImprimanteIPP, lireHistoriqueEncre, lireDernierReleve } from '../server/prive/sources/ipp.js';
import { creerApplication } from './serveur-fixture.mjs';

const JOUR = 86_400_000;
const depart = Date.parse('2026-01-01T12:00:00Z');

function attribut(tag, nom, valeur) {
  const cle = Buffer.from(nom);
  const donnees = typeof valeur === 'number' ? Buffer.alloc(4) : Buffer.from(valeur);
  if (typeof valeur === 'number') donnees.writeInt32BE(valeur);
  return Buffer.concat([Buffer.from([tag, 0, cle.length]), cle, Buffer.from([0, donnees.length]), donnees]);
}
const trame = (noir, couleur) => Buffer.concat([Buffer.from([1, 1, 0, 0, 0, 0, 0, 1, 4]),
  attribut(0x23, 'printer-state', 3), attribut(0x42, 'marker-names', 'Black'), attribut(0x42, '', 'Tri-color'),
  attribut(0x21, 'marker-levels', noir), attribut(0x21, '', couleur), Buffer.from([3])]);

async function dossierTemporaire(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-encre-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  return dossier;
}

test('un seul relevé par jour, 90 au plus, fichier 0600 sans reste temporaire', async (t) => {
  const dossier = await dossierTemporaire(t);
  const fichier = join(dossier, 'cache', 'imprimante-encre.json');
  let maintenant = depart, noir = 100;
  const lire = creerImprimanteIPP({ IMPRIMANTE_URL: 'http://127.0.0.1' },
    async () => new Response(trame(noir, 50), { headers: { 'Content-Type': 'application/ipp' } }),
    () => maintenant, { fichier });
  await lire();
  noir = 99; maintenant += 3_600_000; await lire();
  assert.deepEqual(lireHistoriqueEncre(fichier), [{ jour: '2026-01-01', noir: 99, couleur: 50 }]);
  maintenant = depart + JOUR; await lire();
  assert.equal(lireHistoriqueEncre(fichier).length, 2, 'un nouveau jour ajoute un point même à niveau égal');
  for (let i = 2; i < 120; i++) { maintenant = depart + i * JOUR; await lire(); }
  const historique = lireHistoriqueEncre(fichier);
  assert.equal(historique.length, 90);
  assert.equal(historique.at(-1).jour, '2026-04-30');
  assert.equal((await stat(fichier)).mode & 0o777, 0o600);
  assert.equal((await stat(join(dossier, 'cache'))).mode & 0o777, 0o700);
  assert.deepEqual(await readdir(join(dossier, 'cache')), ['imprimante-encre.json']);
  assert.equal(lireDernierReleve(fichier).noir, 99);
});

test('un fichier abîmé ou des points étrangers sont ignorés', async (t) => {
  const fichier = join(await dossierTemporaire(t), 'encre.json');
  assert.deepEqual(lireHistoriqueEncre(fichier), []);
  await writeFile(fichier, 'pas du JSON');
  assert.deepEqual(lireHistoriqueEncre(fichier), []);
  await writeFile(fichier, JSON.stringify({ historique: [null, { jour: '<script>', noir: 1, couleur: 1 },
    { jour: '2026-01-02', noir: 500, couleur: 1 }, { jour: '2026-01-03', noir: 4, couleur: null, secret: 'x' }] }));
  assert.deepEqual(lireHistoriqueEncre(fichier), [{ jour: '2026-01-03', noir: 4, couleur: null }]);
});

test('la route d’historique exige une vraie session et reste en lecture', async (t) => {
  const dossier = await dossierTemporaire(t);
  await writeFile(join(dossier, 'imprimante-encre.json'),
    JSON.stringify({ noir: 60, couleur: 40, date: depart, historique: [{ jour: '2026-01-01', noir: 60, couleur: 40 }] }));
  await writeFile(join(dossier, 'modules-catalogue.json'), JSON.stringify({ version: 1, installes: ['hp'] }));
  const app = creerApplication({ role: 'prive', dossierDonnees: dossier, env: {}, journal() {} });
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  t.after(async () => { app.admin.close(); app.admin.closeAllConnections(); await app.fermer(); });
  const base = 'http://127.0.0.1:' + app.admin.address().port;
  const route = base + '/admin/api/prive/hp/historique';
  assert.equal((await fetch(route)).status, 401);
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const reponse = await fetch(route, { headers: { cookie } });
  assert.equal(reponse.status, 200);
  assert.match(reponse.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await reponse.json(), { historique: [{ jour: '2026-01-01', noir: 60, couleur: 40 }] });
  assert.equal((await fetch(route, { method: 'POST', headers: { cookie, origin: base } })).status, 403);
  const { csrf } = await (await fetch(base + '/admin/api/etat', { headers: { cookie } })).json();
  assert.equal((await fetch(route, { method: 'POST', headers: { cookie, origin: base, 'x-csrf': csrf } })).status, 405);
  assert.ok((await readFile(join(dossier, 'imprimante-encre.json'), 'utf8')).includes('2026-01-01'));
});

test('un quota HP plein conserve le fichier historique et sert le nouveau relevé en mémoire', async t => {
  const dossier = await dossierTemporaire(t);
  const fichier = join(dossier, 'imprimante-encre.json');
  const ancien = JSON.stringify({ noir: 60, couleur: 40, date: depart, historique: [] });
  await writeFile(fichier, ancien);
  const { creerSourcesPrivees } = await import('../server/prive/sources/index.js');
  const sources = creerSourcesPrivees({ dossierDonnees: dossier, journal() {},
    env: { IMPRIMANTE_URL: 'http://127.0.0.1', MODULE_HP_PLAFOND_OCTETS: String(Buffer.byteLength(ancien)) },
    appelerHttp: async () => new Response(trame(85, 50), { headers: { 'Content-Type': 'application/ipp' } }) });
  const mesure = await sources.lire('service', 'imprimante');
  assert.match(JSON.stringify(mesure), /85/);
  assert.equal(await readFile(fichier, 'utf8'), ancien);
});
