import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { creerJournalAtelier } from '../journal-technique.mjs';

test('filtre les sorties du lecteur et borne les répétitions même après une relance', () => {
  const traces = [];
  let maintenant = 0;
  const journal = creerJournalAtelier(message => traces.push(message), {
    horloge: () => maintenant,
  });
  const enfant = new PassThrough();
  journal.lire(enfant);
  enfant.write('atelier:mqtt_materiel_charge\n');
  enfant.write('atelier:mqtt_tls_refuse fixture-jeton-confidentiel\n');
  enfant.write('x'.repeat(4096));
  enfant.write('atelier:mqtt_tls_refuse\natelier:mqtt_');
  enfant.write('tls_refuse\n'.concat('atelier:mqtt_tls_refuse\n'.repeat(50)));
  journal.lire(new PassThrough()).end('atelier:mqtt_tls_refuse\n');
  assert.equal(traces.length, 1);
  assert.match(traces[0], /AVERTISSEMENT.*mqtt_tls_refuse/);
  maintenant = 300_000;
  enfant.end('atelier:mqtt_tls_refuse\n');
  assert.equal(traces.length, 2);
  assert.doesNotMatch(traces.join('\n'), /fixture-jeton-confidentiel/);
});

test('la lecture du matériel apparaît uniquement en mode détaillé explicite', () => {
  const traces = [];
  const journal = creerJournalAtelier(message => traces.push(message), { detail: true });
  journal.lire(new PassThrough()).end('atelier:mqtt_materiel_charge\n');
  assert.match(traces[0], /DETAIL.*mqtt_materiel_charge/);
});
