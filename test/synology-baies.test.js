import assert from 'node:assert/strict';
import { setImmediate, setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { minimumSource } from '../web/public/cadences-sources.js';

const ENV = { SYNOLOGY_URL: 'https://dsm.example.test', SYNOLOGY_USERNAME: 'compte-fictif',
  SYNOLOGY_PASSWORD: 'mot-fictif' };
const INFO = 'SYNO.DSM.Info';
const STOCKAGE = 'SYNO.Storage.CGI.Storage';
const SMART = 'SYNO.Storage.CGI.Smart';
const USAGE = 'SYNO.Core.System.Utilization';

function scenario({ stockageIndisponible = false, stockageLent = false } = {}) {
  let date = 0, version = 0, temperature = 36, attente;
  const appels = [];
  const sources = creerSourcesPrivees({
    env: ENV, horlogeDsm: () => date, journal() {},
    coffre: { version: () => version, lire: () => undefined },
    async appelerHttp(url, options) {
      const api = url.searchParams.get('api') ?? 'login';
      appels.push(api);
      const succes = (data) => Response.json({ success: true, data });
      if (api === 'login') return succes({ sid: 'session-fictive' });
      assert.equal(options.headers.Cookie, 'id=session-fictive');
      if (api === INFO) return succes({ model: 'NAS de test' });
      if (api === USAGE) return succes({ cpu: { total_load: 12 }, memory: { real_usage: 23 } });
      if (api === STOCKAGE) {
        if (stockageLent) await setTimeout(10_000, undefined, { signal: options.signal });
        if (stockageIndisponible) return Response.json({ success: false });
        if (attente) await attente;
        return succes({ disks: [{ id: 'sata1', model: 'Disque de test', serial: 'serie-fictive',
          status: 'normal', smart_status: 'normal', temp: temperature }] });
      }
      if (api === SMART) return succes({ power_on_hours: 42 });
      return Response.json({ success: false });
    },
  });
  return { sources, appels, lire: () => sources.lire('serveur', 'synology/baies'),
    avancer: (ms) => { date += ms; },
    modifierCoffre: () => { version += 1; },
    suspendre: () => {
      const { promise, resolve } = Promise.withResolvers();
      attente = promise;
      return (valeur) => { temperature = valeur; attente = null; resolve(); };
    },
  };
}

test('les baies compactes utilisent le stockage et la même session que la fiche SMART', async () => {
  const { sources, appels, lire } = scenario();
  const releve = await lire();
  assert.equal(releve.nom, 'NAS de test');
  assert.deepEqual(releve.disques, [{ position: 1, etat: 'ok', temperature: 36, modele: 'Disque de test' }]);
  assert.deepEqual(appels.toSorted(), [INFO, STOCKAGE, 'login'].toSorted());

  const fiche = await sources.lire('serveur', 'synology');
  assert.equal(fiche.disques[0].smart.heures, 42);
  assert.equal(appels.filter((api) => api === STOCKAGE).length, 1, 'lecture du stockage partagée');
  assert.equal(appels.filter((api) => api === 'login').length, 1, 'session partagée');
});

test('la première lecture après expiration sert les baies en cache pendant une seule actualisation DSM', async (t) => {
  const { appels, lire, avancer, suspendre } = scenario();
  assert.equal(minimumSource('/admin/api/prive/serveur/synology/baies'), 5_000);
  const ancien = await lire();
  avancer(4_999);
  assert.deepEqual(await lire(), ancien);
  assert.equal(appels.filter((api) => api === STOCKAGE).length, 1);
  avancer(1);
  const terminer = suspendre();
  t.after(() => terminer(40));
  const abandon = Symbol('lecture bloquante');
  const resultats = await Promise.race([Promise.all([lire(), lire()]), setImmediate(abandon)]);
  assert.deepEqual(resultats, [ancien, ancien]);
  assert.equal(appels.filter((api) => api === STOCKAGE).length, 2);
  assert.equal(appels.filter((api) => api === 'login').length, 1);

  terminer(40);
  await setImmediate();
  avancer(1_000);
  assert.equal((await lire()).disques[0].temperature, 40);
  assert.equal(appels.filter((api) => api === STOCKAGE).length, 2);
  assert.equal(appels.filter((api) => api === 'login').length, 1);
  assert.ok(!appels.includes(SMART));
});

test('un changement de configuration DSM invalide le relevé et la session des baies', async (t) => {
  const { appels, lire, modifierCoffre, suspendre } = scenario();
  await lire();
  modifierCoffre();
  const terminer = suspendre();
  t.after(() => terminer(40));
  const nouvelleLecture = lire();
  const attente = Symbol('lecture en cours');
  assert.equal(await Promise.race([nouvelleLecture, setImmediate(attente)]), attente);
  terminer(40);
  assert.equal((await nouvelleLecture).disques[0].temperature, 40);
  assert.equal(appels.filter((api) => api === 'login').length, 2);
});

test('sans inventaire DSM, le widget affiche les mesures disponibles sans recréer la session', async () => {
  const { appels, lire, avancer } = scenario({ stockageIndisponible: true });
  const releve = await lire();
  assert.deepEqual(releve.disques, []);
  assert.ok(releve.mesures.some(({ libelle, valeur }) => libelle === 'Processeur' && valeur === 12));
  avancer(15_000);
  assert.deepEqual(await lire(), releve);
  await setImmediate();
  assert.equal(appels.filter((api) => api === STOCKAGE).length, 2);
  assert.equal(appels.filter((api) => api === 'login').length, 1);
  assert.ok(!appels.includes(SMART));
});

test('les mesures restent lisibles si le stockage DSM atteint son délai maximal', async () => {
  const { appels, lire } = scenario({ stockageLent: true });
  const releve = await lire();
  assert.ok(releve.mesures.some(({ libelle, valeur }) => libelle === 'Processeur' && valeur === 12));
  assert.equal(appels.filter((api) => api === 'login').length, 1);
});
