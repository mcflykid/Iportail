import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';
import { creerApplication } from './serveur-fixture.mjs';

const { playwright } = await exigerNavigateur('Historique Disques', { playwright: true });
const moteur = process.env.PLAYWRIGHT_BROWSER ?? 'chromium';
const dossier = await mkdtemp(join(tmpdir(), 'iportail-disques-historique-'));
const app = creerApplication({ role: 'public', dossierDonnees: dossier, journal() {} });
const series = [{ nom: 'Disque A', unite: 'o/s' }, { nom: 'Disque B', unite: 'o/s' }];
const points = [0, 1, 2, 3].map(i => ({
  date: Date.UTC(2026, 11, 3, 10 + i), valeurs: [11 + i, 21 + i],
}));
let navigateur;

async function monter(page, origine, sombre) {
  await page.route('**/temoin-disques-historique', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
      + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css">'
      + '<body><button>Avant le widget</button><input type="range" aria-label="Curseur témoin">'
      + '<main style="width:min(360px,100%);height:510px;display:grid"></main>'
      + '<button>Après le widget</button></body></html>',
  }));
  await page.route('**/admin/api/prive/supervision/disques?*', route => route.fulfill({ json: { series, points } }));
  await page.goto(origine + '/temoin-disques-historique');
  await page.evaluate(async (sombre) => {
    document.body.classList.toggle('sombre', sombre);
    const { fabriquerWidget } = await import('/app/widgets.js');
    document.querySelector('main').append(fabriquerWidget({
      type: 'prive-stats-disques', label: 'Disques', config: {},
    }, { w: 4, h: 6 }));
  }, sombre);
  await page.locator('.stats-mini path').nth(1).waitFor();
}

async function determinerTabulation(page, avant) {
  const temoin = page.getByRole('slider', { name: 'Curseur témoin' });
  const temoinActif = () => temoin.evaluate(e => e === document.activeElement);
  let touche = 'Tab';
  await avant.focus();
  await page.keyboard.press(touche);
  // Sur macOS, WebKit peut réserver la tabulation complète à Option+Tab.
  if (moteur === 'webkit' && process.platform === 'darwin' && !(await temoinActif())) {
    touche = 'Alt+Tab';
    await avant.focus();
    await page.keyboard.press(touche);
  }
  assert.ok(await temoinActif(), touche + ' doit atteindre le curseur natif témoin');
  await temoin.evaluate(e => e.remove());
  await avant.focus();
  return touche;
}

async function verifier(page, i, k) {
  const bulle = page.locator('.stats-bulle-mini');
  await bulle.waitFor();
  assert.match(await bulle.locator('strong').innerText(), new RegExp((11 + k) + ':00'));
  assert.match((await bulle.locator('span').innerText()).replace(/\s+/g, ' '),
    new RegExp('^' + series[i].nom + ' : ' + points[k].valeurs[i] + ' o/s$'));
  const reperes = page.locator('.stats-mini .stats-repere');
  assert.equal(await reperes.nth(i).getAttribute('visibility'), 'visible');
  assert.equal(await reperes.nth(1 - i).getAttribute('visibility'), 'hidden');
  const cadre = await bulle.boundingBox();
  const vue = page.viewportSize();
  const graphe = await page.locator('.stats-mini').nth(i).boundingBox();
  assert.ok(cadre && graphe && (cadre.y + cadre.height <= graphe.y || cadre.y >= graphe.y + graphe.height),
    'le détail laisse visible la courbe sélectionnée : ' + JSON.stringify({ cadre, graphe, position: await bulle.evaluate(n => [n.style.getPropertyValue('--mini-bulle-haut'), getComputedStyle(n).top, getComputedStyle(n).bottom, n.parentElement.getBoundingClientRect().toJSON()]) }));
  assert.ok(cadre && cadre.x >= 0 && cadre.y >= 0 && cadre.x + cadre.width <= vue.width
    && cadre.y + cadre.height <= vue.height);
}

try {
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  const origine = 'http://127.0.0.1:' + app.publique.address().port;
  navigateur = await playwright[moteur].launch(moteur === 'chromium' ? { args: argumentsChromium() } : {});
  for (const [width, height] of [[390, 844], [820, 1180], [1280, 800]]) {
    for (const colorScheme of ['light', 'dark']) {
      const hasTouch = moteur === 'webkit' && width <= 820;
      const contexte = await navigateur.newContext({ viewport: { width, height }, hasTouch, colorScheme });
      try {
        const page = await contexte.newPage();
        page.setDefaultTimeout(5000);
        await monter(page, origine, colorScheme === 'dark');
        const resume = page.getByRole('table', { name: /Dernier relevé/ });
        assert.deepEqual((await resume.getByRole('cell').allTextContents()).map(s => s.replace(/\s+/g, ' ')),
          ['14 o/s', '24 o/s']);
        const avant = page.getByRole('button', { name: 'Avant le widget' });
        const tabulation = await determinerTabulation(page, avant);
        for (const [i, serie] of series.entries()) {
          await page.keyboard.press(tabulation);
          const curseur = page.getByRole('slider', { name: 'Historique · ' + serie.nom });
          assert.ok(await curseur.evaluate(e => e === document.activeElement),
            tabulation + ' doit atteindre le curseur de ' + serie.nom);
          for (let k = 3; k >= 0; k--) {
            await verifier(page, i, k);
            assert.match((await curseur.getAttribute('aria-valuetext')).replace(/\s+/g, ' '),
              new RegExp((11 + k) + ':00.*' + points[k].valeurs[i] + ' o/s'));
            if (k > 0) await page.keyboard.press('ArrowLeft');
          }
          await page.keyboard.press('Escape');
          await page.locator('.stats-bulle-mini').waitFor({ state: 'hidden' });
          assert.equal(await curseur.evaluate(e => e === document.activeElement), true);
        }
        await page.keyboard.press(tabulation);
        assert.equal(await page.getByRole('button', { name: 'Après le widget' }).evaluate(e => e === document.activeElement), true);
        const minis = page.locator('.stats-mini');
        for (const [i] of series.entries()) {
          const mini = minis.nth(i);
          const cadre = await mini.boundingBox();
          for (let k = 0; k < points.length; k++) {
            const position = { x: 1 + (cadre.width - 2) * k / 3, y: 1 };
            if (hasTouch) await mini.tap({ position });
            else await mini.hover({ position });
            await verifier(page, i, k);
          }
        }
        if (hasTouch) await page.getByRole('button', { name: 'Fermer le détail' }).tap();
        else await avant.hover();
        await page.locator('.stats-bulle-mini').waitFor({ state: 'hidden' });
        console.log(moteur, width + '×' + height, colorScheme, '· clavier (' + tabulation + ') et ' + (hasTouch ? 'toucher' : 'survol'));
      } finally { await contexte.close(); }
    }
  }
} finally {
  await navigateur?.close();
  app.publique.closeAllConnections();
  await new Promise(resolve => app.publique.close(resolve));
  await app.arreterModules?.();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
