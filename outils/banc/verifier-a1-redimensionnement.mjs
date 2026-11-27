// Parcours rejouable A1, uniquement sur une instance locale jetable et des données factices.
// Lancer depuis la racine : node outils/banc/verifier-a1-redimensionnement.mjs
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from '../../server/index.js';
import { ouvrirChromium, trouverChromium } from './chromium.mjs';

const racine = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const travail = await mkdtemp(join(tmpdir(), 'portail-a1-'));
const app = creerApplication({ dossierDonnees: join(travail, 'data'), role: 'prive',
  env: { DEV: '1', AUTH_DESACTIVEE: '1' }, journal() {},
  appelerHttp: async () => Response.json({ current: { temperature_2m: 19, weather_code: 2, is_day: 1 } }),
});
let chrome;
try {
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origin = `http://127.0.0.1:${app.admin.address().port}`;
  chrome = await ouvrirChromium(await trouverChromium(), join(travail, 'chrome'), origin);
  const donnees = JSON.parse(await readFile(join(racine, 'data/disposition.defaut.json'), 'utf8'));
  donnees.pages.push({ ...structuredClone(donnees.pages[0]), id: 'a1-page-privee', prive: true });
  const fixture = JSON.stringify(donnees);
  await chrome.appeler('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const fetchOriginal = window.fetch.bind(window);
    window.fetch = (input, init = {}) => {
      const url = new URL(typeof input === 'string' ? input : input.url, location.href);
      const path = url.pathname;
      if (path === '/api/disposition' || path === '/admin/api/disposition') return Promise.resolve(Response.json(${fixture}));
      if (path === '/admin/api/etat') return Promise.resolve(Response.json({ connecte: true, csrf: 'a1-factice', nomAdministrateur: 'Essai' }));
      if (path.startsWith('/admin/api/prive/')) return Promise.resolve(Response.json({ demo: true, elements: [] }));
      if (url.origin !== location.origin) return Promise.reject(new Error('Requête externe interdite dans le harnais A1'));
      return fetchOriginal(input, init);
    };
    try { sessionStorage.setItem('nexus-privees', '1'); } catch {}
  })()` });
  await chrome.appeler('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await chrome.appeler('Page.navigate', { url: origin + '/' });
  await pause(600);
  await chrome.evaluer(`window.__resizeSeen = 0; addEventListener('resize', () => window.__resizeSeen++)`);
  const nombrePages = await chrome.evaluer(`document.querySelectorAll('#pages > .page:not(.bibliotheque)').length`);
  const tailles = [[1920,1080],[1280,800],[1024,768],[1080,1920],[768,1024],[699,1777],[430,932],[1600,600],[1000,900],[900,1000],[759,850],[760,850],[899,850],[900,850],[1399,850],[1400,850]];
  const erreursPages = [], erreursResize = [], transitions = [];
  for (let page = 0; page < nombrePages; page++) {
    await chrome.appeler('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await pause(180);
    await chrome.evaluer(`document.querySelector('#pages').children[${page}].scrollIntoView({block:'nearest', inline:'start', behavior:'instant'})`);
    await pause(220);
    for (const theme of ['light', 'dark']) {
      await chrome.appeler('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      for (const [width, height] of tailles) {
        await chrome.evaluer('window.__resizeSeen = 0');
        await chrome.appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await pause(100);
        const state = await chrome.evaluer(`({page:${page}, theme:${JSON.stringify(theme)}, width:${width}, height:${height}, active:Math.round(document.querySelector('#pages').scrollLeft/document.querySelector('#pages').clientWidth), resize:window.__resizeSeen||0})`);
        transitions.push(state);
        if (state.active !== page) erreursPages.push(state);
        if (!state.resize) erreursResize.push(state);
      }
    }
  }
  await pause(600);
  await chrome.evaluer('window.__resizeSeen = 0');
  await pause(600);
  const resizeApresRepos = await chrome.evaluer('window.__resizeSeen || 0');
  const resultat = { pages: nombrePages, visites: transitions.length, tailles: tailles.length,
    themes: 2, erreursPages, erreursResize, erreursConsole: [...chrome.erreurs], requetesEchouees: [...chrome.echecs], resizeApresRepos };
  console.log(JSON.stringify(resultat, null, 2));
  if (resultat.visites !== nombrePages * tailles.length * 2 || erreursPages.length || erreursResize.length || resultat.erreursConsole.length || resultat.requetesEchouees.length || resizeApresRepos) process.exitCode = 1;
} finally {
  await chrome?.fermer();
  app.admin.close();
  app.admin.closeAllConnections?.();
  await rm(travail, { recursive: true, force: true });
}
