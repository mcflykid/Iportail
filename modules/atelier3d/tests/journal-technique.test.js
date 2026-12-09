import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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

test('une panne TLS répétée conserve sa cause et annonce la reconnexion', () => {
  const traces = [];
  const journal = creerJournalAtelier(() => assert.fail('sortie libre'), {
    detail: true, horloge: () => 0, publier: (...event) => traces.push(event),
  });
  const enfant = journal.lire(new PassThrough());
  enfant.end('atelier:mqtt_connecte\natelier:mqtt_tls_expire\natelier:mqtt_tls_expire\n'
    + 'atelier:mqtt_tls_chaine fixture-erreur-imbriquee\natelier:mqtt_connecte\natelier:mqtt_connecte\n');
  assert.deepEqual(traces.map(([id, niveau]) => [id, niveau]), [
    ['mqtt_connecte', 'INFO'], ['mqtt_tls_expire', 'AVERTISSEMENT'], ['mqtt_connexion_retablie', 'INFO'],
  ]);
  assert.match(traces[1][2], /horloge/);
  assert.doesNotMatch(JSON.stringify(traces), /fixture-/);
});

test('chaque code du bilan de réception MQTT a son message au journal (#807)', async () => {
  const source = await readFile(new URL('../serveur/bilan_mqtt.py', import.meta.url), 'utf8');
  const codes = [...new Set(source.match(/"mqtt_[a-z_]+"/g).map(c => c.slice(1, -1)))];
  assert.ok(codes.length >= 8);
  for (const code of codes) {
    const traces = [];
    creerJournalAtelier(message => traces.push(message)).lire(new PassThrough()).end('atelier:' + code + '\n');
    assert.equal(traces.length, 1, code);
    assert.match(traces[0], new RegExp('\\(' + code + '\\)$'));
  }
});
