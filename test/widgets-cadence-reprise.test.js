import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { avecReleves, entetesReleve } from '../server/releve.js';
import { cacheSource } from '../server/sources/commun.js';
import { minimumSource } from '../web/public/cadences-sources.js';
import { lireEnteteReleve, RELEVE } from '../web/public/dom.js';
import { creerOrdonnanceur } from '../web/public/rafraichissement.js';
import { dureeDepuis } from '../web/public/releve.js';

for (const [route, minimum] of [['conteneurs', 5_000], ['service-riche/sonarr?format=compact', 30_000]]) {
  test(route + ' respecte sa cadence et conserve la date de collecte au premier plan', async t => {
    const chemin = '/admin/api/prive/' + route;
    assert.equal(minimumSource(chemin), minimum);
    let temps = 0;
    let finir;
    let attente;
    const requetes = [];
    const collectes = [];
    const donnees = [];
    const ordonnanceur = creerOrdonnanceur({
      maintenant: () => temps,
      reveiller: delai => { attente = delai; },
    });
    ordonnanceur.regler(5);
    const lire = cacheSource(() => {
      const generation = collectes.push(temps);
      return new Promise(resoudre => { finir = () => resoudre({ generation }); });
    }, null, { duree: minimum, horloge: () => temps });
    ordonnanceur.abonner(chemin, () => avecReleves(async () => {
      requetes.push(temps);
      const donnee = { ...await lire() };
      Object.defineProperty(donnee, RELEVE, {
        value: lireEnteteReleve(new Headers(entetesReleve()), temps),
        configurable: true,
      });
      return donnee;
    }), async lecture => {
      const donnee = await lecture;
      const { age, recu, cycle } = donnee[RELEVE];
      assert.equal(cycle, minimum);
      donnees.push([donnee.generation, dureeDepuis(age + temps - recu)]);
    }).visible(true);

    const froid = ordonnanceur.verifier();
    await setImmediate();
    temps = 1_000;
    finir();
    await froid;
    assert.deepEqual(donnees, [[1, '0 s']]);

    assert.equal(attente, minimum);
    temps += minimum;
    const renouvellement = ordonnanceur.verifier();
    await setImmediate();
    assert.deepEqual(donnees.at(-1), [1, dureeDepuis(minimum)]);
    assert.deepEqual(collectes, [0, temps]);
    temps += 1_000;
    finir();
    await renouvellement;
    await lire.attendre();

    assert.equal(attente, minimum);
    temps += minimum - 1_000;
    await ordonnanceur.verifier();
    assert.deepEqual(donnees.at(-1), [2, dureeDepuis(minimum - 1_000)]);

    ordonnanceur.ongletVisible(false);
    temps += 2_000;
    await ordonnanceur.verifier();
    ordonnanceur.ongletVisible(true);
    await ordonnanceur.verifier();
    assert.deepEqual(donnees.at(-1), [2, dureeDepuis(minimum + 1_000)]);
    assert.deepEqual(requetes, [0, minimum + 1_000, 2 * minimum + 1_000]);
    assert.deepEqual(collectes, requetes.slice(0, 2));

    temps += minimum - 2_000;
    const lectureSuivante = ordonnanceur.verifier();
    await setImmediate();
    assert.deepEqual(donnees.at(-1), [2, dureeDepuis(2 * minimum - 1_000)]);
    temps += 1_000;
    finir();
    await lectureSuivante;
    await lire.attendre();
    assert.deepEqual(collectes, [0, minimum + 1_000, 3 * minimum + 1_000]);
    t.diagnostic(JSON.stringify({ minimum, requetes, collectes, donnees }));
  });
}
