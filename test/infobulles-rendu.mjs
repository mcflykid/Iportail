// Les six baies et leurs températures viennent du mode aperçu du widget livré.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Infobulles des widgets', { playwright: true });
const moteur = process.env.PLAYWRIGHT_BROWSER ?? 'chromium';
const dossier = await mkdtemp(join(tmpdir(), 'iportail-infobulles-'));
const app = creerApplication({ role: 'prive', modulesActifs: ['synology'], dossierDonnees: dossier, journal() {} });
let navigateur;

async function verifierBulle(page, numero) {
  const bulle = page.getByRole('tooltip');
  await bulle.waitFor();
  assert.equal(await bulle.locator('strong').innerText(), 'Disque ' + numero);
  assert.equal(await bulle.locator('.bulle-total').innerText(), 'Bon état · ' + (31 + numero) + ' °C');
  const cadre = await bulle.boundingBox();
  const { width, height } = page.viewportSize();
  assert.ok(cadre && cadre.x >= 0 && cadre.y >= 0 && cadre.x + cadre.width <= width + 1
    && cadre.y + cadre.height <= height + 1, 'l’infobulle reste entièrement lisible');
  assert.equal(await bulle.evaluate(e => e.scrollWidth <= e.clientWidth + 1), true, 'texte entier');
}

async function verifierEntrees(page, hasTouch) {
  const baies = page.locator('.baie');
  const premiere = baies.first(), deuxieme = baies.nth(1), derniere = baies.last();
  for (const [vertical, horizontal] of [['top','left'], ['top','right'], ['bottom','left'], ['bottom','right']]) {
    await page.locator('main').evaluate((e, [v, h]) => {
      Object.assign(e.style, { inset: 'auto', [v]: '0', [h]: '0' });
    }, [vertical, horizontal]);
    const aGauche = horizontal === 'left';
    await (aGauche ? premiere : derniere).hover();
    await verifierBulle(page, aGauche ? 1 : 6);
    await page.mouse.move(page.viewportSize().width / 2, page.viewportSize().height / 2);
    await page.getByRole('tooltip').waitFor({ state: 'hidden' });
  }
  await premiere.focus();
  await verifierBulle(page, 1);
  await page.keyboard.press('Tab');
  await verifierBulle(page, 2);
  assert.equal(await deuxieme.evaluate(e => e === document.activeElement), true);
  await page.keyboard.press('Escape');
  await page.getByRole('tooltip').waitFor({ state: 'hidden' });
  assert.equal(await deuxieme.evaluate(e => e === document.activeElement), true, 'Échap conserve le focus');
  if (hasTouch) {
    await premiere.tap();
    await verifierBulle(page, 1);
    await derniere.tap();
    await verifierBulle(page, 6);
    await page.getByRole('button', { name: 'Retour au tableau' }).tap();
    await page.getByRole('tooltip').waitFor({ state: 'hidden' });
  }
}

async function verifierPlaceDesBaies(page) {
  const disques = Array.from({ length: 9 }, (_, i) => ({
    numero: i + 1, position: i + 1, etat: 'ok', temperature: 30 + i,
  }));
  const servir = (route, json) => route.fulfill({ json, headers: { 'X-Releve-Age': '3', 'X-Releve-Cycle': '60' } });
  await page.route('**/api/widget/disques/nexus*', r => servir(r, { nom: 'Serveur de test', baies: disques }));
  await page.route('**/admin/api/prive/serveur/synology/baies*', r => servir(r, { nom: 'NAS de test', disques: disques.slice(0, 8) }));
  await page.evaluate(async () => {
    const { definirApps, fabriquerWidget } = await import('/app/widgets.js');
    const registre = performance.getEntriesByType('resource').find((e) => new URL(e.name).pathname === '/app/modules-apps.js');
    const { definirModules, definirWidgetsModules } = await import(registre.name);
    const disposition = await (await fetch('/admin/api/disposition')).json();
    definirModules(disposition.modulesActifs);
    definirWidgetsModules(disposition.widgetsModules);
    definirApps({}, true);
    const main = document.querySelector('main');
    main.style.cssText = 'position:fixed;inset:12px auto auto 12px;width:min(320px,90vw);display:grid;grid-template-rows:repeat(2,148px);gap:10px';
    main.replaceChildren(...['nexus', 'synology'].map(source =>
      fabriquerWidget({ type: 'disques', label: 'Baies', config: { source } }, { w: 4, h: 2 })));
  });
  const cartes = page.locator('main > .carte');
  for (const [index, nombre] of [[0, 9], [1, 8]]) {
    const carte = cartes.nth(index);
    await carte.locator('.baie').nth(nombre - 1).waitFor();
    await carte.locator(':scope > time.widget-releve').waitFor();
    assert.equal(await carte.locator(':scope > .widget-releve button').count(), 0, 'le pied de relevé n’ajoute pas de commande');
    // ResizeObserver récupère uniquement la marge basse disponible.
    await carte.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const mesures = await carte.evaluate(c => {
      const pied = c.querySelector(':scope > .widget-releve');
      const baie = c.querySelector('.baie'), numero = baie.querySelector('span') || baie;
      return { hauteur: pied.offsetHeight, emprise: pied.offsetHeight + parseFloat(getComputedStyle(pied).marginBlockEnd),
        basPied: pied.getBoundingClientRect().bottom, basCarte: c.getBoundingClientRect().bottom, baie: baie.offsetHeight, nombre: c.querySelectorAll('.baie').length,
        texte: parseFloat(getComputedStyle(pied).fontSize), numero: parseFloat(getComputedStyle(numero).fontSize),
        basBaie: baie.getBoundingClientRect().bottom, hautPied: pied.getBoundingClientRect().top };
    });
    assert.equal(mesures.nombre, nombre);
    assert.ok(mesures.texte < mesures.numero, 'le relevé doit être plus discret que les numéros de baies');
    assert.ok(mesures.hauteur <= 14, 'le relevé occupe une seule petite ligne à taille de texte normale');
    assert.equal(mesures.emprise, 6, 'la légende emprunte six pixels à la marge basse disponible');
    assert.ok(mesures.basPied <= mesures.basCarte - 1, 'la légende reste dans la carte');
    assert.ok(mesures.baie >= 60 && mesures.basBaie <= mesures.hautPied + 1, 'les baies gardent leur hauteur et leur zone de toucher');
  }
}

try {
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const session = app.auth.creerSession();
  navigateur = await playwright[moteur].launch(moteur === 'chromium' ? { args: argumentsChromium() } : {});
  for (const [width, height] of [[390,844], [820,1180], [1280,800]]) {
    for (const colorScheme of ['light', 'dark']) {
      const hasTouch = width <= 820;
      const contexte = await navigateur.newContext({ viewport: { width, height }, hasTouch, colorScheme });
      try {
        await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine }]);
        const page = await contexte.newPage();
        page.setDefaultTimeout(5000);
        await page.route('**/temoin-infobulles', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body:
          '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
          + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css">'
          + '<link rel="stylesheet" href="/app/infobulles-disques.css"><body><main style="position:fixed;width:210px;height:120px"></main>'
          + '<button style="position:fixed;top:45%;left:30%">Retour au tableau</button></body></html>' }));
        await page.goto(origine + '/temoin-infobulles');
        await page.evaluate(async () => {
          document.body.classList.toggle('sombre', matchMedia('(prefers-color-scheme: dark)').matches);
          const { fabriquerWidget } = await import('/app/widgets.js');
          const carte = fabriquerWidget({ type: 'disques', label: 'Baies de démonstration', config: {} }, { w: 4, h: 2, apercu: true });
          document.querySelector('main').append(carte);
          await document.fonts.ready;
        });
        await verifierEntrees(page, hasTouch);
        await verifierPlaceDesBaies(page);
        console.log(moteur, width + '×' + height, colorScheme, '· quatre bords, souris et clavier' + (hasTouch ? ', toucher' : ''));
      } finally { await contexte.close(); }
    }
  }
} finally {
  await navigateur?.close();
  app.admin.closeAllConnections();
  await new Promise(resolve => app.admin.close(resolve));
  await app.arreterModules?.();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
