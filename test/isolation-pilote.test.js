import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerModule } from '../server/prive/modules.js';

async function pilote(t, code) {
  const racine = await mkdtemp(join(tmpdir(), 'module-pilote-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const dossier = join(racine, 'alpha');
  await mkdir(dossier);
  await writeFile(join(dossier, 'module.mjs'), code);
  const traces = [];
  const meta = { dossier, portee: 'privee', permissions: ['internet'] };
  const contexte = { racine, env: { IPORTAIL_ISOLER_FICHE_JEU: '1' }, journal: m => traces.push(m),
    pilotesLecture: new Map([['alpha', () => ({ accepte: () => true })]]) };
  return { charger: (publicSeulement = false) => creerModule('alpha', meta, { ...contexte, publicSeulement }), traces };
}

test('le pilote activé ne charge jamais le module dans le cœur, même sans profil système', async t => {
  const marque = Symbol.for('temoin-pilote-fictif');
  t.after(() => { delete globalThis[marque]; });
  const { charger, traces } = await pilote(t, `
    globalThis[Symbol.for('temoin-pilote-fictif')] = true;
    throw new Error('détail confidentiel fictif');
  `);
  assert.equal(charger(), null);
  assert.equal(globalThis[marque], undefined);
  assert.deepEqual(traces, ['[modules] Impossible de charger le module alpha.']);
});

test('sous Alpine le pilote remet uniquement la lecture autorisée au routeur', {
  skip: process.platform !== 'linux' || Boolean(process.report.getReport().header.glibcVersionRuntime) || process.getuid() === 0,
}, async t => {
  const { charger } = await pilote(t, sourceFictive);
  assert.equal(charger()?.accepte(), true);
});

const sourceFictive = `import { creerRouteJeuConsole } from '../../server/socle.js';
  export function creerModule({ lireJeuConsole }) { return creerRouteJeuConsole('alpha', lireJeuConsole); }`;

test('le protocole de déclaration charge le module livré et ne publie que sa propre opération', async () => {
  const entree = new URL('../server/prive/pilote-entree.mjs', import.meta.url);
  const moduleLivre = await readFile(new URL('../modules/xbox/module.mjs', import.meta.url), 'utf8');
  function executer(id, code) {
    return spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + entree.pathname, entree.pathname, id, code],
      { env: {}, encoding: 'utf8', timeout: 2000, maxBuffer: 1024 });
  }
  assert.equal(executer('xbox', moduleLivre).stdout, 'fiche-jeu');
  assert.equal(executer('alpha', sourceFictive).stdout, 'fiche-jeu');
  assert.notEqual(executer('beta', sourceFictive).status, 0);
  assert.notEqual(executer('alpha', "import 'node:fs';").status, 0);
});

test('le rôle public ne charge aucun code serveur du pilote', async t => {
  const { charger, traces } = await pilote(t, "throw new Error('détail confidentiel fictif');");
  assert.ok(charger(true));
  assert.deepEqual(traces, []);
});

test('la fiche Xbox existante conserve le contrôle de session, la lecture et les réponses HTTP', async t => {
  const { creerApplication } = await import('./serveur-fixture.mjs');
  const { viaMemoire } = await import('./maison-http-memoire.mjs');
  const { creerSourcesPrivees } = await import('../server/prive/sources/index.js');
  const dossier = await mkdtemp(join(tmpdir(), 'fiche-fictive-'));
  const demandes = [];
  const sources = creerSourcesPrivees({ env: {}, journal() {} });
  sources.lireJeuConsole = async (id, cle) => { demandes.push([id, cle]); return { elements: [] }; };
  const app = creerApplication({ role: 'prive', dossierDonnees: dossier, modulesActifs: ['xbox'],
    env: {}, journal() {}, sourcesPrivees: sources });
  t.after(async () => { await app.fermer(); await rm(dossier, { recursive: true, force: true }); });
  const session = app.auth.creerSession();
  const headers = { host: '127.0.0.1:18081', cookie: app.auth.nomCookie + '=' + session.jeton };
  const chemin = '/admin/api/prive/xbox/jeu/123';
  assert.equal((await viaMemoire(app.admin, chemin)).statut, 401);
  assert.equal((await viaMemoire(app.admin, chemin, { method: 'POST', headers })).statut, 403);
  const lecture = await viaMemoire(app.admin, chemin, { headers });
  assert.equal(lecture.statut, 200);
  assert.deepEqual(JSON.parse(lecture.corps), { elements: [] });
  assert.equal(lecture.entetes['cache-control'], 'private, no-store');
  assert.deepEqual(demandes, [['xbox', '123']]);
});
