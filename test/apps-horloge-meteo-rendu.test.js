import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();

test('Horloge et Météo sont consultables depuis leurs modules publics', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'apps-horloge-meteo-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { DEV: '1' }, journal() {} });
  const gerer = app.publique.listeners('request')[0];
  app.publique.removeListener('request', gerer);
  app.publique.on('request', (req, res) => {
    if (req.url === '/temoin-apps') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/app/apps-apparence.css"><link rel="stylesheet" href="/app/verre-reflets.css"><body><main id="pages"></main></body></html>');
    if (req.url === '/api/meteo') return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      ville: 'Paris', temperature: 18, code: 61, jour: true, min: 13, max: 20,
      heures: [{ h: 14, code: 61, temperature: 18 }],
      jours: [{ date: '2026-11-28', code: 61, min: 13, max: 20 }],
      details: { humidite: 62, vent: 10, lever: '08:10', coucher: '17:02' },
    }));
    return gerer(req, res);
  });

  let navigateur;
  try {
    await new Promise((resolve) => app.publique.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.publique.address().port}`;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    await appeler('Page.navigate', { url: origine + '/temoin-apps' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);

    const modules = await evaluer(`(async () => {
      const [horloge, meteo] = await Promise.all([
        import('/app/modules/horloge/horloge.js'), import('/app/modules/meteo/meteo.js')
      ]);
      const catalogue = await (await fetch('/api/modules')).json();
      return { horloge: typeof horloge.ouvrirApp, meteo: typeof meteo.ouvrirApp, publics: catalogue.modules };
    })()`);
    assert.equal(modules.horloge, 'function');
    assert.equal(modules.meteo, 'function');
    assert.ok(modules.publics.includes('horloge') && modules.publics.includes('meteo'), JSON.stringify(modules.publics));

    for (const [width, height] of [[430, 932], [768, 1024], [1280, 800]]) for (const theme of ['clair', 'sombre']) {
      await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await evaluer(`document.body.classList.toggle('sombre', ${JSON.stringify(theme === 'sombre')})`);
      await evaluer(`(async () => {
        const {ouvrirApp} = await import('/app/modules/horloge/horloge.js');
        window.horloge = ouvrirApp({autorise:()=>true});
      })()`);
      for (let i = 0; i < 100 && !(await evaluer('document.querySelector("[data-app-horloge]") && Array.from(document.styleSheets).find(f => f.href?.includes("/horloge/horloge.css"))')); i++) await pause(30);
      const clock = await evaluer(`(() => {
        const d=document.querySelector('[data-app-horloge]'), t=[...d.querySelectorAll('time')], r=d.getBoundingClientRect(), c=d.querySelector('.app-source-contenu');
        return {open:d.open, title:d.getAttribute('aria-label'), count:t.length, values:t.map(x=>x.textContent), dates:d.querySelectorAll('small').length,
          rect:[r.left,r.top,r.right,r.bottom], viewport:[innerWidth,innerHeight], scroll:[c.scrollWidth-c.clientWidth,c.scrollHeight-c.clientHeight],
          bg:getComputedStyle(d).getPropertyValue('--app-fond').trim(), scheme:getComputedStyle(d).colorScheme};
      })()`);
      const contexte = `${width}×${height} ${theme}`;
      assert.equal(clock.open, true, contexte);
      assert.equal(clock.title, 'Horloge', contexte);
      assert.equal(clock.count, 9, contexte);
      assert.equal(clock.dates, 9, contexte);
      assert.ok(clock.values.every((x) => /\d{2}:\d{2}/.test(x)), `${contexte} ${JSON.stringify(clock)}`);
      assert.ok(clock.rect[0] >= -1 && clock.rect[1] >= -1 && clock.rect[2] <= width + 1 && clock.rect[3] <= height + 1, `${contexte} ${JSON.stringify(clock)}`);
      assert.ok(clock.scroll[0] <= 1 && (width < 700 || clock.scroll[1] <= 1), `${contexte} ${JSON.stringify(clock)}`);
      assert.equal(clock.bg, theme === 'sombre' ? '#1c1c1e' : '#f2f2f7', contexte);
      assert.equal(clock.scheme, theme === 'sombre' ? 'dark' : 'light', contexte);
      await evaluer(`window.horloge.querySelector('[aria-label="Fermer l’horloge"]').click()`);
      await pause(280);

      await evaluer(`(async () => {
        const {ouvrirApp} = await import('/app/modules/meteo/meteo.js');
        window.meteo = await ouvrirApp({autorise:()=>true});
      })()`);
      for (let i = 0; i < 100 && !(await evaluer('document.querySelector("#meteo-detail")?.open')); i++) await pause(30);
      const weather = await evaluer(`(() => {
        const d=document.querySelector('#meteo-detail'),r=d.getBoundingClientRect();
        return {open:d?.open, text:d?.textContent, temperature:d?.querySelector('.md-temp')?.textContent,
          rect:[r.left,r.top,r.right,r.bottom], viewport:[innerWidth,innerHeight], scroll:d.scrollWidth-d.clientWidth};
      })()`);
      assert.equal(weather.open, true, contexte);
      assert.match(weather.text, /Paris/, contexte);
      assert.match(weather.text, /Humidité/, contexte);
      assert.match(weather.temperature, /18/, contexte);
      assert.ok(weather.rect[0] >= -1 && weather.rect[1] >= -1 && weather.rect[2] <= width + 1 && weather.rect[3] <= height + 1,
        `${contexte} ${JSON.stringify(weather)}`);
      assert.ok(weather.scroll <= 1, `${contexte} ${JSON.stringify(weather)}`);
      const contrastes = await evaluer(`(() => {
        const dialogue = document.querySelector('#meteo-detail');
        const cielInitial = dialogue.dataset.ciel;
        const fond = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const rgb = (css) => {
          fond.clearRect(0, 0, 1, 1);
          fond.fillStyle = css;
          fond.fillRect(0, 0, 1, 1);
          return [...fond.getImageData(0, 0, 1, 1).data];
        };
        const superposer = (dessous, [r, g, b, a], opacite = 1) =>
          [r, g, b].map((v, i) => dessous[i] + (v - dessous[i]) * a / 255 * opacite);
        const luminance = (couleur) => couleur.slice(0, 3).reduce((s, composante, i) => {
          const v = composante / 255;
          return s + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        }, 0);
        const carte = dialogue.querySelector('.md-carte');
        const contraste = (fond, selecteur) => {
          const texte = getComputedStyle(dialogue.querySelector(selecteur));
          return (luminance(superposer(fond, rgb(texte.color), Number(texte.opacity))) + 0.05) / (luminance(fond) + 0.05);
        };
        const resultats = ['jour', 'nuit', 'nuageux', 'pluie', 'orage', 'brouillard', 'neige'].map(ciel => {
          dialogue.dataset.ciel = ciel;
          const style = getComputedStyle(dialogue);
          const haut = rgb(style.getPropertyValue('--ciel-haut').trim());
          const bas = rgb(style.getPropertyValue('--ciel-bas').trim());
          // Borne pessimiste : lueur maximale sur la composante la plus claire des deux arrêts.
          const clair = haut.slice(0, 3).map((v, i) => Math.max(v, bas[i]));
          const fond = superposer(clair, rgb(style.getPropertyValue('--ciel-lueur').trim()));
          const fondCarte = superposer(fond, rgb(getComputedStyle(carte).backgroundColor));
          return [ciel, contraste(fond, '.md-maxmin'), contraste(fond, '.md-source'), contraste(fondCarte, '.md-titre')];
        });
        dialogue.dataset.ciel = cielInitial;
        return resultats;
      })()`);
      for (const [ciel, ...rapports] of contrastes) {
        assert.ok(rapports.every(rapport => rapport >= 4.5), `${contexte} ${ciel} : ${rapports.join(', ')}`);
      }
      await evaluer('document.querySelector("#meteo-detail [data-commande=fermer]")?.click()');
      await pause(280);
    }
  } finally {
    await navigateur?.fermer?.();
    await new Promise((resolve) => app.publique.close(resolve));
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
