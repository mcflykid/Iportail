import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerCarteNexus } from '../server/prive/sources/serveurs.js';
import { creerOrdonnanceur } from '../web/public/rafraichissement.js';
import { decalageSource } from '../web/public/cadences-sources.js';
import { dernierPointDirect, valeurLissee } from '../web/public/widgets.js';

const chemin = '/admin/api/prive/supervision/direct';

test('cinq cartes partagent une mesure toutes les quinze secondes et suspendent en arrière-plan', async () => {
  let temps = 0, appels = 0;
  const o = creerOrdonnanceur({ maintenant: () => temps, reveiller() {}, decaler: decalageSource });
  const cartes = Array.from({ length: 5 }, () => o.abonner(chemin, async () => ++appels, async lecture => await lecture));
  cartes.forEach(c => c.visible(true));
  await o.verifier();
  temps = 14999; await o.verifier();
  assert.equal(appels, 1);
  temps++; await o.verifier();
  assert.equal(appels, 2);
  o.ongletVisible(false);
  temps += 60000; await o.verifier();
  assert.equal(appels, 2);
  o.ongletVisible(true); await o.verifier();
  assert.equal(appels, 3);
});

test('un seul point direct complète les cinq dernières minutes, sans modifier la courbe partagée', () => {
  const d = { date: 600000, cpu: 65, memoire: 37, temperature: 79,
    disques: [{ id: 'sda', temperature: 39, lecture: 300, ecriture: 700 }] };
  for (const [source, noms, valeurs] of [['cpu', ['CPU'], [65]], ['memoire', ['Mémoire'], [37]],
    ['temperatures', ['Baie', 'Processeur'], [39, 79]], ['disques', ['Baie'], [1000]]]) {
    const historique = { series: noms.map(nom => ({ nom, id: nom === 'Baie' ? 'sda' : undefined })), points: [{ date: 300000, valeurs: noms.map(() => 10) }] };
    const resultat = dernierPointDirect(historique, source, d);
    assert.deepEqual(resultat.points.at(-1).valeurs, valeurs);
    assert.equal(resultat.points.at(-1).date, d.date);
    assert.equal(valeurLissee(resultat.points, 1, 0), valeurs[0]);
    assert.equal(historique.points.length, 1);
    assert.equal(dernierPointDirect(historique, source, { ...d, date: 299999 }), historique);
    if (source === 'disques') assert.deepEqual(resultat.points.at(-1).details, [{ lecture: 300, ecriture: 700 }]);
  }
});

test('la carte Machines et le direct réutilisent les mêmes compteurs, sans volume monté', async t => {
  const racine = await mkdtemp(join(tmpdir(), 'direct-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  for (const d of ['proc', 'sys', 'block/sda/device/hwmon0']) await mkdir(join(racine, d), { recursive: true });
  const ecrire = (chemin, valeur) => writeFile(join(racine, chemin), valeur);
  await ecrire('proc/meminfo', 'MemTotal: 100 kB\nMemAvailable: 32 kB\n');
  await ecrire('sys/temperature', '77000');
  await ecrire('block/sda/removable', '0');
  await ecrire('block/sda/device/hwmon0/temp1_input', '38000');
  let date = 600000;
  const carte = creerCarteNexus({ SUPERVISION_RACINE: racine, DISQUES_SYS: racine }, () => date);
  async function relever(n) {
    await ecrire('proc/stat', 'cpu ' + 3*n + ' 0 0 ' + n + ' 0 0 0 0');
    await ecrire('proc/uptime', String(n));
    await ecrire('proc/diskstats', '8 0 sda 0 0 ' + n + ' 0 0 0 ' + 2*n);
    return carte.direct();
  }
  await relever(15);
  date += 15000;
  const d = await relever(30);
  assert.deepEqual(d, { date, cpu: 75, memoire: 68, temperature: 77, disques: [{ id: 'sda', temperature: 38, lecture: 512, ecriture: 1024 }] });
  await ecrire('sys/temperature', '90000');
  const machines = await carte();
  assert.equal(machines.mesures.find(m => m.libelle === 'Temp. CPU').valeur, d.temperature);
  assert.equal(machines.mesures.find(m => m.libelle === 'Processeur').valeur, d.cpu);
});

test('un retrait de disque ne transfère pas ses mesures à la baie voisine', () => {
  const courbe = { series: [{ id: 'sda' }, { id: 'sdb' }], points: [] };
  const direct = { date: 600000, disques: [{ id: 'sdb', temperature: 42 }] };
  assert.deepEqual(dernierPointDirect(courbe, 'temperatures', direct).points.at(-1).valeurs, [null, 42]);
});

test('le direct exige une session réelle et ne sert que la lecture privée sans cache', async () => {
  const { creerRoutesSupervision } = await import('../server/admin/routes-supervision.js');
  let lectures = 0;
  const routes = creerRoutesSupervision({ privees: { lireStatistiquesDirectes: async () => ({ date: ++lectures }) } });
  async function appeler(sessionReelle, method = 'GET', query = '') {
    const res = { writeHead(code, headers) { this.code = code; this.headers = headers; }, end(data) { this.data = data; } };
    await routes.apresBarriere({ chemin, req: { method }, res, parametres: new URLSearchParams(query), sessionReelle, ouvert: true });
    return res;
  }
  assert.equal((await appeler(false)).code, 401);
  assert.equal((await appeler(true, 'POST')).code, 405);
  assert.equal((await appeler(true, 'GET', 'fenetre=24h')).code, 400);
  assert.equal(lectures, 0);
  const resultat = await appeler(true);
  assert.equal(resultat.code, 200);
  assert.match(resultat.headers['Cache-Control'], /no-store/);
  assert.deepEqual(JSON.parse(resultat.data), { date: 1 });
});

test('le cycle direct ne lit que les arborescences proc et sys et ne sonde aucun volume', async t => {
  const { default: fs } = await import('node:fs/promises');
  const { syncBuiltinESMExports } = await import('node:module');
  const racine = await mkdtemp(join(tmpdir(), 'cout-direct-'));
  const sys = join(racine, 'sys');
  const lectures = [];
  const appels = ['open', 'readFile', 'readdir', 'statfs'].map(nom => {
    const lire = fs[nom];
    return t.mock.method(fs, nom, (chemin, ...args) => {
      lectures.push({ nom, chemin });
      return lire(chemin, ...args);
    });
  });
  syncBuiltinESMExports();
  t.after(async () => {
    appels.forEach(f => f.mock.restore());
    syncBuiltinESMExports();
    await rm(racine, { recursive: true, force: true });
  });
  const carte = creerCarteNexus({ SUPERVISION_RACINE: racine, DISQUES_SYS: sys });
  await Promise.all(Array.from({ length: 5 }, () => carte.direct()));
  assert.equal(lectures.filter(l => l.chemin === join(racine, 'proc/stat')).length, 1);
  assert.equal(lectures.filter(l => l.nom === 'statfs').length, 0);
  assert.ok(lectures.every(l => l.chemin.startsWith(sys + '/') || l.chemin.startsWith(join(racine, 'proc') + '/')));
  t.diagnostic(lectures.length + ' accès simulés dans proc et sys, aucun autre accès aux volumes.');
});
