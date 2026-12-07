import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creerJournalDemarrage } from '../server/journal-technique.js';
import { creerSuiviMemoire, demarrerEchantillonnage, sitesPrincipaux } from '../server/journal-memoire.js';

const MO = 1024 * 1024;

function banc() {
  let instant = 0, tas = 60;
  const lignes = [];
  const diagnostic = creerJournalDemarrage({ IPORTAIL_LOG_FORMAT: 'json' }, (ligne) => lignes.push(JSON.parse(ligne)), { version: '1.0.0', horloge: () => instant });
  const suivi = creerSuiviMemoire({
    diagnostic, horloge: () => instant,
    mesurer: () => ({ tas: tas * MO, limite: 256 * MO, rss: 120 * MO, externe: 5 * MO }),
    sites: async () => ['server/fictif.js:12 40 Mo'],
  });
  return { lignes, async passer(minutes, mo = tas) { instant = minutes * 60_000; tas = mo; await suivi.relever(); } };
}

test('le suivi écrit un relevé mémoire au départ puis toutes les dix minutes', async () => {
  const { lignes, passer } = banc();
  for (const minutes of [0, 1, 9, 10, 11]) await passer(minutes);
  assert.deepEqual(lignes.map((l) => [l.id, l.niveau]), [['memoire_releve', 'INFO'], ['memoire_releve', 'INFO']]);
  assert.deepEqual(lignes[0].details, { tasMo: 60, limiteMo: 256, rssMo: 120, externeMo: 5 });
});

test('au-delà de 60 % de la limite, l’alerte nomme les lignes de code qui retiennent la mémoire', async () => {
  const { lignes, passer } = banc();
  await passer(0);
  await passer(1, 170);
  await passer(2, 180);
  await passer(7, 190);
  const alertes = lignes.filter((l) => l.id === 'memoire_haute');
  assert.equal(alertes.length, 2);   // au plus une alerte toutes les cinq minutes
  assert.equal(alertes[0].niveau, 'AVERTISSEMENT');
  assert.deepEqual(alertes[0].details.sites, ['server/fictif.js:12 40 Mo']);
});

test('les sites sont cumulés par ligne du projet, sans chemin absolu', () => {
  const noeud = (url, ligne, taille, children = []) => ({ callFrame: { url, lineNumber: ligne }, selfSize: taille, children });
  const profil = noeud('', -1, 0, [
    noeud('file:///app/server/a.js', 9, 30 * MO, [noeud('node:internal/x', 1, 20 * MO)]),
    noeud('node:internal/y', 4, 5 * MO),
  ]);
  assert.deepEqual(sitesPrincipaux(profil, 'file:///app/'), ['server/a.js:10 50 Mo', 'node 5 Mo']);
});

test('l’échantillonnage se coupe par réglage et son échec ne bloque pas le suivi', async () => {
  let connexions = 0;
  class SessionRefusee { connect() { connexions++; throw new Error('inspecteur indisponible'); } }
  const coupe = await demarrerEchantillonnage({ IPORTAIL_PROFIL_MEMOIRE: '0' }, SessionRefusee);
  assert.deepEqual(await coupe(), []);
  assert.equal(connexions, 0);
  const refuse = await demarrerEchantillonnage({}, SessionRefusee);
  assert.deepEqual(await refuse(), []);
  assert.equal(connexions, 1);
});
