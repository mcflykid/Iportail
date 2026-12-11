import { spawn } from 'node:child_process';
import { access, readFile, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { ARGUMENTS_POLICE_CHROMIUM, policeRecetteActive, scriptPoliceRecette } from './police-recette.mjs';
import { releverDiagnosticCDP } from './diagnostic-navigateur.mjs';

export async function trouverChromium() {
  const maison = homedir();
  const systeme = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'];
  const caches = [join(maison, 'Library/Caches/ms-playwright'), join(maison, '.cache/ms-playwright')];
  const chemins = [process.env.CHROMIUM_BIN];
  for (const cache of caches) {
    const versions = (await readdir(cache).catch(() => [])).filter((n) => /^chromium-\d+$/.test(n)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));
    for (const v of versions) for (const b of ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-linux64/chrome', 'chrome-linux/chrome']) chemins.push(join(cache, v, b));
  }
  for (const p of [...chemins, ...systeme].filter(Boolean)) if (await access(p, 1).then(() => true, () => false)) return p;
  return null;
}

export async function ouvrirChromium(executable, profil, origine, argumentsSupplementaires = []) {
  const navigateur = spawn(executable, ['--headless', '--disable-background-networking', '--disable-extensions', '--no-first-run',
    '--remote-debugging-port=0', '--user-data-dir=' + profil, ...(policeRecetteActive() ? ARGUMENTS_POLICE_CHROMIUM : []),
    ...argumentsSupplementaires, 'about:blank'], { stdio: 'ignore', detached: process.platform !== 'win32' });
  let socket, erreurDepart;
  navigateur.once('error', (e) => { erreurDepart = e; });
  // Chromium lance des processus enfants (GPU, utilitaires) qui continuent d’écrire dans le profil après la sortie du
  // processus principal : on arrête tout le groupe, sinon le nettoyage du profil échoue parfois en ENOTEMPTY.
  const arreterGroupe = (signal) => {
    try { process.kill(process.platform === 'win32' ? navigateur.pid : -navigateur.pid, signal); } catch { /* déjà arrêté */ }
  };
  async function fermer() {
    socket?.close();
    if (!navigateur.pid) return;
    if (navigateur.exitCode === null && navigateur.signalCode === null) {
      const fin = new Promise((resolve) => navigateur.once('exit', resolve));
      arreterGroupe('SIGTERM');
      const limite = setTimeout(() => arreterGroupe('SIGKILL'), 1500);
      try { await fin; } finally { clearTimeout(limite); }
    }
    arreterGroupe('SIGKILL');
  }
  try {
    let fichier;
    for (let i = 0; i < 80 && !fichier; i++) {
      if (erreurDepart || navigateur.exitCode !== null) break;
      fichier = await readFile(join(profil, 'DevToolsActivePort'), 'utf8').catch(() => null);
      if (!fichier) await pause(100);
    }
    if (!fichier) throw new Error('Chromium ne démarre pas');
    const port = Number(fichier.split('\n')[0]);
    const reponse = await fetch('http://127.0.0.1:' + port + '/json/list', { redirect: 'error', signal: AbortSignal.timeout(4000) });
    const [page] = await reponse.json();
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const limite = setTimeout(() => reject(new Error('Délai de connexion Chromium')), 4000);
      socket.addEventListener('open', () => { clearTimeout(limite); resolve(); }, { once: true });
      socket.addEventListener('error', () => { clearTimeout(limite); reject(new Error('Chromium indisponible')); }, { once: true });
    });
    const attentes = new Map(), erreurs = new Set(), requetes = new Set(), echecs = new Set();
    let sequence = 0;
    const appeler = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++sequence;
      const limite = setTimeout(() => { attentes.delete(id); reject(new Error('Délai navigateur : ' + method)); }, 10000);
      attentes.set(id, { resolve, reject, limite });
      socket.send(JSON.stringify({ id, method, params }));
    });
    const noter = (texte) => erreurs.add(String(texte).replace(/https?:\/\/[^\s)]+/g, (v) => v.startsWith(origine) ? v.slice(origine.length).split('?')[0] : '[adresse externe]').slice(0, 220));
    socket.addEventListener('message', ({ data }) => {
      const r = JSON.parse(data);
      releverDiagnosticCDP(r.method, r.params);
      const a = attentes.get(r.id);
      if (a) {
        attentes.delete(r.id);
        clearTimeout(a.limite);
        if (r.error) a.reject(new Error(r.error.message)); else a.resolve(r.result);
      }
      if (r.method === 'Runtime.exceptionThrown') noter(r.params.exceptionDetails.exception?.description ?? r.params.exceptionDetails.text);
      if (r.method === 'Runtime.consoleAPICalled' && r.params.type === 'error') noter(r.params.args.map((v) => v.value ?? v.description ?? '').join(' '));
      if (r.method === 'Log.entryAdded' && r.params.entry.level === 'error') noter([r.params.entry.text, r.params.entry.url].filter(Boolean).join(' · '));
      if (r.method === 'Network.loadingFailed') echecs.add(r.params.errorText);
      if (r.method === 'Network.responseReceived' && r.params.response.status >= 400) echecs.add('HTTP ' + r.params.response.status + ' · ' + new URL(r.params.response.url).pathname);
      if (r.method === 'Network.requestWillBeSent') requetes.add(r.params.requestId);
      if (['Network.loadingFinished', 'Network.loadingFailed'].includes(r.method)) requetes.delete(r.params.requestId);
      if (r.method === 'Fetch.requestPaused') {
        const url = r.params.request.url;
        const locale = url.startsWith(origine + '/') || /^(data|blob):/.test(url);
        if (!locale) noter('Requête externe bloquée');
        void appeler(locale ? 'Fetch.continueRequest' : 'Fetch.failRequest',
          { requestId: r.params.requestId, ...(!locale && { errorReason: 'BlockedByClient' }) }).catch(() => {});
      }
    });
    for (const domaine of ['Page', 'Runtime', 'Log', 'Network', 'Fetch']) await appeler(domaine + '.enable');
    // Police commune des rendus (#885), posée avant les scripts de chaque page.
    if (policeRecetteActive()) await appeler('Page.addScriptToEvaluateOnNewDocument', { source: scriptPoliceRecette() });
    const evaluer = async (expression) => {
      const r = await appeler('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'Évaluation Chromium impossible');
      return r.result.value;
    };
    return { appeler, evaluer, fermer, erreurs, requetes, echecs };
  } catch (e) { await fermer(); throw e; }
}
