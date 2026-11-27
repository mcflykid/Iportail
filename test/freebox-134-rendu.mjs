// Recette avec Chromium et Playwright installés hors du dépôt.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { reseauSimule } from './reseau-126-fixture.mjs';

// Recette manuelle : ignorée par `npm test` (il faut un navigateur Chromium).
if (!process.env.CHROMIUM_BIN && !process.env.PLAYWRIGHT_MODULE) process.exit(0);

const { PLAYWRIGHT_MODULE, CHROMIUM_BIN } = process.env;
assert.ok(PLAYWRIGHT_MODULE && CHROMIUM_BIN, 'Indiquer Playwright et Chromium');
const { chromium } = await import(PLAYWRIGHT_MODULE);
const { viaMemoire } = await import('./maison-http-memoire.mjs');
const dossier = await mkdtemp(join(tmpdir(), 'freebox-134-'));
const captures = process.argv[2];
if (captures) await mkdir(captures, { recursive: true });
const origine = 'http://localhost:8081', publicOrigine = 'http://localhost:8080';
const env = { DEV: '1', EXIGER_2FA: '0', FREEBOX_URL: 'http://192.168.99.254', FREEBOX_APP_TOKEN: 'jeton-fictif' };
const simulation = reseauSimule();
const donnees = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
donnees.reglages.apparence = 'automatique';
donnees.reglages.apparenceAuto = { mode: 'systeme' };
donnees.reglages.aujourdhui = [];
const widgets = [
  ['freebox-debits', 'Débits', 0, 0, 4, 2],
  ['freebox-thermique', 'Températures et ventilateurs', 4, 0, 4, 2],
  ['freebox-stockage', 'Stockage et appels', 4, 2, 4, 4],
  ['freebox-appareils', 'Appareils', 0, 2, 4, 4],
];
donnees.widgets = Object.fromEntries(widgets.map(([variante, label]) =>
  [variante, { type: 'prive-serveur', label, config: { machine: 'freebox', variante } }]));
donnees.widgets.freebox = { type: 'prive-catalogue', label: 'Freebox', config: { service: 'freebox' } };
donnees.piles = {};
donnees.pages = [{ id: 'public', elements: [] }, { id: 'freebox', prive: true,
  elements: widgets.map(([id, , col, lig, w, h]) => ({ type: 'widget', id, col, lig, w, h })) }];
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(donnees));
const compte = { utilisateur: 'recette-freebox', motDePasse: randomBytes(24).toString('hex') };
const appels = [{ type: 'missed', new: true, datetime: 1750000000, name: 'Contact fictif', number: '0612345678' }];
const maintenant = Math.floor(Date.now() / 1000);
let complement = true;
const donneesBox = {
  'login/': { challenge: 'challenge-fictif' }, 'login/session/': { session_token: 'session-fictive' },
  'connection/': simulation.connexion, 'lan/browser/interfaces/': [{ name: 'pub' }], 'lan/browser/pub/': simulation.hotes,
  'lan/config/': { ip: simulation.box.ip }, 'switch/status/': simulation.portsBox,
  'call/log/': appels, 'wifi/config/': { enabled: true },
  'system/': { uptime_val: 7200, firmware_version: '4.9.1', update_available: true, temp_cpum: 48, fan_rpm: 1500 },
  'storage/disk/': [{ temperature: 38, partitions: [{ total_bytes: 1e12, free_bytes: 6e11 }] }],
  'rrd/': { data: [600, 250, 60].map((delta) => ({ time: maintenant - delta, rate_down: 1_000_000, rate_up: 100_000 })) },
  'wifi/ap/': [{ id: 0, config: { band: '5g' } }, { id: 1, config: { band: '6g' } }],
  'wifi/ap/0/stations/': [{ ...simulation.stations[1], hostname: 'Tablette', signal: -52 }],
  'wifi/ap/1/stations/': [],
  'connection/ftth/': { sfp_present: true, sfp_has_signal: false, sfp_pwr_rx: -1810, sfp_pwr_tx: 181 },
  'dhcp/config/': { enabled: true, ip_range_start: '192.168.99.10', ip_range_end: '192.168.99.50' },
  'fw/redir/': [{ enabled: true, ip_proto: 'tcp', wan_port_start: 443, lan_ip: '192.168.99.10', lan_port: 443 }],
  player: [{ id: 1, api_version: '6.0' }],
  'player/1/api/v6/status/': { power_state: 'running', foreground_app: { package: 'fr.freebox.tv' }, volume: 36 },
};
const sources = creerSourcesPrivees({ env, appelerHttp: async (url, options) => {
  assert.equal(url.origin, env.FREEBOX_URL);
  assert.equal(options.redirect, 'manual');
  const chemin = url.pathname.slice('/api/v8/'.length);
  if (chemin !== 'login/session/') assert.equal(options.method, 'GET');
  if (chemin === 'home/nodes') return Response.json({ success: false, error_code: 'insufficient_rights' }, { status: 403 });
  if (url.pathname === '/api_version') return Response.json({ device_type: 'FreeboxServer7,1' });
  const resultat = donneesBox[chemin];
  return Response.json({ success: resultat != null, result: resultat });
} });
const lireFreebox = sources.lireFreeboxNative;
sources.lireFreeboxNative = (cle) => complement || cle !== 'resume' ? lireFreebox(cle) : {};
let code;
const app = creerApplication({ env, sourcesPrivees: sources, dossierDonnees: dossier, journal(message) {
  code ??= /Code d'installation .* : ([A-Z0-9-]+)$/.exec(message)?.[1];
} });
try {
  assert.ok((await app.auth.installer(code, compte.motDePasse, compte.utilisateur)).ok);
  for (const [width, height] of [[1920, 1080], [1080, 1920], [430, 932]]) {
    for (const colorScheme of ['light', 'dark']) {
      const nom = width + 'x' + height + '-' + colorScheme;
      const navigateur = await chromium.launch({ executablePath: CHROMIUM_BIN, args: ['--single-process', '--no-zygote'] });
      try {
        const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme,
          reducedMotion: 'reduce', hasTouch: width === 430 });
        const page = await contexte.newPage();
        page.setDefaultTimeout(7000);
        const erreurs = [], echecs = [];
        page.on('pageerror', (e) => erreurs.push(e.message));
        page.on('console', (m) => {
          if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) erreurs.push(m.text());
        });
        page.on('requestfailed', (r) => echecs.push(new URL(r.url()).pathname + ' ' + r.failure()?.errorText));
        await page.route('**/*', async (route) => {
          const req = route.request(), url = new URL(req.url());
          if (![origine, publicOrigine].includes(url.origin)) return route.abort();
          const rep = await viaMemoire(url.port === '8080' ? app.publique : app.admin, url.pathname + url.search, {
            method: req.method(), headers: { ...await req.allHeaders(), host: url.host }, body: req.postData(),
          });
          const headers = Object.entries(rep.entetes).filter(([n]) => !['connection', 'transfer-encoding', 'content-length'].includes(n))
            .flatMap(([n, v]) => [v].flat().map((valeur) => [n, String(valeur)]));
          await route.fulfill({ status: rep.statut, headers: Object.fromEntries(headers), body: rep.corps });
        });
        async function capturer(suffixe) {
          if (!captures) return;
          await page.evaluate(async () => {
            await document.fonts.ready;
            await Promise.allSettled(document.getAnimations().filter((a) => a.effect.getComputedTiming().endTime < 1000)
              .map((a) => a.finished));
          });
          await page.screenshot({ path: join(captures, nom + '-' + suffixe + '.png') });
        }
        await page.goto(publicOrigine);
        for (const chemin of ['freebox/details', 'freebox/droits', 'serveur/freebox']) {
          assert.equal(await page.evaluate(async (p) => (await fetch('/admin/api/prive/' + p)).status, chemin), 404);
        }
        await page.goto(origine);
        assert.equal(await page.evaluate(async () => (await fetch('/admin/api/prive/freebox/details')).status), 401);
        assert.equal(await page.evaluate(async (c) => (await fetch('/admin/api/connexion', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c),
        })).status, compte), 200);
        await page.evaluate(() => sessionStorage.setItem('nexus-privees', '1'));
        await page.goto(origine);
        await page.locator('body.session-ouverte').waitFor();
        assert.equal(await page.locator('body').evaluate((b) => b.classList.contains('sombre')), colorScheme === 'dark');
        await page.locator('#points button.point:not(.nouvelle)').nth(1).click();
        for (const [variante, contenu] of [['freebox-debits', 'Fibre'], ['freebox-thermique', '4.9.1'],
          ['freebox-stockage', 'Manqué · C. F. · •••• 78'], ['freebox-appareils', 'Wi-Fi 6 GHz · borne 2']]) {
          const carte = page.locator('.serveur-variante[data-variante="' + variante + '"]');
          await carte.getByText(contenu, { exact: true }).waitFor();
          assert.doesNotMatch(await carte.textContent(), /0612345678|Contact fictif|203\.0\.113|192\.168\.99/);
          assert.equal(await carte.locator('.serveur-corps').evaluate((n) => n.scrollWidth <= n.clientWidth + 1), true);
        }
        await capturer('widgets');
        const appareils = page.locator('.serveur-variante[data-variante="freebox-appareils"]');
        await appareils.getByText('Allumé', { exact: true }).scrollIntoViewIfNeeded();
        assert.equal(await appareils.getByText('fr.freebox.tv', { exact: true }).count(), 1);
        assert.equal(await appareils.getByText('Port 1', { exact: true }).count(), 1);
        assert.deepEqual(await page.evaluate(async () => {
          const r = await fetch('/admin/api/prive/freebox/droits');
          return [r.status, r.headers.get('Cache-Control'), await r.json()];
        }), [200, 'no-store', { droits: ['home'] }]);
        const dock = page.locator('#dock [data-systeme="reglages"]');
        if (width === 430) await dock.tap();
        else { await dock.focus(); await page.keyboard.press('Enter'); }
        await page.locator('#ios-groupes [data-destination="reseau"]').click();
        await page.locator('.ios-reseau-colonne[data-segment="wifi"] .ios-reseau-appareil').first().waitFor();
        assert.match(await page.locator('.ios-reseau-resultats').textContent(), /Port 1.*1000 Mbit\/s.*En ligne/);
        await capturer('reseau');
        await page.getByRole('button', { name: 'Fiche Freebox' }).click();
        await page.locator('.ios-freebox-details').getByText('Contact fictif · 0612345678', { exact: true }).waitFor();
        assert.match(await page.locator('.ios-freebox-details').textContent(), /DHCP.*192\.168\.99\.50.*Redirections de ports.*TCP 443/);
        assert.equal(await page.locator('#reglages .ios-detail-contenu').evaluate((n) => n.scrollWidth <= n.clientWidth + 1), true);
        await capturer('details');
        if (width !== 1920) await page.locator('#reglages .ios-retour.sous').click();
        if (width === 430) await page.locator('#reglages .ios-retour').last().click();
        await page.locator('#ios-groupes [data-destination="conteneurs"]').click();
        await page.locator('#reglages [data-destination="conteneur-freebox"]').click();
        await page.getByText('Droit à accorder', { exact: true }).waitFor();
        await capturer('droits');
        if (width === 1920 && colorScheme === 'light') {
          complement = false;
          await page.reload();
          await page.locator('body.session-ouverte').waitFor();
          await page.locator('#points button.point:not(.nouvelle)').nth(1).click();
          const debits = page.locator('.serveur-variante[data-variante="freebox-debits"]');
          await debits.getByText('Débit ↓', { exact: true }).waitFor();
          assert.equal(await debits.getByText('Fibre', { exact: true }).count(), 0);
          complement = true;
          await page.route('**/admin/api/prive/freebox/details', (route) => route.fulfill({ status: 503, json: {} }));
          await dock.click();
          await page.locator('#ios-groupes [data-destination="reseau"]').click();
          await page.getByRole('button', { name: 'Fiche Freebox' }).click();
          await page.getByText('Relevés Freebox indisponibles.').waitFor();
          await page.unroute('**/admin/api/prive/freebox/details');
          await page.getByRole('button', { name: 'Réessayer' }).click();
          await page.locator('.ios-freebox-details').getByText('DHCP', { exact: true }).waitFor();
        }
        assert.deepEqual(erreurs, []);
        assert.deepEqual(echecs, []);
        console.log(nom + ' · widgets, arbre, détails, droits');
      } finally { await navigateur.close(); }
    }
  }
} finally {
  await app.supervision.arreter();
  await rm(dossier, { recursive: true, force: true });
}
