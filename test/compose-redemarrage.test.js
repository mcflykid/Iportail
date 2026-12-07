import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// Sans politique de redémarrage, un arrêt imprévu laisse le portail éteint jusqu'à une intervention.
const SERVICES = {
  'compose.yaml': ['portail'],
  'compose.image.yaml': ['portail'],
  'compose.https.yaml': ['portail', 'proxy'],
  'compose.domaine.yaml': ['proxy'],
  'compose.docker.yaml': ['proxy-docker'],
  'outils/compose-distribution.yaml': null,   // tous les services déclarés
};

for (const [fichier, attendus] of Object.entries(SERVICES)) {
  test(`${fichier} : les services permanents redémarrent seuls`, () => {
    const texte = readFileSync(new URL('../' + fichier, import.meta.url), 'utf8');
    const bloc = texte.split(/^services:\n/m)[1].split(/^[a-z]/m)[0];
    const services = Object.fromEntries(bloc.split(/^  (?=[a-z][a-z0-9-]*:\n)/m).filter((s) => /^[a-z]/.test(s))
      .map((s) => [s.slice(0, s.indexOf(':')), s]));
    for (const nom of attendus ?? Object.keys(services)) {
      assert.match(services[nom] ?? '', /^    restart: unless-stopped$/m, nom);
    }
    // Les options en commentaire de la distribution (proxys Docker et HTTPS) en ont aussi besoin.
    if (!attendus) assert.equal(texte.match(/^# (DOCKER|HTTPS) +restart: unless-stopped$/gm)?.length, 2);
  });
}
