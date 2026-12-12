// Recette manuelle : PLAYWRIGHT_MODULE=/chemin/playwright CHROMIUM_BIN=/chemin/chromium
// node test/notifications-138-rendu.mjs [dossier-captures]
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { viaMemoire } from './maison-http-memoire.mjs';
import { exigerNavigateur, argumentsChromium } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Notifications 138', { playwright: true });

const { chromium } = PLAYWRIGHT;
const dossier = await mkdtemp(join(tmpdir(), 'nexus138-navigateur-'));
const captures = process.argv[2];
const adresse = (id) => 'https://discord.com/api/webhooks/1234567890123456' + id + '/' + 'X'.repeat(40);
const origine = 'http://127.0.0.1:17381';
let code, navigateur;

try {
  if (captures) await mkdir(captures, { recursive: true });
  const app = creerApplication({
    dossierDonnees: dossier,
    journal: (texte) => { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; },
    env: { DEV: '1', EXIGER_2FA: '0', SUPERVISION_WEBHOOK_NEXUS: adresse('11'), SUPERVISION_WEBHOOK_SYNOLOGY: adresse('13') },
    appelerSupervision: async (url) => url.includes('5613/') ? new Response(null, { status: 404 }) : Response.json({ fictif: true }),
  });
  assert.equal((await app.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok, true);
  const session = app.auth.creerSession();
  navigateur = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || undefined,
    args: [...argumentsChromium(), '--in-process-gpu', '--disable-gpu'],
  });
  const contexte = await navigateur.newContext({ hasTouch: true });
  await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
  await contexte.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origine) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    const headers = await req.allHeaders();
    const { statut, entetes, corps } = await viaMemoire(app.admin, url.pathname + url.search, {
      method: req.method(), headers: { ...headers, host: url.host }, body: req.postDataBuffer() ?? undefined,
    });
    delete entetes.connection;
    delete entetes['transfer-encoding'];
    return route.fulfill({ status: statut, headers: entetes, body: corps });
  });
  const page = await contexte.newPage();

  for (const [largeur, hauteur] of [[1920, 1080], [1080, 1920], [430, 932]]) {
    const erreurs = [], echouees = [];
    const surveiller = (e) => erreurs.push(e.message);
    const surveillerRequetes = (req) => {
      if (req.failure()?.errorText !== 'net::ERR_ABORTED') echouees.push(new URL(req.url()).pathname);
    };
    page.on('pageerror', surveiller);
    page.on('requestfailed', surveillerRequetes);
    await page.setViewportSize({ width: largeur, height: hauteur });
    await page.goto(origine + '/admin/');
    await page.locator('#dock [data-systeme="reglages"]').click();
    await page.locator('[data-destination="notifications"]').first().click();
    const contenu = page.locator('.ios-detail-contenu');
    await contenu.getByRole('heading', { name: 'Quoi recevoir' }).waitFor();
    for (const libelle of ['Dans le portail (Centre de notifications)', 'Bannières à l’écran', 'Sur Discord']) {
      const bascule = contenu.getByRole('switch', {name:libelle, exact:true});
      await bascule.click();
      assert.equal(await bascule.isChecked(), false);
      await bascule.click();
      assert.equal(await bascule.isChecked(), true);
    }
    if (captures) await page.screenshot({ animations: 'disabled', path: join(captures, 'principal-' + largeur + '.png') });
    await contenu.getByRole('switch', { name: 'Programmer une pause' }).focus();
    await page.keyboard.press('Space');
    assert.equal(await contenu.getByLabel('Début', {exact:true}).count(),1);
    await contenu.getByRole('switch', { name: 'Programmer une pause' }).click();
    await contenu.getByRole('button', {name:/^Synology.*NAS$/}).click();
    await contenu.getByLabel('Me prévenir').selectOption('critique');
    await contenu.getByText('Avancé', {exact:true}).click();
    await contenu.getByLabel('Salon Discord').waitFor();
    await page.getByRole('button',{ name:'Retour à Notifications' }).click();
    await contenu.getByRole('button', {name:/Comprendre les notifications/}).click();
    await contenu.getByText('Gardez un historique à consulter dans le portail.').waitFor();
    await page.getByRole('button',{ name:'Retour à Notifications' }).click();
    await contenu.getByRole('button', {name:/Salons Discord/}).click();
    await contenu.getByRole('heading', {name:/Salons Discord/}).waitFor();
    await contenu.locator('.ios-notif-salon').nth(3).waitFor();
    assert.equal(await contenu.locator('.ios-notif-salon').count(), 4);
    assert.doesNotMatch(await contenu.innerText(), /\b(?:webhook|alias|route|source)\b/i);
    const tests = contenu.getByRole('button', {name:'Envoyer un test · Serveur #alertes'});
    if (largeur === 1920) {
      await tests.click();
      await contenu.getByText('Message de test envoyé.').waitFor();
    }
    const ajouter = contenu.getByLabel('Ajouter une adresse · Serveur #logs');
    if (largeur === 430) await ajouter.tap(); else await ajouter.click();
    const mot = contenu.locator('input[type=password]:visible');
    assert.equal(await mot.count(), 1);
    if (largeur === 1920) {
      await mot.fill(adresse('12'));
      await contenu.getByRole('button', {name:'Enregistrer',exact:true}).last().click();
      await contenu.getByText('Enregistré.',{exact:true}).waitFor();
      assert.equal(await contenu.locator('input[type=password][value]').count(),0);
      const modifier = contenu.getByLabel('Modifier le salon · Serveur #logs');
      await modifier.click();
      await contenu.getByRole('textbox', { name: 'Nom affiché' }).fill('Journal Serveur');
      await contenu.getByRole('button', { name: 'Enregistrer', exact: true }).last().click();
      await contenu.getByText('Journal Serveur', { exact: true }).waitFor();
      await modifier.click();
      await contenu.getByRole('textbox', { name: 'Nom affiché' }).fill('Nom non enregistré');
      const retirer = contenu.getByRole('button', { name: 'Retirer le salon' });
      await retirer.click();
      const confirmation = page.getByRole('dialog', { name: 'Retirer « Journal Serveur » ?', exact: true });
      await confirmation.waitFor();
      assert.match(await confirmation.innerText(), /Serveur.*#logs/);
      assert.doesNotMatch(await confirmation.innerText(), /Nom non enregistré|https:|webhook/);
      const annuler = confirmation.getByRole('button', { name: 'Annuler' });
      assert.ok(await annuler.evaluate(b => b === document.activeElement));
      await annuler.click();
      await confirmation.waitFor({ state: 'detached' });
      assert.ok(await retirer.evaluate(b => b === document.activeElement));
      await retirer.click();
      await confirmation.getByRole('button', { name: 'Retirer', exact: true }).click();
      await contenu.getByText('Salon retiré.',{exact:true}).waitFor();
      await ajouter.click();
    }
    for (const sombre of [false,true]) {
      await page.emulateMedia({ colorScheme:sombre?'dark':'light', reducedMotion:'reduce' });
      await page.evaluate(({sombre})=>{
        document.body.classList.toggle('sombre', sombre);
        document.body.classList.add('texte-accessibilite');
        document.documentElement.style.setProperty('--echelle-texte','1.4');
      },{sombre});
      const encombrement = await contenu.evaluate((el) => el.scrollWidth - el.clientWidth);
      assert.ok(encombrement <= 1, 'débordement ' + encombrement);
      if (captures) await page.screenshot({ animations: 'disabled', path: join(captures, `salons-${largeur}-${sombre ? 'sombre' : 'clair'}.png`) });
    }
    assert.deepEqual(erreurs, []);
    assert.deepEqual(echouees, []);
    page.removeListener('pageerror',surveiller);
    page.removeListener('requestfailed',surveillerRequetes);
    console.log(largeur + ' × ' + hauteur + ' : parcours OK');
  }
} finally {
  await navigateur?.close();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
