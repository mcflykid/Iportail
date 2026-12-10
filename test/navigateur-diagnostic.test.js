import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';

const utilitaire = new URL('../outils/banc/diagnostic-navigateur.mjs', import.meta.url);
const equipement = new URL('../outils/banc/police-recette.mjs', import.meta.url);

test('les erreurs de page et de console ressortent uniquement quand la recette échoue', () => {
  const script = `
    import { EventEmitter } from 'node:events';
    import { activerDiagnosticsNavigateur, releverDiagnosticCDP } from ${JSON.stringify(utilitaire.href)};
    import { equiperPlaywright } from ${JSON.stringify(equipement.href)};
    const page = new EventEmitter(), contexte = new EventEmitter();
    contexte.pages = () => [];
    activerDiagnosticsNavigateur(77);
    const playwright = { chromium: { launch: async () => ({ newContext: async () => contexte }) } };
    const { chromium } = equiperPlaywright(playwright);
    const navigateur = await Reflect.apply(chromium.launch, chromium, []);
    await navigateur.newContext();
    contexte.emit('page', page);
    page.emit('console', { type: () => 'error', text: () => 'Ressource introuvable https://exemple.invalid/a?token=valeur-fictive' });
    page.emit('console', { type: () => 'log', text: () => 'info fictive' });
    page.emit('pageerror', new TypeError('Vue fictive indisponible'));
    page.emit('response', { status: () => 404, request: () => ({ resourceType: () => 'script' }) });
    releverDiagnosticCDP('Runtime.exceptionThrown', { exceptionDetails: { exception: { className: 'RangeError', description: 'Erreur CDP\u005cn    at /chemin/prive' } } });
    if (process.argv[1] === 'exception') throw new Error('assertion fictive');
    process.exitCode = Number(process.argv[1]);
  `;
  for (const [mode, code] of [[0, 0], [1, 1], [77, 77], ['exception', 1]]) {
    const enfant = spawnSync(process.execPath, ['--input-type=module', '-e', script, String(mode)], {
      encoding: 'utf8', env: { ...process.env, RECETTE_POLICE_SYSTEME: '1' },
    });
    assert.equal(enfant.status, code, enfant.stderr);
    if (code !== 1) {
      assert.equal(enfant.stderr, '');
      continue;
    }
    assert.match(enfant.stderr, /^Console · Erreur$/m);
    assert.match(enfant.stderr, /^JavaScript · TypeError$/m);
    assert.match(enfant.stderr, /HTTP 404 · script/);
    assert.match(enfant.stderr, /^JavaScript · RangeError$/m);
    assert.doesNotMatch(enfant.stderr, /info fictive|exemple\.invalid|valeur-fictive|chemin\/prive|Vue fictive|Erreur CDP/);
  }
});

test('les champs libres et les faux types ne livrent aucun identifiant de test', () => {
  const script = `
    import { EventEmitter } from 'node:events';
    import { activerDiagnosticsNavigateur, suivreContexte, releverDiagnosticCDP } from ${JSON.stringify(utilitaire.href)};
    const secret = 'compte-essai-924 et code-essai-924';
    const page = new EventEmitter(), contexte = new EventEmitter();
    contexte.pages = () => [page];
    activerDiagnosticsNavigateur(77);
    suivreContexte(contexte);
    page.emit('console', { type: () => 'error', text: () => secret });
    page.emit('pageerror', Object.assign(new Error(secret), { name: secret }));
    page.emit('response', { status: () => 503, request: () => ({ resourceType: () => secret }) });
    releverDiagnosticCDP('Runtime.consoleAPICalled', { type: 'error', args: [{ value: secret }] });
    releverDiagnosticCDP('Log.entryAdded', { entry: { level: 'error', text: secret } });
    releverDiagnosticCDP('Runtime.exceptionThrown', { exceptionDetails: { exception: { className: secret, description: secret } } });
    process.exitCode = 1;
  `;
  const enfant = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.equal(enfant.status, 1, enfant.stderr);
  assert.doesNotMatch(enfant.stderr, /compte-essai-924|code-essai-924/);
  assert.match(enfant.stderr, /^Console · Erreur$/m);
  assert.match(enfant.stderr, /^JavaScript · Exception$/m);
  assert.match(enfant.stderr, /^HTTP 503 · Ressource$/m);
});

test('les diagnostics en attente ressortent lorsque le processus reçoit SIGTERM', { timeout: 5000 }, async (t) => {
  const script = `
    import { activerDiagnosticsNavigateur, releverDiagnosticCDP } from ${JSON.stringify(utilitaire.href)};
    activerDiagnosticsNavigateur(77);
    releverDiagnosticCDP('Runtime.exceptionThrown', { exceptionDetails: { exception: { className: 'TypeError', description: 'Erreur fictive' } } });
    process.on('message', () => {});
    process.send('prêt');
  `;
  const enfant = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  t.after(() => { if (enfant.exitCode === null && enfant.signalCode === null) enfant.kill('SIGKILL'); });
  let erreur = '';
  enfant.stderr.setEncoding('utf8').on('data', (bloc) => { erreur += bloc; });
  const fermeture = once(enfant, 'close');
  const [message] = await once(enfant, 'message');
  assert.equal(message, 'prêt');
  enfant.kill('SIGTERM');
  const [code, signal] = await fermeture;
  assert.match(erreur, /^JavaScript · TypeError$/m);
  assert.deepEqual([code, signal], [143, null]);
});
