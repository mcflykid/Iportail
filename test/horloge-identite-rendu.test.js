// Horloge : un cadran par ville, l’heure locale en premier, un écran sans défilement en tablette et bureau.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();

test('Horloge montre des cadrans justes, l’heure en texte et les villes sur un écran', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'horloge-identite-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { DEV: '1' }, journal() {} });
  const gerer = app.publique.listeners('request')[0];
  app.publique.removeListener('request', gerer);
  app.publique.on('request', (req, res) => {
    if (req.url === '/temoin-horloge') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/app/apps-apparence.css"><link rel="stylesheet" href="/app/verre-reflets.css"><body><main id="pages"></main></body></html>');
    return gerer(req, res);
  });
  let navigateur;
  try {
    await new Promise((resolve) => app.publique.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.publique.address().port}`;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    await appeler('Page.navigate', { url: origine + '/temoin-horloge' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    for (const [width, height] of [[820, 1180], [760, 1024], [1180, 820], [1440, 900], [900, 480], [390, 844]]) for (const theme of ['clair', 'sombre']) {
      await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
      // Heure fixée : 1er décembre 2026, 10 h 08 min 30 s à Paris.
      await evaluer(`(async () => { const { ouvrirApp } = await import('/app/modules/horloge/horloge.js');
        window.horloge = ouvrirApp({ autorise: () => true, maintenant: () => new Date('2026-12-01T09:08:30Z') }); })()`);
      for (let i = 0; i < 100 && !(await evaluer('document.querySelector("[data-app-horloge]") && Array.from(document.styleSheets).find(f => f.href?.includes("/horloge/horloge.css"))')); i++) await pause(30);
      await pause(150);
      const m = await evaluer(`(() => {
        const d = document.querySelector('[data-app-horloge]'), c = d.querySelector('.app-source-contenu'), local = d.querySelector('.horloge-local');
        const angle = (cl) => Number(/rotate\\(([-\\d.]+)/.exec(local.querySelector(cl).getAttribute('transform'))?.[1]);
        return { aiguilles: [angle('.aiguille-heures'), angle('.aiguille-minutes'), angle('.aiguille-secondes')],
          heure: local.querySelector('time').textContent, villes: [...d.querySelectorAll('.horloge-ville-ligne .horloge-ville')].map((n) => n.textContent),
          nuit: d.querySelector('[data-fuseau="Asia/Tokyo"] .horloge-cadran').classList.contains('nuit'),
          jour: !local.querySelector('.horloge-cadran').classList.contains('nuit'),
          scroll: c.scrollHeight - c.clientHeight, large: c.scrollWidth - c.clientWidth,
          tronques: [...d.querySelectorAll('.horloge-texte > *')].filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent) };
      })()`);
      const ou = `${width}×${height} ${theme}`;
      assert.deepEqual(m.aiguilles, [304.25, 51, 180], `${ou} : aiguilles à 10 h 08 min 30 s`);
      assert.match(m.heure, /10:08/, `${ou} : l’heure reste écrite à côté du cadran`);
      assert.equal(new Set(m.villes).size, 8, `${ou} : huit villes sans doublon`);
      assert.ok(!m.nuit && m.jour, `${ou} : il est 18 h à Tokyo, 10 h à Paris : cadrans clairs`);
      assert.ok(m.large <= 1, `${ou} : aucun débordement horizontal`);
      assert.deepEqual(m.tronques, [], `${ou} : textes entiers`);
      if (width >= 760 && height >= 800) assert.ok(m.scroll <= 1, `${ou} : un écran sans défilement (${m.scroll} px de trop)`);
      await evaluer('window.horloge.close()');
      await pause(280);
    }
  } finally {
    await navigateur?.fermer?.();
    await new Promise((resolve) => app.publique.close(resolve));
  }
});
