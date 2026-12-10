// Recette Playwright facultative, avec les gestionnaires HTTP réels et des appareils simulés.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { creerApplication } from './serveur-fixture.mjs';
import { viaMemoire } from './maison-http-memoire.mjs';
import { acces, simuler } from './appletv-simulation.js';
import { exigerNavigateur, argumentsChromium } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Apple TV', { playwright: true });

const { chromium } = PLAYWRIGHT;
const dossier = await mkdtemp(join(tmpdir(), 'nexus135-rendu-'));
const captures = process.argv[2];
const origine = 'http://127.0.0.1:18081';
const compte = { utilisateur: 'recette', motDePasse: 'mot-de-passe-factice-135' };
const { connecter, commandes } = simuler({ clavier: true });
const freebox = [];
let code, accepteFreebox = true;
const env = { ...acces, DEV: '1', EXIGER_2FA: '0', FREEBOX_PLAYER_ADRESSE: '192.168.99.32', FREEBOX_PLAYER_CODE: '01234567' };
const app = creerApplication({ dossierDonnees: dossier, connecterAppleTv: connecter, modulesActifs: ['maison', 'appletv'],
  env,
  fetchFreeboxPlayer: async (url) => {
    if (!url.searchParams.has('key')) return new Response(null, { status: 400 });
    freebox.push(url.searchParams.get('key'));
    return new Response(null, { status: accepteFreebox ? 200 : 404 });
  },
  journal(ligne) { code ??= /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(ligne)?.[1]; },
});
const html = '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Recette Télécommande</title><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body><main id="ecran"></main></body></html>';

let navigateur;
try {
  assert.equal((await viaMemoire(app.admin, '/admin/api/installer', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...compte, code, confirmationMotDePasse: compte.motDePasse }),
  })).statut, 200);
  if (captures) await mkdir(captures, { recursive: true });
  // La version des adresses est lue dans un fichier servi : sinon les modules importés ici seraient chargés deux fois.
  const version = /\?v=([0-9a-f]+)/.exec(String((await viaMemoire(app.admin, '/app/widgets-appareils.js')).corps))[1];
  navigateur = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN, args: [...argumentsChromium(), '--disable-breakpad', '--disable-gpu'] });
  // Un seul contexte pour Chromium en mode processus unique, qui contourne ici l’absence d’écoute locale.
  const contexte = await navigateur.newContext({ hasTouch: true, reducedMotion: 'reduce' });
  const page = await contexte.newPage();
  page.setDefaultTimeout(7000);
  const incidents = [], erreursHTTP = [];
  page.on('pageerror', (erreur) => incidents.push(erreur.message));
  page.on('console', (message) => { if (message.type() === 'error') incidents.push(message.text()); });
  page.on('requestfailed', (r) => erreursHTTP.push(r.url() + ' ' + r.failure()?.errorText));
  page.on('response', (r) => {
    if (r.status() >= 400 && !(r.status() === 422 && r.url().endsWith('/prive/telecommande'))) erreursHTTP.push(r.url() + ' ' + r.status());
  });
  await page.route('**/*', async (route) => {
    const requete = route.request(), url = new URL(requete.url());
    assert.equal(url.origin, origine);
    if (url.pathname === '/recette') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    const rep = await viaMemoire(app.admin, url.pathname + url.search, {
      method: requete.method(), headers: await requete.allHeaders(), body: requete.postData(),
    });
    const entetes = Object.fromEntries(Object.entries(rep.entetes).filter(([nom]) => !['transfer-encoding', 'connection', 'content-length'].includes(nom))
      .map(([nom, valeur]) => [nom, Array.isArray(valeur) ? valeur.join('\n') : String(valeur)]));
    await route.fulfill({ status: rep.statut, headers: entetes, body: rep.corps });
  });
  await page.goto(origine + '/recette');
  await page.evaluate(async (v) => {
    const { ouvrirTelecommande } = await import('/app/telecommande.js?v=' + v);
    if (ouvrirTelecommande('appletv') || document.querySelector('.telecommande-feuille')) throw new Error('Télécommande visible sans compte');
  }, version);
  await page.evaluate(async ({ compte, version }) => {
    const { api, setCsrf } = await import('/app/connexion.js?v=' + version);
    const session = await api('connexion', { method: 'POST', corps: compte });
    if (!session.ok) throw new Error('Connexion d’essai refusée');
    setCsrf(session.donnees.csrf);
    document.body.classList.add('session-ouverte');
    const { monter } = await import('/app/modules/appletv/widgets/appletv.js' + '?v=' + version);
    const carte = document.createElement('article');
    carte.className = 'carte verre-reflet';
    monter(carte, { label: 'Apple TV' }, { w: 4, h: 2 });
    carte.style.width = '230px';
    document.getElementById('ecran').append(carte);
  }, { compte, version });

  const raccourci = page.getByRole('button', { name: 'Télécommande Apple TV', exact: true });
  const fermer = page.getByRole('button', { name: 'Fermer la télécommande' });
  const feuille = page.getByRole('dialog', { name: 'Télécommande', exact: true });
  const pave = feuille.getByRole('button', { name: 'Pavé tactile, sélectionner' });
  const free = feuille.getByRole('button', { name: /Freebox Player/ });
  const augmenter = feuille.getByRole('button', { name: 'Augmenter le volume' });
  for (const [width, height] of [[1920, 1080], [1080, 1920], [430, 932]]) {
    await page.setViewportSize({ width, height });
    for (const sombre of [false, true]) {
      await page.evaluate((sombre) => document.body.classList.toggle('sombre', sombre), sombre);
      await raccourci.click();
      await pave.waitFor();
      assert.equal(await feuille.getByRole('button', { name: 'Muet' }).isDisabled(), true);
      assert.equal(await augmenter.isEnabled(), true);
      assert.equal(await feuille.evaluate((d) => d.scrollWidth === d.clientWidth && d.scrollHeight === d.clientHeight), true);
      assert.equal(await feuille.evaluate((d) => d.getBoundingClientRect().width === innerWidth), width === 430);
      if (captures) await page.screenshot({ path: join(captures, width + 'x' + height + (sombre ? '-sombre' : '-clair') + '.png') });
      await fermer.click();
      await feuille.waitFor({ state: 'detached' });
      assert.equal(await raccourci.evaluate((b) => b === document.activeElement), true);
    }
  }

  const hid = () => commandes.filter(([nom]) => nom === '_hidC').map(([, c]) => [c._hBtS, c._hidC]);
  await raccourci.click();
  await pave.waitFor();
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(300);
  assert.deepEqual(hid().slice(-2), [[1, 1], [2, 1]]);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  assert.deepEqual(hid().slice(-2), [[1, 5], [2, 5]]);
  const cadre = await pave.boundingBox();
  const [x, y] = [Math.round(cadre.x + cadre.width / 2), Math.round(cadre.y + cadre.height / 2)];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 55, y, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  assert.deepEqual(hid().slice(-2), [[1, 4], [2, 4]]);
  await page.touchscreen.tap(x, y);
  await page.waitForTimeout(300);
  assert.deepEqual(hid().slice(-2), [[1, 6], [2, 6]]);
  const cdp = await contexte.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + 48 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
  await page.waitForTimeout(300);
  assert.deepEqual(hid().slice(-2), [[1, 2], [2, 2]]);
  const avant = hid().length;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(550);
  await page.mouse.up();
  await page.waitForTimeout(1150);
  assert.deepEqual(hid().slice(avant), [[1, 6], [2, 6]]);
  const volume = await augmenter.boundingBox();
  await page.mouse.move(volume.x + volume.width / 2, volume.y + volume.height / 2);
  const debut = hid().length;
  await page.mouse.down();
  await page.waitForTimeout(660);
  await page.mouse.up();
  const fin = hid().length;
  assert.ok(fin - debut >= 4 && hid().slice(debut).every(([, code]) => code === 8));
  await page.waitForTimeout(330);
  assert.equal(hid().length, fin);
  await feuille.getByLabel('Texte à saisir sur la TV').fill('Été 🎬');
  await feuille.getByRole('button', { name: 'Envoyer' }).click();
  await page.waitForFunction(() => document.querySelector('#telecommande-texte').value === '');
  assert.equal(commandes.filter(([nom]) => nom === '_tiC').length, 1);

  await free.click();
  assert.equal(await feuille.getByRole('button', { name: 'Menu' }).isDisabled(), true);
  assert.equal(await feuille.getByLabel('Texte à saisir sur la TV').isDisabled(), true);
  await page.waitForTimeout(270);
  await feuille.getByRole('button', { name: 'Muet' }).click();
  await page.waitForTimeout(300);
  assert.deepEqual(freebox, ['mute']);
  await fermer.click();
  await feuille.waitFor({ state: 'detached' });
  await page.evaluate(async (v) => { await (await import('/app/modules/maison/maison.js?v=' + v)).ouvrirMaison({ onglet: 'Maison' }); }, version);
  const maison = page.getByRole('dialog', { name: 'Maison', exact: true });
  await maison.getByRole('tab', { name: 'Maison' }).waitFor();
  const accesFreebox = maison.getByRole('button', { name: 'Télécommande Freebox Player' });
  await accesFreebox.waitFor();
  // L’animation d’ouverture de Maison peut encore tourner quand ses boutons sont dans le DOM.
  await page.waitForTimeout(450);
  for (const [width, height] of [[1920, 1080], [1080, 1920], [430, 932]]) {
    await page.setViewportSize({ width, height });
    for (const sombre of [false, true]) {
      await page.evaluate((mode) => document.body.classList.toggle('sombre', mode), sombre);
      assert.equal(await accesFreebox.evaluate((b) => {
        const r = b.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
      }), true);
      if (captures) await page.screenshot({ path: join(captures, 'maison-' + width + 'x' + height + (sombre ? '-sombre' : '-clair') + '.png') });
    }
  }
  await accesFreebox.click();
  await free.waitFor();
  assert.equal(await free.getAttribute('aria-pressed'), 'true');
  accepteFreebox = false;
  await feuille.getByRole('button', { name: 'Muet' }).click();
  await feuille.getByText('Ce Player n’accepte pas la télécommande réseau').waitFor();
  await free.waitFor({ state: 'detached' });
  if (captures) await page.screenshot({ path: join(captures, 'player-incompatible-430x932-sombre.png') });
  await page.evaluate(() => document.body.classList.remove('session-ouverte'));
  await feuille.waitFor({ state: 'detached' });
  await maison.getByRole('button', { name: 'Accueil', exact: true }).click();
  await maison.waitFor({ state: 'detached' });
  delete env.FREEBOX_PLAYER_ADRESSE;
  delete env.APPLETV_ADRESSE;
  await page.evaluate(async ({ v, motDePasse }) => {
    // Les accès de l’environnement sont repris dans le coffre : il faut les en retirer.
    const { api } = await import('/app/connexion.js?v=' + v);
    for (const [service, supprimer] of [['appletv', ['adresse', 'port', 'companion', 'airplay', 'raop', 'identifiant', 'identifiants', 'hote']],
      ['freebox', ['adresse-player', 'code-player']]]) {
      const r = await api('prive/acces/' + service, { method: 'POST', corps: { supprimer, motDePasse } });
      if (!r.ok) throw new Error('Retrait refusé : ' + service + ' ' + r.statut);
    }
    document.body.classList.add('session-ouverte');
    (await import('/app/telecommande.js?v=' + v)).ouvrirTelecommande();
  }, { v: version, motDePasse: compte.motDePasse });
  await feuille.getByText('Aucun appareil configuré.').waitFor();
  assert.equal(await pave.count(), 0);
  await fermer.click();
  assert.deepEqual(erreursHTTP, []);
  assert.deepEqual(incidents.filter((m) => !m.includes('422')), []);
  console.log('Recette Télécommande réussie dans les six formats et thèmes demandés.');
} finally {
  await navigateur?.close();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
