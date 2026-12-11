import assert from 'node:assert/strict';
import test from 'node:test';
import { creerCycleVie } from '../server/application/cycle-vie.js';
import { signalLectureModule } from '../server/lectures-modules.js';

test('un échec synchrone ou différé au démarrage retire seulement l’instance défaillante', async () => {
  const journaux = [], nettoyes = [];
  const panne = () => { throw new Error('détail confidentiel fictif'); };
  const modules = new Map([
    ['alpha', { demarrer: panne, arreter: () => nettoyes.push('alpha') }],
    ['beta', { demarrer: async () => panne(), suspendre: () => nettoyes.push('beta') }],
    ['gamma', { demarrer() {} }],
  ]);
  const signal = signalLectureModule(modules.get('alpha'));
  const service = { demarrer() {} };
  const { admin } = creerCycleVie({ modules, role: 'prive', env: {}, gestionnaire: () => () => {},
    journal: m => journaux.push(m), privees: {}, cameras: service, supervision: service, echeances: service, suiviServices: service });
  admin.emit('listening');
  await new Promise(ok => setImmediate(ok));
  assert.deepEqual([...modules.keys()], ['gamma']);
  assert.ok(signal.aborted);
  assert.deepEqual(nettoyes.sort(), ['alpha', 'beta']);
  assert.deepEqual(journaux.sort(), ['[modules] Démarrage indisponible pour alpha.', '[modules] Démarrage indisponible pour beta.']);
});

test('une activation à chaud refusée conserve le choix enregistré et peut être retentée', async t => {
  const { mkdir, mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { creerCatalogueApps } = await import('../server/prive/catalogue-apps.js');
  const { lireManifestesModules } = await import('../server/prive/modules.js');
  const racine = await mkdtemp(join(tmpdir(), 'demarrage-catalogue-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  await mkdir(join(racine, 'alpha'));
  await writeFile(join(racine, 'alpha', 'manifest.json'), JSON.stringify({
    id: 'alpha', portee: 'privee', contrat: 1, activationAChaud: true,
  }));
  const modules = new Map(), traces = [];
  let panne = true;
  const catalogue = creerCatalogueApps({ dossierDonnees: racine, racineModules: racine,
    manifestes: lireManifestesModules(racine), modules, distribution: new Map(), versionPortail: '1.0.0',
    etatInitial: { rev: 0, installes: [], desactives: ['alpha'] }, journal: m => traces.push(m),
    creerInstance: () => ({ demarrer() { if (panne) throw new Error('détail confidentiel fictif'); } }),
  });
  assert.equal((await catalogue.activer('alpha')).code, 'echec-chargement');
  assert.equal(modules.size, 0);
  assert.equal((await catalogue.lister(true)).apps.find(app => app.id === 'alpha').statut, 'desactivee');
  panne = false;
  assert.equal((await catalogue.activer('alpha')).ok, true);
  assert.equal(modules.size, 1);
  assert.doesNotMatch(traces.join(), /confidentiel/);
});
