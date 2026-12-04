import assert from 'node:assert/strict';
import test from 'node:test';
import { creerJournalDemarrage, creerJournalWidgets } from '../server/journal-technique.js';

test('le diagnostic filtre les valeurs libres et borne les refus répétés', () => {
  for (const detail of ['0', '1']) {
    const traces = [];
    let maintenant = 0;
    const diagnostic = creerJournalDemarrage({ ROLE: 'fixture-adresse', IPORTAIL_LOG_DETAIL: detail },
      ligne => traces.push(ligne), { horloge: () => maintenant, version: '0.2.40' });
    diagnostic.phase('migration');
    const erreur = new Error('fixture-chemin', { cause: new Error('fixture-secret') });
    diagnostic.echec(erreur);
    diagnostic.echec(erreur);
    diagnostic.evenement('fixture-jeton');
    maintenant = 60_000;
    diagnostic.echec(erreur);
    assert.equal(traces.length, 2);
    const evenement = JSON.parse(traces[0]);
    assert.deepEqual(evenement, {
      date: '1970-01-01T00:00:00.000Z', niveau: 'ERREUR', id: 'migration_bloquee',
      version: '0.2.40', role: 'invalide', phase: 'migration',
      message: 'Reprise locale interrompue. Vérifiez le volume et le coffre.',
    });
    assert.doesNotMatch(traces.join('\n'), /fixture-/);
  }
});

test('une intégration connue signale les transitions sans relayer les données de l’erreur', () => {
  const traces = [];
  const diagnostic = creerJournalDemarrage({ ROLE: 'prive' }, ligne => traces.push(JSON.parse(ligne)), {
    horloge: () => 0, version: '0.2.40',
  });
  const erreur = new Error('fixture-hote', { cause: Object.assign(new Error('fixture-cle'), { code: 'CERT_HAS_EXPIRED' }) });
  diagnostic.integration('fixture-nom', 'en_panne', erreur);
  diagnostic.integration('Plex', 'disponible');
  diagnostic.integration('Plex', 'en_panne', erreur);
  diagnostic.integration('Plex', 'en_panne', erreur);
  diagnostic.integration('Plex', 'disponible');
  assert.deepEqual(traces.map(({ id, integration }) => [id, integration]), [
    ['integration_disponible', 'Plex'], ['widget_tls_expire', 'Plex'], ['integration_retablie', 'Plex'],
  ]);
  assert.doesNotMatch(JSON.stringify(traces), /fixture-/);
});


test('la lecture des widgets garde ses métriques dans le journal technique structuré', () => {
  const traces = [];
  const diagnostic = creerJournalDemarrage({ ROLE: 'prive', IPORTAIL_LOG_DETAIL: '1' },
    ligne => traces.push(JSON.parse(ligne)), { horloge: () => 0, version: '0.2.41-dev.11' });
  const tracer = creerJournalWidgets({ detail: true, journal: () => assert.fail('Le journal libre ne doit pas recevoir l’événement.'),
    diagnostic, horloge: () => 0 });
  tracer('lecture', 125, { releve: { 'X-Releve-Age': '15', 'X-Releve-Cycle': '30' } });
  tracer('serveur', 1_250, { erreur: new Error('fixture-secret', { cause: Object.assign(new Error('fixture-host'), { code: 'ECONNREFUSED' }) }) });
  assert.deepEqual(traces.map(ligne => [ligne.id, ligne.integration, ligne.details]), [
    ['widget_lecture', 'lecture', { dureeMs: 125, etat: 'cache-frais', ageSecondes: 15 }],
    ['widget_lecture', 'serveur', { dureeMs: 1250, etat: 'échec', diagnostic: 'widget_reseau' }],
  ]);
  assert.doesNotMatch(JSON.stringify(traces), /fixture-/);
});
