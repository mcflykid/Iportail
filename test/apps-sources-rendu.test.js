import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();

test('les rubriques et les pages des apps sources gardent le focus clavier', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'apps-sources-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'tout', env: { DEV: '1' }, journal() {} });
  const gerer = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gerer);
  app.admin.on('request', (req, res) => {
    if (req.url === '/temoin-apps') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta charset="utf-8"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/app/apps-apparence.css"><body><main id="pages"></main></body></html>');
    if (req.url === '/mesures-fictives') return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      mesures: [{ libelle: 'Charge', valeur: 0, unite: '%' },
        { libelle: 'Démarrage', valeur: Date.UTC(2026, 10, 28, 12), unite: 'date' },
        { libelle: 'Dernière connexion', valeur: '2026-11-28T12:00:00Z' },
        { libelle: 'En service', valeur: 90061, unite: 's' },
        { libelle: 'Espace', valeur: 2000000000, unite: 'o' },
        { libelle: 'Fichier', valeur: '2026-11-28T12:00-rapport.txt' }], sections: [{ titre: 'Historique',
        mesures: Array.from({ length: 30 }, (_, i) => ({ libelle: 'Relevé ' + i, valeur: i === 0 ? null : i })) }],
    }));
    return gerer(req, res);
  });
  let navigateur;
  try {
    await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
    const origine = 'http://127.0.0.1:' + app.admin.address().port;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    await appeler('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await appeler('Page.navigate', { url: origine + '/temoin-apps' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    await evaluer(`(async () => {
      const { ouvrirSource } = await import('/app/app-source.js');
      await ouvrirSource({ id:'temoin', titre:'Appareil', route:'/mesures-fictives', autorise:()=>true });
    })()`);
    for (let i = 0; i < 100 && !(await evaluer('document.querySelector(".app-source-lignes")')); i++) await pause(30);
    for (let i = 0; i < 100 && !(await evaluer('document.querySelector("link[data-app-source-style]")?.sheet')); i++) await pause(30);
    for (const sombre of [false, true]) {
      const contraste = await evaluer(`(() => {
        document.body.classList.toggle('sombre', ${sombre});
        const style = getComputedStyle(document.querySelector('.app-source-navigation [aria-current="page"]'));
        const luminance = couleur => couleur.match(/[\\d.]+/g).slice(0,3).map(v=>Number(v)/255)
          .map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4)
          .reduce((s,v,i)=>s+v*[0.2126,0.7152,0.0722][i],0);
        const a=luminance(style.color),b=luminance(style.backgroundColor);
        return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
      })()`);
      assert.ok(contraste >= 4.5, `la rubrique sélectionnée reste lisible en ${sombre ? 'sombre' : 'clair'} : ${contraste}`);
    }
    assert.match(await evaluer('document.querySelector(".app-source-lignes").textContent'), /0 %/);
    assert.match(await evaluer('document.querySelector(".app-source-lignes").textContent'), /28\/11\/2026.*13:00/);
    assert.match(await evaluer('document.querySelector(".app-source-lignes").textContent'), /Dernière connexion28\/11\/2026.*13:00/);
    assert.match(await evaluer('document.querySelector(".app-source-lignes").textContent'), /2026-11-28T12:00-rapport\.txt/);
    assert.match(await evaluer('document.querySelector(".app-source-lignes").textContent'), /1 j 1 h 1 min 1 s/);
    assert.match(await evaluer('document.querySelector(".app-source-lignes").textContent'), /2 Go/);
    await evaluer(`(() => { const b = document.querySelectorAll('.app-source-navigation button')[1]; b.focus(); b.click(); })()`);
    assert.equal(await evaluer('document.activeElement.textContent'), 'Historique');
    assert.match(await evaluer('document.querySelector(".app-source-lignes").textContent'), /—/);
    await evaluer(`(() => { const b = document.querySelector('[aria-label="Page suivante"]'); b.focus(); b.click(); })()`);
    assert.equal(await evaluer('document.activeElement.getAttribute("aria-label")'), 'Page suivante');
    assert.match(await evaluer('document.querySelector(".app-source-pagination span").textContent'), /^2 \/ /);
    await evaluer('document.querySelector("dialog[open]").close()');
  } finally {
    await navigateur?.fermer?.();
    await app.arreterModules();
    app.admin.closeAllConnections();
    await new Promise(ok => app.admin.close(ok));
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
