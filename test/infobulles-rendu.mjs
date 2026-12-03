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
const app = creerApplication({ role: 'public', dossierDonnees: dossier, journal() {} });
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

try {
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  const origine = 'http://127.0.0.1:' + app.publique.address().port;
  navigateur = await playwright[moteur].launch(moteur === 'chromium' ? { args: argumentsChromium() } : {});
  for (const [width, height] of [[390,844], [820,1180], [1280,800]]) {
    for (const colorScheme of ['light', 'dark']) {
      const hasTouch = width <= 820;
      const contexte = await navigateur.newContext({ viewport: { width, height }, hasTouch, colorScheme });
      try {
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
        console.log(moteur, width + '×' + height, colorScheme, '· quatre bords, souris et clavier' + (hasTouch ? ', toucher' : ''));
      } finally { await contexte.close(); }
    }
  }
} finally {
  await navigateur?.close();
  app.publique.closeAllConnections();
  await new Promise(resolve => app.publique.close(resolve));
  await app.arreterModules?.();
  await rm(dossier, { recursive: true, force: true });
}
