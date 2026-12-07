import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerAuth } from '../server/auth.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerJournalDemarrage } from '../server/journal-technique.js';

const PDL_FICTIF = '12345678901234';
const clientFictif = 'client-fixture';
const secretFictif = 'secret-fixture-abcdefghijkl';
const json = contenu => new Response(JSON.stringify(contenu), { headers: { 'Content-Type': 'application/json' } });

const casCourbe = [
  { statut: 200, points: [], id: 'enedis_courbe_vide' },
  { statut: 403, id: 'enedis_courbe_refusee' },
  { statut: 503, id: 'enedis_courbe_indisponible' },
];

for (const cas of casCourbe) {
  test(`le démarrage structuré conserve le diagnostic Enedis ${cas.id}`, async () => {
    const journauxTechniques = [];
    const journalTexte = [];
    const diagnostic = creerJournalDemarrage({ ROLE: 'prive', IPORTAIL_LOG_FORMAT: 'json' }, ligne => journauxTechniques.push(JSON.parse(ligne)), {
      version: '0.2.41-dev.11', horloge: () => 0,
    });
    diagnostic.evenement('installation_attendue');
    const privees = creerSourcesPrivees({
      env: {
        ENEDIS_PDL: PDL_FICTIF,
        MYELECTRICALDATA_CLIENT_ID: clientFictif,
        MYELECTRICALDATA_CLIENT_SECRET: secretFictif,
      },
      journal: message => journalTexte.push(message),
      diagnosticDemarrage: diagnostic,
      appelerHttp: async url => {
        if (url.pathname === '/api/accounts/token') return json({ access_token: 'jeton-fixture', expires_in: 3600 });
        if (url.pathname.includes('/consumption/daily/')) {
          return json({ success: true, data: { meter_reading: { reading_type: { unit: 'Wh' },
            interval_reading: [{ date: '2026-12-02', value: '10000' }] } } });
        }
        if (url.pathname.includes('/consumption/detail/')) {
          if (cas.statut === 200) return json({ success: true, data: { meter_reading: { reading_type: { unit: 'W' }, interval_reading: cas.points } } });
          return new Response(JSON.stringify({ message: 'réponse privée fixture', secret: secretFictif, pdl: PDL_FICTIF }), {
            status: cas.statut, headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.pathname.includes('/power/')) return json({ success: true, data: { meter_reading: { reading_type: { unit: 'VA' }, interval_reading: [] } } });
        if (url.pathname.includes('/contract/')) return json({ success: true, data: { usage_points: [] } });
        throw new Error('URL fixture inattendue');
      },
    });

    const donnees = await privees.lire('enedis');
    const attendu = journauxTechniques.filter(ligne => ligne.id.startsWith('enedis_courbe_'));
    const installation = journauxTechniques.find(ligne => ligne.id === 'installation_attendue');
    assert.equal(donnees.jours.length, 1);
    assert.equal(attendu.length, 1);
    assert.match(installation.message, /fichier protégé code-installation/);
    assert.equal(attendu[0].id, cas.id);
    assert.equal(attendu[0].integration, 'enedis');
    assert.equal(attendu[0].details?.statutHttp, cas.statut === 200 ? undefined : cas.statut);
    assert.deepEqual(journalTexte, []);
    assert.doesNotMatch(JSON.stringify(journauxTechniques), /fixture|12345678901234|secret-fixture|jeton-fixture/);
  });
}

test('le démarrage structuré signale un fichier de code résiduel après installation', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-code-installation-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  await mkdir(join(dossier, 'code-installation'));
  const lignes = [];
  const diagnostic = creerJournalDemarrage({ ROLE: 'prive', IPORTAIL_LOG_FORMAT: 'json' }, ligne => lignes.push(JSON.parse(ligne)), {
    version: '0.2.41-dev.11', horloge: () => 0,
  });
  const compte = { utilisateur: 'fixture', algo: 'scrypt', N: 16384, r: 8, p: 1, longueur: 32,
    sel: 'a'.repeat(32), hash: 'b'.repeat(64) };
  const coffre = { lire: () => Buffer.from(JSON.stringify(compte)).toString('base64') };
  creerAuth({ dossierDonnees: dossier, coffre, journal() {}, exiger2fa: false, codeDansFichier: true,
    diagnosticInstallation: etat => etat === 'code_retrait_echec' && diagnostic.evenement('installation_code_retrait_echec') });
  const evenement = lignes.find(ligne => ligne.id === 'installation_code_retrait_echec');
  assert.ok(evenement);
  assert.match(evenement.message, /fichier protégé code-installation/);
  assert.deepEqual(evenement.details, undefined);
  assert.doesNotMatch(JSON.stringify(lignes), /fixture|aaaa|bbbb|code-installation-/);
});
