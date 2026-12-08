import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

// Sans politique de redémarrage, un arrêt imprévu laisse le portail éteint jusqu'à une intervention.
// compose.yaml : tous ses services. Fichiers complémentaires (options et profil HTTPS) : chaque service qu'ils créent
// (image ou build) ; ceux qui complètent seulement `portail` héritent de compose.yaml et ne doivent pas le contredire.
const FICHIERS = ['compose.yaml', 'deploiement/https/compose.yaml',
  ...readdirSync(new URL('../deploiement/options/', import.meta.url)).filter((n) => n.endsWith('.yaml'))
    .map((n) => 'deploiement/options/' + n)];

const servicesDe = (texte) => {
  const bloc = texte.split(/^services:\n/m)[1].split(/^[a-z]/m)[0];
  return Object.fromEntries(bloc.split(/^  (?=[a-z][a-z0-9-]*:\n)/m).filter((s) => /^[a-z]/.test(s))
    .map((s) => [s.slice(0, s.indexOf(':')), s]));
};

test('les fichiers d’options sont tous couverts, dont le service proxy du domaine', () => {
  assert.ok(FICHIERS.length >= 7);
  assert.ok(FICHIERS.includes('deploiement/options/compose.homekit.yaml'));
  const domaine = servicesDe(readFileSync(new URL('../deploiement/options/compose.domaine.yaml', import.meta.url), 'utf8'));
  assert.ok(domaine.proxy);
});

for (const fichier of FICHIERS) {
  test(`${fichier} : les services permanents redémarrent seuls`, () => {
    const services = servicesDe(readFileSync(new URL('../' + fichier, import.meta.url), 'utf8'));
    const crees = fichier === 'compose.yaml' ? Object.keys(services)
      : Object.keys(services).filter((nom) => /^    (image|build):/m.test(services[nom]));
    if (fichier === 'deploiement/https/compose.yaml') assert.deepEqual(crees.sort(), ['portail', 'proxy']);
    for (const nom of crees) assert.match(services[nom], /^    restart: unless-stopped$/m, nom);
    for (const [nom, texte] of Object.entries(services)) {
      assert.doesNotMatch(texte, /^    restart: (?!unless-stopped$)/m, nom);
    }
  });
}
