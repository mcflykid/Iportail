import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { obtenirRegistre, resoudreIconeRegistre, verifierRegistre } from '../outils/verifier-registre.mjs';

const outil = fileURLToPath(new URL('../outils/verifier-registre.mjs', import.meta.url));
const service = { id: 'exemple', nature: 'service', explicite: true, famille: 'Médias', icone: 'exemple',
  fichierIcone: 'assets/icons/exemple.svg', acces: [{ id: 'url', secret: false }] };

test('le CLI charge le vrai catalogue, ses fiches et les types de widget persistés', async () => {
  const { lignes, declarations } = await obtenirRegistre();
  const ids = new Set(lignes.map(ligne => ligne.id));
  for (const [origine, attendus] of declarations) {
    for (const id of attendus) assert.ok(ids.has(id), id + ' manque pour ' + origine);
  }
  assert.ok(!ids.has('prive-imprimante3d') && !ids.has('prive-ace'));
  assert.equal(declarations.find(([origine]) => origine === 'les définitions du catalogue')[1].length, 6);
  assert.ok(lignes.every(({ id }) => !['homebridge', 'navidrome', 'readarr', 'speedtest'].includes(id)));
  assert.equal(lignes.find(({ id }) => id === 'xbox').nature, 'materiel');
  assert.equal(lignes.find(({ id }) => id === 'prive-catalogue').nature, 'widget');
  const actualites = lignes.find(({ id }) => id === 'actualites');
  assert.equal(actualites.explicite, true);
  assert.equal(actualites.famille, 'Médias');
  assert.equal(resoudreIconeRegistre('jellyseerr', 'seerr'), 'assets/icons-v2/apps/seerr-180.png');
  assert.equal(resoudreIconeRegistre('inconnue-fictive', 'inconnue-fictive'), undefined);
  assert.equal(lignes.find(({ id }) => id === 'radarr').acces.some((c) => c.secret), true);
  const attendu = verifierRegistre(lignes, declarations);
  assert.deepEqual(attendu.map(({ code, id }) => [code, id]), []);
  const resultat = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', outil, '--json'], { encoding: 'utf8' });
  assert.equal(resultat.stderr, '');
  assert.equal(resultat.status, attendu.length ? 1 : 0);
  assert.deepEqual(JSON.parse(resultat.stdout), attendu);
  const inventaire = spawnSync(process.execPath, [outil, '--markdown'], { encoding: 'utf8' });
  assert.match(inventaire.stdout, /\| `radarr` \| Service \| Automatisation \| Adresse du service, Clé API \|/);
});

test('le vérificateur détecte famille manquante, incohérence d’accès, icône absente et doublon', () => {
  assert.deepEqual(verifierRegistre([service, { ...service, id: 'beszel', acces: [] }]), []);
  const lignes = [
    { ...service, explicite: false, fichierIcone: undefined, acces: [] },
    { ...service, id: 'appareil', nature: 'materiel', acces: [{ id: 'conteneur', secret: false }] },
    { ...service, id: 'docker', nature: 'conteneur', acces: [{ id: 'conteneur' }, { id: 'cle', secret: true }] },
    { ...service, id: 'generique', iconeGenerique: true },
    service,
  ];
  const erreurs = verifierRegistre(lignes, [['les définitions', ['exemple', 'exemple']]]);
  assert.deepEqual(erreurs.map(({ code }) => code),
    ['doublon', 'doublon', 'famille', 'icone', 'nature', 'nature', 'nature', 'icone-boutique']);
});
