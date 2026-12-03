#!/usr/bin/env node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from '../../server/index.js';
import { ouvrirChromium, trouverChromium } from './chromium.mjs';
import { contraste, contrasteCapture, intersection, mesurerAtelier } from './mesure-atelier.mjs';

const ECHELLES = [72, 84, 96, 112];
const THEMES = ['clair', 'sombre'];
const sortie = fileURLToPath(new URL('../../docs/captures-banc/atelier', import.meta.url));
const identifiant = (v) => String(v).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');

async function attendreAtelier(chrome) {
  for (let i = 0; i < 50; i++) {
    if (await chrome.evaluer("Boolean(document.querySelector('.atelier-cadre'))")) return;
    await pause(100);
  }
  throw new Error('Atelier vide ou inaccessible. ' + [...chrome.erreurs].join(' · '));
}
async function stabiliser(chrome) {
  await chrome.evaluer("Promise.race([document.fonts.ready.then(()=>true),new Promise(r=>setTimeout(r,1500))])");
  // La grille est synchrone, certains contenus des widgets sont alimentés par fetch.
  await pause(450);
  for (let i = 0; i < 30 && chrome.requetes.size; i++) await pause(100);
  await chrome.evaluer('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
}
async function capturer(chrome, nom, clip) {
  const { data } = await chrome.appeler('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, optimizeForSpeed: true, ...(clip && { clip }) });
  await writeFile(join(sortie, nom), Buffer.from(data, 'base64'));
}

async function principal() {
  const executable = await trouverChromium();
  if (!executable) throw new Error('Chromium indisponible. Définir CHROMIUM_BIN.');
  const travail = await mkdtemp(join(tmpdir(), 'portail-atelier-'));
  let chrome, app;
  const constats = [], couverture = [];
  const formule = `(${mesurerAtelier})(${contraste},${intersection})`;
  try {
    await mkdir(sortie, { recursive: true });
    app = creerApplication({
      dossierDonnees: join(travail, 'donnees'), role: 'prive',
      env: { DEV: '1', AUTH_DESACTIVEE: '1' }, journal: () => {},
      appelerHttp: async () => Response.json({ current: { temperature_2m: 18, weather_code: 2, is_day: 1 } }),
    });
    app.admin.listen(0, '127.0.0.1');
    await once(app.admin, 'listening');
    const origine = 'http://127.0.0.1:' + app.admin.address().port;
    chrome = await ouvrirChromium(executable, join(travail, 'chrome'), origine);
    await chrome.appeler('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    for (const echelle of ECHELLES) for (const theme of THEMES) {
      await chrome.appeler('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme === 'sombre' ? 'dark' : 'light' }] });
      const adresse = origine + '/admin/app/atelier.html';
      if (couverture.length) await chrome.appeler('Page.navigate', { url: 'about:blank' });
      chrome.erreurs.clear();
      await chrome.appeler('Page.navigate', { url: adresse });
      await attendreAtelier(chrome);
      const applique = await chrome.evaluer(`(() => {
        const boutons = [...document.querySelectorAll('#atelier-barre button')];
        const taille = boutons.find(b => b.textContent.includes('case ${echelle}'));
        const theme = boutons.find(b => b.textContent.trim() === 'Sombre');
        if (!taille || !theme) return false;
        taille.click();
        if (${JSON.stringify(theme === 'sombre')}) theme.click();
        return taille.getAttribute('aria-pressed') === 'true' &&
          document.body.classList.contains('sombre') === ${JSON.stringify(theme === 'sombre')};
      })()`);
      if (!applique) throw new Error('Configuration de l’atelier indisponible');
      await stabiliser(chrome);
      const bloque = await chrome.evaluer(`[document.documentElement, document.body].some(n =>
        ['hidden','clip'].includes(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight + 2)`);
      if (bloque) {
        const capture = [echelle, theme, 'defilement', constats.length + 1].join('-') + '.png';
        await capturer(chrome, capture);
        constats.push({ widget: 'Atelier', taille: 'page', echelle, theme, nature: 'défilement bloqué',
          detail: 'Le style du portail empêche d’accéder aux cartes sous le premier écran.', bloquant: true, capture });
        // Le banc ouvre le défilement pour inspecter les cartes masquées, sans modifier les fichiers du site.
        await chrome.evaluer(`(() => {
          document.documentElement.style.setProperty('overflow-y','auto','important');
          document.body.style.setProperty('overflow','visible','important');
          document.body.style.setProperty('height','auto','important');
        })()`);
      }
      const cartes = await chrome.evaluer(formule);
      couverture.push({ echelle, theme, cartes: cartes.length,
        echantillonsContraste: cartes.reduce((n, c) => n + c.echantillons.length, 0) });
      const fondsComplexes = cartes.filter((carte) => carte.echantillons.length);
      if (fondsComplexes.length) {
        await chrome.evaluer(`(() => {
          const cibles = [...document.querySelectorAll('[data-banc-contraste]')];
          const props = ['-webkit-text-fill-color','text-shadow','fill'];
          window.retablirBancContraste = cibles.map(n => [n, props.map(p => [p,n.style.getPropertyValue(p),n.style.getPropertyPriority(p)])]);
          for (const n of cibles) {
            n.style.setProperty('-webkit-text-fill-color', 'transparent', 'important');
            n.style.setProperty('text-shadow', 'none', 'important');
            if (n.localName === 'text') n.style.setProperty('fill', 'none', 'important');
          }
        })()`);
        try {
          for (const carte of fondsComplexes) {
            const { data } = await chrome.appeler('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: carte.clip });
            const controles = await chrome.evaluer(`(${contrasteCapture})(${JSON.stringify(data)},${JSON.stringify(carte.clip)},${JSON.stringify(carte.echantillons)},${contraste})`);
            carte.constats.push(...controles);
          }
        } finally {
          await chrome.evaluer(`(() => {
            for (const [n,proprietes] of window.retablirBancContraste) {
              for (const [p,v,priorite] of proprietes) v ? n.style.setProperty(p,v,priorite) : n.style.removeProperty(p);
            }
            delete window.retablirBancContraste;
          })()`);
        }
      }
      const variantes = new Map();
      for (const carte of cartes) for (const c of carte.constats) {
        const cle = [carte.widget, carte.format, c.nature, c.element, c.detail].join('|');
        if (variantes.has(cle)) continue;
        variantes.set(cle, true);
        const capture = [echelle, theme, carte.widget, carte.format, constats.length + 1].map(identifiant).join('-') + '.png';
        await capturer(chrome, capture, carte.clip);
        constats.push({ widget: carte.widget, taille: carte.format, echelle, theme, ...c,
          bloquant: c.nature !== 'démonstration indisponible', capture });
      }
      for (const detail of chrome.erreurs) {
        const capture = [echelle, theme, 'console', constats.length + 1].join('-') + '.png';
        await capturer(chrome, capture);
        constats.push({ widget: 'Atelier', taille: 'page', echelle, theme, nature: 'console', detail, bloquant: true, capture });
      }
    }
    const rapport = { couverture, constats };
    await writeFile(join(sortie, 'rapport.json'), JSON.stringify(rapport, null, 2) + '\n');
    console.table(constats.map(({ widget, taille, echelle, theme, nature }) => ({ widget, taille, echelle, theme, constat: nature })));
    console.log(`${couverture.reduce((n, c) => n + c.cartes, 0)} variantes contrôlées, ${constats.length} constats.`);
    if (constats.some((c) => c.bloquant)) process.exitCode = 1;
  } finally {
    await chrome?.fermer();
    if (app?.admin.listening) {
      await new Promise((resolve) => { app.admin.close(resolve); app.admin.closeAllConnections(); });
    }
    await app?.supervision?.arreter();
    await rm(travail, { recursive: true, force: true });
  }
}

principal().catch((e) => { console.error(e.message); process.exitCode = 2; });
