import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { exigerNavigateur } from '../outils/navigateur.mjs';
import { scenarios } from './exemples/activite-accueil/scenarios.mjs';

const { playwright } = await exigerNavigateur('Activité sur l’accueil', { playwright: true });
const origine = 'https://activite-accueil.invalid';
const cheminLecture = '/admin/api/prive/lecture';
const ressources = new URL('../web/public/', import.meta.url);
const catalogue = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
const disposition = {
  ...catalogue,
  apps: {},
  dock: ['reglages'],
  modulesActifs: [],
  widgets: { lecture: catalogue.widgets.lecture },
  pages: [{ id: 'accueil', elements: [{ type: 'widget', id: 'lecture', col: 0, lig: 0, w: 2, h: 2 }] }],
};

async function verifierAccueil(navigateur, { width, height, colorScheme, mode, reducedMotion }) {
  const contexte = await navigateur.newContext({
    viewport: { width, height }, colorScheme, hasTouch: width < 1000, reducedMotion,
  });
  try {
    let connecte = false;
    let scenario = scenarios.absence;
    let lecturesPrivees = 0;
    const erreurs = [];
    const ecritures = [];
    const presentation = {
      ...disposition,
      reglages: { ...disposition.reglages, apparence: colorScheme === 'dark' ? 'sombre' : 'clair' },
    };
    await contexte.addInitScript((valeur) => {
      localStorage.setItem('nexus-ouverture-apps', valeur);
      localStorage.setItem('iportail-rythme-widgets', '5');
    }, mode);
    await contexte.route('**/*', async (route) => {
      const requete = route.request();
      const url = new URL(requete.url());
      if (url.origin !== origine) return route.abort();
      if (requete.method() !== 'GET') {
        ecritures.push([requete.method(), url.pathname]);
        return route.abort();
      }
      switch (url.pathname) {
        case '/admin/api/etat':
          return route.fulfill({ json: connecte ? { connecte, csrf: 'session-fictive' } : { connecte } });
        case '/api/disposition':
        case '/admin/api/disposition':
          return route.fulfill({ json: presentation });
        case '/api/widget/lecture':
          return route.fulfill({ json: scenarios.absence });
        case cheminLecture:
          lecturesPrivees++;
          assert.ok(connecte, 'seule la session fictive autorise la lecture privée');
          return route.fulfill({ json: scenario });
      }
      const fichier = url.pathname === '/' ? 'index.html' : /^\/app\/([a-z0-9-]+\.(?:js|css))$/.exec(url.pathname)?.[1];
      if (!fichier) return route.fulfill({ status: 404 });
      const type = { html: 'text/html', js: 'text/javascript', css: 'text/css' }[fichier.split('.').at(-1)];
      return route.fulfill({ contentType: type, body: await readFile(new URL(fichier, ressources)) });
    });

    const page = await contexte.newPage();
    await page.clock.install();
    page.on('pageerror', (erreur) => erreurs.push(erreur.message));
    await page.goto(origine);
    const capsule = page.locator('#activite-accueil');
    const bouton = capsule.locator('summary');
    const widget = page.locator('#pages [data-id="lecture"]');
    const dock = page.locator('#dock');
    await widget.getByText('Aucune lecture en cours').waitFor();
    assert.equal(await capsule.isVisible(), false);
    assert.equal(lecturesPrivees, 0);

    connecte = true;
    const lecturePrivee = page.waitForResponse((r) => new URL(r.url()).pathname === cheminLecture);
    await page.reload();
    await lecturePrivee;
    await widget.getByText('Aucune lecture en cours').waitFor();
    assert.equal(await capsule.isVisible(), false);

    scenario = scenarios.lecture;
    await page.clock.fastForward(5_100);
    await capsule.waitFor();
    assert.equal(await bouton.innerText(), 'Plex · En cours de lecture');
    const cadreBouton = await bouton.boundingBox();
    assert.ok(cadreBouton.height >= 44 && cadreBouton.x >= 0 && cadreBouton.x + cadreBouton.width <= width);
    if (width < 1000) await bouton.tap();
    else await bouton.press('Space');
    await capsule.getByText('Une nuit à l’observatoire').waitFor();
    assert.equal(await capsule.locator('.activite-avancement').innerText(), '42 % · 51 min restantes');

    const cadreCapsule = await capsule.boundingBox();
    const cadreWidget = await widget.boundingBox();
    const cadreDock = await dock.boundingBox();
    assert.ok(cadreCapsule.y + cadreCapsule.height <= cadreWidget.y);
    assert.ok(cadreWidget.y + cadreWidget.height <= cadreDock.y);
    assert.ok(cadreWidget.x >= 0 && cadreWidget.x + cadreWidget.width <= width);
    if (reducedMotion === 'reduce') {
      assert.equal(await capsule.evaluate((n) => n.getAnimations({ subtree: true }).length), 0);
    }

    scenario = scenarios.pause;
    await page.clock.fastForward(5_100);
    await bouton.getByText('En pause', { exact: true }).waitFor();
    assert.equal(await capsule.evaluate((n) => n.open), true);
    await bouton.press('Escape');
    assert.equal(await capsule.evaluate((n) => n.open), false);
    assert.equal(await bouton.evaluate((n) => n === document.activeElement), true);
    await bouton.press('Enter');
    assert.equal(await capsule.evaluate((n) => n.open), true);
    assert.equal(await bouton.evaluate((n) => n === document.activeElement), true);
    await page.keyboard.press('Escape');
    assert.equal(await capsule.evaluate((n) => n.open), false);
    assert.equal(await bouton.evaluate((n) => n === document.activeElement), true);
    await bouton.press('Enter');

    scenario = scenarios.fin;
    await page.clock.fastForward(5_100);
    await capsule.waitFor({ state: 'hidden' });
    assert.equal(await capsule.getAttribute('open'), null);
    assert.equal(await page.locator('#activite-accueil-annonce').innerText(), 'Activité Plex terminée.');
    assert.equal(await page.locator('#pages').evaluate((n) => n === document.activeElement), true);

    scenario = scenarios.lecture;
    await page.clock.fastForward(5_100);
    await capsule.waitFor();
    assert.equal(await capsule.getAttribute('open'), null);
    connecte = false;
    await page.evaluate(() => dispatchEvent(new Event('session-expiree')));
    await capsule.waitFor({ state: 'hidden' });
    assert.equal(await capsule.locator('.activite-titre').textContent(), '');
    assert.deepEqual(ecritures, []);
    assert.deepEqual(erreurs, []);
  } finally { await contexte.close(); }
}

for (const moteur of [playwright.chromium, playwright.webkit]) {
  const navigateur = await moteur.launch();
  try {
    for (const [width, height] of [[390, 844], [820, 1180], [1280, 900]]) {
      for (const colorScheme of ['light', 'dark']) {
        for (const mode of ['plein-ecran', 'fenetres']) {
          const reducedMotion = mode === 'fenetres' ? 'reduce' : 'no-preference';
          await verifierAccueil(navigateur, { width, height, colorScheme, mode, reducedMotion });
          console.log(moteur.name(), width, height, colorScheme, mode, reducedMotion, '· validé');
        }
      }
    }
  } finally { await navigateur.close(); }
}
