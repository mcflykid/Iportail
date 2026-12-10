import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { installerDom } from '../../../test/dom-minimal.mjs';
import { bornes, debit, drapeau, duree, dureeCourte, octets } from '../portail/airvpn-modele.js';

registerHooks({ resolve: (id, contexte, suite) => id.startsWith('/app/')
  ? { url: new URL('../../../web/public/' + id.slice(5), import.meta.url).href, shortCircuit: true } : suite(id, contexte) });
const { vueAppareils } = await import('../portail/airvpn.js');

test('Appareils : sessions actives, liste vide et erreur de lecture', () => {
  installerDom();
  const compte = { etat: 'disponible' };
  const serveurs = new Map();
  const sessionSuivie = { appareil: 'Appareil fictif A', serveur: 'Serveur de test A' };
  const autre = { appareil: 'Appareil fictif B', serveur: 'Serveur de test B' };
  const vue = donnees => vueAppareils(donnees, serveurs);
  const [, liste] = vue({ compte, sessionSuivie, sessions: [autre] });
  assert.deepEqual(liste.tous('strong').map(n => n.textContent), ['Appareil fictif A', 'Appareil fictif B']);
  assert.equal(vue({ compte, sessionSuivie, sessions: [] })[1].tous('li').length, 1);
  assert.match(vue({ compte, sessions: [] })[0].textContent, /Aucune session active/);
  assert.match(vue({ compte: { etat: 'indisponible' }, sessions: [] })[0].textContent, /Impossible de lire/);
  assert.match(vue({ compte: { etat: 'non-configure' }, sessions: [] })[0].textContent, /clé d’API/);
});

test('les durées et volumes distinguent zéro et donnée absente', () => {
  assert.equal(duree(null, 10_000), 'Indisponible');
  assert.equal(duree(11, 10_000), 'Indisponible');
  assert.equal(duree(10, 10_000), '0 s');
  assert.equal(duree(1, 3_728_000), '1 h 2 min 7 s');
  assert.equal(octets(null), 'Indisponible');
  assert.equal(octets(0), '0 o');
  assert.equal(octets(2_100_000_000), '2,1 Go');
});

test('les débits conservent leurs unités et le drapeau suit le code pays', () => {
  assert.equal(debit(20_000), '20 Ko/s');
  assert.equal(debit(0), '0 o/s');
  assert.equal(debit(null), 'Indisponible');
  assert.equal(drapeau('nl'), '🇳🇱');
  assert.equal(drapeau('invalide'), '');
});

test('la ligne d’état arrondit la durée à la minute et les bornes ignorent les trous', () => {
  assert.equal(dureeCourte(1, 3_728_000), '1 h 2 min');
  assert.equal(dureeCourte(1, 43_000), '42 s');
  assert.equal(dureeCourte(null, 1), 'Indisponible');
  assert.deepEqual(bornes([null, 4, 2, null, 9]), { min: 2, max: 9 });
  assert.equal(bornes([null, -1]), null);
  assert.equal(bornes(undefined), null);
});
