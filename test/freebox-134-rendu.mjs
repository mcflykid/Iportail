// Recette avec Chromium et Playwright installés hors du dépôt.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { cablageSimule } from './reseau-126-fixture.mjs';
import { exigerNavigateur, argumentsChromium } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { chromium: CHROMIUM, playwright: PLAYWRIGHT } = await exigerNavigateur('Freebox 134', { chromium: true, playwright: true });

const { chromium } = PLAYWRIGHT;
const CHROMIUM_BIN = CHROMIUM;
const { viaMemoire } = await import('./maison-http-memoire.mjs');
const dossier = await mkdtemp(join(tmpdir(), 'freebox-134-'));
const captures = process.argv[2];
if (captures) await mkdir(captures, { recursive: true });
const origine = 'http://localhost:8081', publicOrigine = 'http://localhost:8080';
const env = { DEV: '1', EXIGER_2FA: '0', FREEBOX_URL: 'http://192.168.99.254', FREEBOX_APP_TOKEN: 'jeton-fictif',
  NETGEAR_PORT_AMONT_FREEBOX: '4', RESEAU_FILAIRES_VIA_NETGEAR: '1',
  SYNOLOGY_URL: 'https://192.168.99.61:5001', SYNOLOGY_USERNAME: 'compte-fictif', SYNOLOGY_PASSWORD: 'mot-de-passe-fictif' };
const simulation = cablageSimule();
const donnees = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
donnees.reglages.apparence = 'automatique';
donnees.reglages.apparenceAuto = { mode: 'systeme' };
donnees.reglages.fond = { mode: 'couleur', couleur: '#25354a' };
donnees.reglages.aujourdhui = [];
const widgets = [
  ['freebox-debits', 'Débits', 0, 0, 4, 2],
  ['freebox-thermique', 'Températures et ventilateurs', 4, 0, 4, 2],
  ['freebox-stockage', 'Stockage et appels', 4, 2, 4, 4],
  ['freebox-appareils', 'Appareils', 0, 2, 4, 4],
];
donnees.widgets = Object.fromEntries(widgets.map(([variante, label]) =>
  [variante, { type: 'prive-appareil', label, config: { appareil: 'freebox', variante } }]));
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
  'wifi/ap/0/stations/': [{ ...simulation.stations[0], hostname: 'Tablette', signal: -52 }],
  'wifi/ap/1/stations/': [],
  'connection/ftth/': { sfp_present: true, sfp_has_signal: false, sfp_pwr_rx: -1810, sfp_pwr_tx: 181 },
  'dhcp/config/': { enabled: true, ip_range_start: '192.168.99.10', ip_range_end: '192.168.99.50' },
  'fw/redir/': [{ enabled: true, ip_proto: 'tcp', wan_port_start: 443, lan_ip: '192.168.99.10', lan_port: 443 }],
  player: [{ id: 1, api_version: '6.0' }],
  'player/1/api/v6/status/': { power_state: 'running', foreground_app: { package: 'fr.freebox.tv' }, volume: 36 },
};
const sources = creerSourcesPrivees({ env, appelerHttp: async (url, options) => {
  if (url.origin === env.SYNOLOGY_URL) {
    if (url.pathname === '/webapi/auth.cgi') return Response.json({ success: true, data: { sid: 'sid-fictif' } });
    if (url.searchParams.get('api') === 'SYNO.DSM.Network') return Response.json({ success: true, data: { interfaces:
      simulation.interfacesNas.map(i => ({ id: i.identifiant, mac: i.mac, ip: [{ address: i.ip }] })) } });
    return new Response(null, { status: 404 });
  }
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
      const navigateur = await chromium.launch({ executablePath: CHROMIUM_BIN, args: argumentsChromium() });
      try {
        const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme,
          reducedMotion: 'reduce', hasTouch: width === 430 });
        const page = await contexte.newPage();
        page.setDefaultTimeout(7000);
        const erreurs = [], echecs = [], iconesAnnulees = new Set();
        const serveurPour = url => url.origin === publicOrigine ? app.publique : app.admin;
        page.on('pageerror', (e) => erreurs.push(e.message));
        page.on('console', (m) => {
          if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) erreurs.push(m.text());
        });
        page.on('requestfailed', (r) => {
          const url = new URL(r.url()), chemin = url.pathname;
          const erreur = r.failure()?.errorText;
          // Un changement de page peut annuler une lecture répétée. Les mêmes routes sont contrôlées
          // explicitement plus bas sur l’écran qui les utilise.
          if (erreur === 'net::ERR_ABORTED' && /^\/admin\/api\/prive\/(?:freebox\/(?:details|droits)|serveur\/freebox)$/.test(chemin)) return;
          // La navigation ou le remplacement de l’accueil public peut annuler le chargement d’une icône.
          // Vérifier ces mêmes ressources hors de la navigation, sur le port où elles ont été demandées.
          if (erreur === 'net::ERR_ABORTED' && r.resourceType() === 'image' && [origine, publicOrigine].includes(url.origin)
              && /^\/assets\/icons-v2\/(?:apps|systeme)\/[a-z0-9-]+-180\.png$/.test(chemin)) {
            iconesAnnulees.add(url.href);
            return;
          }
          echecs.push(chemin + ' ' + erreur);
        });
        await page.route('**/*', async (route) => {
          const req = route.request(), url = new URL(req.url());
          if (![origine, publicOrigine].includes(url.origin)) return route.abort();
          const rep = await viaMemoire(serveurPour(url), url.pathname + url.search, {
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
        async function defilerDansLaVue(carte) {
          for (let tentative = 0; tentative < 4; tentative++) {
            try {
              await carte.scrollIntoViewIfNeeded();
              await carte.waitFor({ state: 'visible' });
              return;
            } catch (erreur) {
              if (!/not attached to the DOM|not stable/i.test(erreur.message) || tentative === 3) throw erreur;
              await page.waitForTimeout(100);
            }
          }
        }
        await page.goto(publicOrigine);
        for (const chemin of ['freebox/details', 'freebox/droits', 'serveur/freebox']) {
          assert.equal(await page.evaluate(async (p) => (await fetch('/admin/api/prive/' + p)).status, chemin), 404);
        }
        await page.goto(origine);
        assert.equal(await page.evaluate(async () => (await fetch('/admin/api/prive/freebox/details')).status), 401);
        // La connexion elle-même est couverte par les tests d’authentification.
        await contexte.addCookies([{ name: app.auth.nomCookie, value: app.auth.creerSession().jeton, url: origine }]);
        await page.evaluate(() => sessionStorage.setItem('nexus-privees', '1'));
        await page.goto(origine);
        await page.locator('body.session-ouverte').waitFor().catch(e => {
          throw new Error([e.message, ...erreurs, ...echecs].join('\n'));
        });
        assert.equal(await page.locator('body').evaluate((b) => b.classList.contains('sombre')), colorScheme === 'dark');
        await page.locator('#points button.point:not(.nouvelle)').nth(1).click();
        assert.deepEqual(await page.evaluate(async () => Promise.all(['serveur/freebox', 'freebox/details'].map(async chemin =>
          (await fetch('/admin/api/prive/' + chemin)).status))), [200, 200]);
        for (const [variante, contenu] of [['freebox-debits', 'Fibre : signal coupé'], ['freebox-thermique', 'Températures'],
          ['freebox-stockage', 'Appels récents'], ['freebox-appareils', 'Wi-Fi 6 GHz · borne 2']]) {
          const carte = page.locator('.serveur-variante[data-variante="' + variante + '"]');
          await defilerDansLaVue(carte);
          await carte.getByText(contenu, { exact: true }).waitFor();
          if (variante === 'freebox-debits') assert.equal(await carte.locator('.viz-duo .viz-courbe').count(), 2);
          assert.doesNotMatch(await carte.textContent(), /0612345678|Contact fictif|203\.0\.113|192\.168\.99/);
          assert.equal(await carte.locator('.serveur-corps').evaluate((n) => n.scrollWidth <= n.clientWidth + 1), true);
        }
        const stockage = page.locator('.serveur-variante[data-variante="freebox-stockage"]');
        const ligneAppel = stockage.locator('.serveur-bloc').filter({ hasText: 'Appels récents' })
          .locator('.serveur-mesures > div').filter({ hasText: /Manqué · C\. F\. · •••• 78/ });
        await ligneAppel.waitFor({ state: 'visible' });
        assert.match(await ligneAppel.locator('dd').innerText(), /Manqué · C\. F\. · •••• 78/);
        assert.doesNotMatch(await ligneAppel.innerText(), /0612345678|Contact fictif/);
        await capturer('widgets');
        const appareils = page.locator('.serveur-variante[data-variante="freebox-appareils"]');
        const nbAppareils = simulation.hotes.length - 1;
        const enLigne = appareils.locator('.serveur-bloc').filter({ hasText: 'En ligne' }).first();
        await enLigne.getByText(String(nbAppareils), { exact: true }).waitFor();
        await appareils.getByText('Allumé', { exact: true }).waitFor({ state: 'visible' });
        assert.equal(await appareils.getByText('fr.freebox.tv', { exact: true }).count(), 1);
        assert.deepEqual(await appareils.getByText(/^Port \d$/).allTextContents(), ['Port 1', 'Port 2', 'Port 3', 'Port 4']);
        assert.deepEqual(await page.evaluate(async () => {
          const r = await fetch('/admin/api/prive/freebox/droits');
          return [r.status, r.headers.get('Cache-Control'), await r.json()];
        }), [200, 'no-store', { droits: ['home'] }]);
        const dock = page.locator('#dock [data-systeme="reglages"]');
        // La rubrique Réseau n’est plus dans Réglages : elle s’ouvre dans l’app Freebox (carte du réseau).
        await page.evaluate(() => dispatchEvent(new CustomEvent('ouvrir-freebox-reseau')));
        const fenetre = page.locator('.freebox-fenetre[open]');
        await fenetre.locator('.fbr-colonne[data-segment="wifi"] .fbr-appareil').first().waitFor();   // la liste est la présentation par défaut
        assert.equal(await fenetre.evaluate(n => getComputedStyle(n).getPropertyValue('--fb-accent').trim()),
          colorScheme === 'dark' ? '#ffabb1' : '#9b3d41');
        const presentation = fenetre.getByRole('group', { name: 'Présentation du réseau' });
        const carteMode = presentation.getByRole('button', { name: 'Carte', exact: true });
        const listeMode = presentation.getByRole('button', { name: 'Liste', exact: true });
        assert.equal(await presentation.evaluate(n => getComputedStyle(n).display), 'grid');
        const cible = await listeMode.evaluate(n => [n.offsetWidth, n.offsetHeight]);
        assert.ok(cible.every(v => v >= 44), 'cible Carte / Liste : ' + cible.join(' × ') + ' px');
        if (width === 430) await listeMode.tap();
        else await listeMode.press('Enter');
        assert.equal(await listeMode.getAttribute('aria-pressed'), 'true');
        await fenetre.locator('.fbr-colonnes').waitFor();
        await capturer('reseau-liste');
        await carteMode.click();
        assert.equal(await carteMode.getAttribute('aria-pressed'), 'true');
        assert.match(await page.locator('.fbr-carte').textContent(), /Port 1.*1000 Mbit\/s/);
        await capturer('reseau');
        const rubrique = async (nom) => {
          const menu = page.getByRole('combobox', { name: 'Rubrique Freebox' });
          if (await menu.isVisible()) await menu.selectOption(nom);
          else await page.getByRole('tablist', { name: 'Sections Freebox' }).getByRole('tab', { name: nom }).click();
        };
        await rubrique('Aperçu');   // l’Aperçu ouvre ses détails par des rangées, avec un retour nommé
        await fenetre.getByRole('button', { name: /Tous les détails/ }).click();
        assert.equal(await page.locator('.freebox-retour').evaluate(n => n === document.activeElement), true);
        await capturer('apercu-details');
        await rubrique('Appareils');   // ancienne rubrique « Réseau »
        const carte = page.locator('.fbr-carte');
        const ethernet = carte.locator('[data-segment="ethernet"]').filter({ hasText: 'Ethernet Freebox' });
        assert.match(await ethernet.textContent(), /Ports 2 \+ 3 \(agrégation\)/);
        assert.equal(await carte.getByRole('button', { name: /Stockage Atlas/ }).count(), 1);
        assert.equal(await carte.getByRole('button', { name: /Interface Atlas/ }).count(), 0);
        assert.doesNotMatch(await ethernet.textContent(), /Port 9/);
        const brancheSwitch = ethernet.locator('[data-noeud="switch"]');
        assert.match(await brancheSwitch.textContent(), /Poste Indigo/);
        assert.match(await brancheSwitch.textContent(), /Console Ocre/);
        if (width === 430) {
          await brancheSwitch.getByRole('button', { name: /Console Ocre/ }).scrollIntoViewIfNeeded();
          await capturer('reseau-switch');
        }
        assert.equal(await page.locator('.freebox-reseau-zone').evaluate(n => n.scrollWidth <= n.clientWidth + 1), true);
        const nas = carte.getByRole('button', { name: /Stockage Atlas/ });
        if (width === 430) await nas.tap();
        else await nas.press('Enter');
        assert.match(await page.locator('.fbr-fiche').textContent(), /Ports 2 \+ 3 \(agrégation\)/);
        assert.equal(await page.locator('.fbr-retour').evaluate(n => n === document.activeElement), true);
        await page.locator('.fbr-retour').press('Enter');
        assert.equal(await nas.evaluate(n => n === document.activeElement), true);
        await carte.getByRole('button', { name: 'Fiche Freebox' }).click();
        await page.locator('.fbr-fiche').waitFor();
        await capturer('details');
        await page.evaluate(() => document.querySelector('.freebox-fenetre[open]').close());
        if (width === 430) await dock.tap();
        else { await dock.focus(); await page.keyboard.press('Enter'); }
        assert.equal(await page.locator('#ios-groupes [data-destination="reseau"]').count(), 0);
        // Depuis #834, la Freebox est un appareil : absente de Conteneurs, sa fiche s’ouvre depuis Appareils et services.
        await page.locator('#ios-groupes [data-destination="conteneurs"]').click();
        await page.locator('#reglages .reg-conteneurs').waitFor();
        assert.equal(await page.locator('#reglages [data-destination$="-freebox"]').count(), 0);
        // Sur téléphone, la liste des rubriques est masquée tant qu’une rubrique est ouverte.
        const retourRubriques = page.locator('#reglages .ios-retour');
        if (await retourRubriques.isVisible()) await retourRubriques.click();
        await page.locator('#ios-groupes [data-destination="appareils"]').click();
        await page.locator('#reglages [data-destination="conteneur-freebox"]').click();
        await page.getByText('Droit à accorder', { exact: true }).waitFor();
        await page.getByText('Port Freebox du switch Netgear', { exact: true }).click();
        await page.getByRole('combobox', { name: 'Port Freebox du switch Netgear' }).waitFor();
        await page.getByRole('button', { name: 'Annuler', exact: true }).click();
        await capturer('droits');
        if (width === 1920 && colorScheme === 'light') {
          complement = false;
          await page.reload();
          await page.locator('body.session-ouverte').waitFor();
          await page.locator('#points button.point:not(.nouvelle)').nth(1).click();
          const debits = page.locator('.serveur-variante[data-variante="freebox-debits"]');
          await debits.getByText('↓ Descendant', { exact: true }).waitFor();
          assert.equal(await debits.getByText('Fibre', { exact: true }).count(), 0);
          complement = true;
        }
        for (const adresse of iconesAnnulees) {
          const url = new URL(adresse);
          const rep = await viaMemoire(serveurPour(url), url.pathname + url.search, { headers: { host: url.host } });
          assert.equal(rep.statut, 200, nom + ' · ' + url.pathname);
          assert.equal(rep.entetes['content-type'], 'image/png', url.pathname);
          assert.equal(rep.corps.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', url.pathname);
        }
        assert.deepEqual(erreurs, []);
        assert.deepEqual(echecs, []);
        console.log(nom + ' · widgets, arbre, détails, droits');
      } finally { await navigateur.close(); }
    }
  }
} finally {
  await app.supervision.arreter();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
