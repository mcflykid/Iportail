// Recette avec Playwright et ses navigateurs installés hors du dépôt.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { creerSourcesPrivees } from '../../../server/prive/sources/index.js';
import { reseauSimule } from '../../../test/reseau-126-fixture.mjs';
import { exigerNavigateur, argumentsChromium } from '../../../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Réseau Freebox', { playwright: true });

const { CHROMIUM_BIN } = process.env;
const playwright = PLAYWRIGHT;
const moteur = process.env.PLAYWRIGHT_ENGINE || 'chromium';
const moteurNavigateur = (playwright.default ?? playwright)[moteur];
const dossier = await mkdtemp(join(tmpdir(), 'freebox-reseau-'));
const captures = process.argv[2];
if (captures) await mkdir(captures, { recursive: true });
const env = { DEV: '1', EXIGER_2FA: '0', FREEBOX_URL: 'http://192.168.99.254', FREEBOX_APP_TOKEN: 'jeton-fictif',
  NETGEAR_PORT_AMONT_FREEBOX: '2' };
const simulation = reseauSimule();
const netgear = simulation.hotes.find(h => h.primary_name === 'Netgear GS308E');
for (const p of simulation.portsBox) p.mac_list = p.mac_list?.filter(({ mac }) => mac !== netgear.l2ident.id);
Object.assign(simulation.hotes.find(h => h.primary_name === 'Xbox Series S'), { active: true, switch_name: 'Netgear' });
Object.assign(simulation.hotes.find(h => h.primary_name === 'Lampe AiDot'), { active: true, unavailable: false, access: 'wifi' });
const donnees = JSON.parse(await readFile(new URL('../../../test/exemples/catalogue.json', import.meta.url), 'utf8'));
donnees.reglages.apparence = 'automatique';
donnees.reglages.apparenceAuto = { mode: 'systeme' };
donnees.reglages.aujourdhui = [];
// Scénarios (anciennes dispositions fictives) : « dock » (Réseau seul dans le Dock), « page » (Réseau seul sur une page),
// « deux » (Réseau dans le Dock et Freebox sur une page : on garde l’emplacement Freebox existant).
const scenario = ['dock', 'page', 'deux'].includes(process.argv[3]) ? process.argv[3] : 'page';
const element = (id, col) => ({ type: 'systeme', id, col, lig: 0, w: 1, h: 1 });
donnees.widgets = {};
donnees.piles = {};
donnees.apps.reseau = { label: 'Réseau', href: 'https://reseau.example.org/', icone: '/assets/icons/plex.png' };
donnees.apps['outils-reseau'] = { label: 'Réseau', href: 'https://outils.example.org/', icone: '/assets/icons/plex.png', bibliothequePublique: true };
donnees.apps['outil-prive'] = { label: 'Outil privé', href: 'https://prive.example.org/', icone: '/assets/icons/plex.png' };
donnees.reglages.dock = { ...donnees.reglages.dock, recentes: true };
donnees.dock = ['plex', ...(scenario === 'page' ? [] : ['reseau']), 'reglages'];
const elementsPrives = { dock: [element('synology', 1)], page: [element('reseau', 0), element('synology', 1)],
  deux: [element('freebox', 0), element('synology', 1)] }[scenario];
elementsPrives.push({ ...element('outil-prive', 2), type: 'app' });
donnees.pages = [{ id: 'public', elements: [] }, { id: 'ancienne', prive: true, elements: elementsPrives }];
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(donnees));
const compte = { utilisateur: 'recette-reseau', motDePasse: randomBytes(24).toString('hex') };
const appels = [{ type: 'missed', new: true, datetime: 1750000000, name: 'Contact fictif', number: '0612345678' }];
const maintenant = Math.floor(Date.now() / 1000);
const complement = true;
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
  await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  for (const [width, height] of [[1920, 1080], [1080, 1920], [430, 932]]) {
    for (const colorScheme of ['light', 'dark']) {
      const nom = moteur + '-' + scenario + '-' + width + 'x' + height + '-' + colorScheme;
      const navigateur = await moteurNavigateur.launch(moteur === 'chromium' && CHROMIUM_BIN
        ? { executablePath: CHROMIUM_BIN, args: argumentsChromium() } : {});
      try {
        const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce', hasTouch: width !== 1920 });
        const page = await contexte.newPage();
        page.setDefaultTimeout(7000);
        const erreurs = [];
        let captureEnCours = false;
        page.on('pageerror', (e) => erreurs.push(e.message));
        page.on('console', (m) => {
          if (m.type() !== 'error' || m.text().startsWith('Failed to load resource')) return;
          // La feuille temporaire injectée par Playwright pour les captures déclenche cet avertissement dans WebKit.
          if (captureEnCours && moteur === 'webkit' && m.text().startsWith('Refused to apply a stylesheet because its hash')) return;
          erreurs.push(m.text());
        });
        await page.route('**/*', (route) => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
        const capturer = async (suffixe) => {
          if (!captures) return;
          await page.evaluate(async () => { await document.fonts.ready; });
          captureEnCours = true;
          try { await page.screenshot({ path: join(captures, nom + '-' + suffixe + '.png') }); }
          finally { captureEnCours = false; }
        };
        const presenterCarte = () => page.getByRole('button', { name: 'Carte', exact: true }).click();
        const ouvrirBibliotheque = page.locator('#dock .bibliotheque-bouton');
        const biblio = page.locator('.bibliotheque');
        const raccourciRetire = biblio.locator('[data-systeme="reseau"], [data-biblio-app="reseau"], [data-app-bibliotheque="reseau"]');
        const raccourciPerso = biblio.locator('[data-biblio-app="outils-reseau"]');
        async function verifierBibliotheque(edition = false) {
          await ouvrirBibliotheque.press('Enter');
          await page.locator('.bibliotheque-active').waitFor();
          assert.equal(await raccourciRetire.count(), 0, 'raccourci historique absent des catégories');
          await biblio.getByRole('button', { name: 'Autres', exact: true }).click();
          await biblio.locator('.biblio-ouverte').waitFor();
          assert.equal(await raccourciRetire.count(), 0, 'raccourci historique absent de la catégorie dépliée');
          await page.keyboard.press('Escape');
          assert.equal(await biblio.getByRole('button', { name: 'Autres', exact: true }).evaluate(n => n === document.activeElement), true);
          const champ = biblio.getByRole('searchbox', { name: 'Rechercher une app' });
          await champ.focus();
          assert.equal(await raccourciRetire.count(), 0, 'raccourci historique absent de la liste alphabétique');
          assert.equal(await biblio.locator('.biblio-alphabetique').count(), 1);
          assert.equal(await biblio.locator('[data-biblio-app="systeme:freebox"]').count(), 1, 'une seule entrée Freebox dans la liste complète');
          await champ.fill('réseau');
          assert.equal(await raccourciRetire.count(), 0, 'raccourci historique absent des résultats');
          assert.equal(await raccourciPerso.count(), 1, 'l’app personnalisée homonyme est conservée');
          if (edition) assert.equal(await raccourciPerso.getAttribute('aria-label'), 'Placer Réseau');
          await capturer(edition ? 'bibliotheque-ajouter' : 'bibliotheque');
          if (!edition) await raccourciPerso.evaluate(n => {
            n.addEventListener('click', e => e.preventDefault(), { once: true });
            // Garder l’ouverture dans cette page fictive sans lancer l’animation d’un nouvel onglet.
            n.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
          });
          await page.keyboard.press('Escape');
          await page.locator('.bibliotheque-active').waitFor({ state: 'detached' });
          assert.equal(await ouvrirBibliotheque.evaluate(n => n === document.activeElement), true, 'le focus revient au bouton du Dock');
        }
        // Sans session : ni app Freebox ni route Réseau.
        await page.goto(origine);
        assert.equal(await page.evaluate(async () => (await fetch('/admin/api/prive/reseau')).status), 401);
        assert.equal(await page.evaluate(async () => (await fetch('/app/modules/freebox/reseau.js')).status), 401);
        assert.equal(await page.locator('#pages [data-systeme="freebox"], #pages [data-systeme="reseau"]').count(), 0, 'rien de privé sans session sur l’accueil');
        assert.equal(await biblio.locator('[data-biblio-app="outil-prive"]').count(), 0, 'app privée masquée sans session');
        // Le cookie de session est posé directement : la connexion elle-même est testée ailleurs (deconnexion-reglages, securite).
        await contexte.addCookies([{ name: app.auth.nomCookie, value: app.auth.creerSession().jeton, url: origine }]);
        await page.evaluate(() => sessionStorage.setItem('nexus-privees', '1'));
        await page.evaluate(() => localStorage.setItem('nexus-apps-recentes', '["reseau","outils-reseau"]'));
        await page.goto(origine);
        await page.locator('body.session-ouverte').waitFor();
        // Dock : une seule icône Freebox, jamais d’icône Réseau.
        assert.equal(await page.locator('#dock [data-systeme="freebox"]').count(), scenario === 'dock' ? 1 : 0, 'icône Freebox du Dock');
        assert.equal(await page.locator('#dock [data-systeme="reseau"], #dock [data-dock="reseau"]').count(), 0);
        if (scenario === 'dock') assert.equal(await page.locator('#dock [data-dock="freebox"]').getAttribute('data-rubrique-freebox'), 'Réseau');
        // Accueil privé : même règle.
        await page.locator('#points button.point:not(.nouvelle)').nth(1).click();
        assert.equal(await page.locator('#pages .page:not(.bibliotheque) [data-systeme="freebox"]').count(), scenario === 'dock' ? 0 : 1, 'icône Freebox de l’accueil');
        assert.equal(await page.locator('#pages [data-systeme="freebox"]').count() + await page.locator('#dock [data-systeme="freebox"]').count(), 2, 'Freebox : un emplacement + la Bibliothèque, jamais de doublon');
        const dansBiblio = await page.locator('#pages .bibliotheque [data-systeme="freebox"]').count();
        assert.equal(dansBiblio, 1, 'une seule icône Freebox dans la Bibliothèque');
        assert.equal(await page.locator('#pages [data-systeme="reseau"]').count(), 0, 'aucune icône Réseau (accueil et Bibliothèque)');
        assert.equal(await page.locator('#pages [data-systeme="synology"]').count(), 1, 'les autres emplacements restent');
        await capturer('accueil');
        // Les anciennes ouvertures sont effacées à la connexion. Seul un usage de la session peut alimenter le Dock.
        assert.equal(await page.evaluate(() => localStorage.getItem('nexus-apps-recentes')), null);
        assert.equal(await page.locator('.dock-apps-recentes [aria-label="Réseau"]').count(), 0);
        // Recherche.
        await page.evaluate(() => document.activeElement?.blur?.());
        await page.keyboard.press('/');
        await page.getByRole('combobox', { name: 'Rechercher dans le portail' }).fill('réseau');
        const resultatReseau = page.locator('.recherche-resultats .recherche-action').filter({ hasText: 'Freebox › Réseau' }).first();
        await resultatReseau.waitFor();
        await capturer('recherche');
        await resultatReseau.click();
        await page.locator('.freebox-fenetre[open]').waitFor();
        await page.locator('.fbr-carte-liste').waitFor();   // la liste d’abord, la carte à un toucher
        await presenterCarte();
        await page.locator('.fbr-branche[data-segment="wifi"] .fbr-appareil').first().waitFor();
        assert.equal(await page.locator('#freebox-tab-1').getAttribute('aria-selected'), 'true', 'la rubrique Réseau est sélectionnée');
        await page.evaluate(() => document.querySelector('.freebox-fenetre[open]').close());
        await verifierBibliotheque();
        assert.equal(await page.locator('.dock-apps-recentes [aria-label="Réseau"]').count(), 1, 'seul le raccourci personnalisé reste dans les récentes');
        const fichier = join(dossier, 'disposition.json');
        const avantEdition = await readFile(fichier, 'utf8');
        await page.locator('#cadenas').click();
        await page.locator('body.edition').waitFor();
        await verifierBibliotheque(true);
        await page.getByRole('button', { name: 'Terminer', exact: true }).click();
        await page.locator('body.edition').waitFor({ state: 'detached' });
        assert.equal(await readFile(fichier, 'utf8'), avantEdition, 'la projection ne modifie pas la disposition enregistrée');
        await page.locator('#points button.point:not(.nouvelle)').nth(1).click();
        // Raccourci du Dock → rubrique Réseau pour l’ancien placement, Aperçu sinon.
        const tuile = scenario === 'dock' ? page.locator('#dock [data-dock="freebox"]') : page.locator('#pages .page:not(.bibliotheque) [data-systeme="freebox"]');
        await tuile.click();
        await page.locator('.freebox-fenetre[open]').waitFor();
        await page.locator('.fbr-resume, .freebox-apercu').first().waitFor();
        assert.equal(await page.locator('.fbr').count(), scenario === 'deux' ? 0 : 1, 'rubrique Réseau ouverte seulement pour l’ancien raccourci Réseau');
        if (scenario === 'deux') {
          await page.locator('#freebox-tab-1').click();
          await page.locator('.fbr-resume').waitFor();
        }
        assert.match(await page.locator('.fbr-resume').textContent(), /En ligne.*Hors ligne.*Nouveaux/);
        await presenterCarte();
        assert.equal(await page.locator('.freebox-reseau-zone').evaluate((n) => n.scrollWidth <= n.clientWidth + 1), true, 'pas de débordement');
        const ethernet = page.locator('.fbr-branche[data-segment="ethernet"]').filter({ hasText: 'Ethernet Freebox' });
        const portAmont = ethernet.locator('[data-noeud="port"]').filter({ has: page.locator('.fbr-port > strong').getByText('Port 2', { exact: true }) });
        const switchConfigure = portAmont.locator('[data-noeud="switch"]');
        assert.match(await switchConfigure.locator('.fbr-switch').textContent(), /Netgear GS308E/);
        assert.equal(await switchConfigure.locator(':scope > .fbr-arbre > li > .fbr-appareil').filter({ hasText: 'Xbox Series S' }).count(), 1);
        const wifiInconnu = page.locator('.fbr-branche[data-segment="wifi"]').filter({ hasText: 'Wi-Fi · bande inconnue' });
        assert.equal(await wifiInconnu.locator('.fbr-appareil').filter({ hasText: 'Lampe AiDot' }).count(), 1);
        await capturer('reseau');
        if (width === 1920 && colorScheme === 'light') {
          const nbTotal = await page.locator('.fbr-appareil').count();
          await page.locator('.fbr-recherche').fill('192.168.99.20');
          assert.equal(await page.locator('.fbr-appareil').count(), 1, 'recherche par IP');
          await page.locator('.fbr-recherche').fill('');
          await page.getByRole('button', { name: 'Hors ligne', exact: true }).click();
          assert.equal(await page.locator('.fbr-appareil').count(), 2, 'filtre hors ligne');
          await page.getByRole('button', { name: 'Tout', exact: true }).click();
          assert.equal(await page.locator('.fbr-appareil').count(), nbTotal);
          await page.getByRole('button', { name: 'Fiche Freebox' }).first().click();
          await page.locator('.fbr-fiche').waitFor();
          assert.equal(await page.locator('.fbr-retour').evaluate((n) => document.activeElement === n), true, 'focus sur le retour');
          await capturer('fiche');
          await page.locator('.fbr-retour').click();
          await page.locator('.fbr-resume').waitFor();
          assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Fiche Freebox', 'le focus revient sur la tuile Freebox');
          // Carte : branches reliées (box → Ethernet/Wi-Fi → ports → switch → appareils) et traits visibles.
          assert.ok(await page.locator('.fbr-carte .fbr-branche').count() >= 2, 'au moins deux branches sous la Freebox');
          assert.equal(await page.locator('.fbr-branche .fbr-arbre .fbr-switch').count(), 1, 'le switch est relié à un port de la box');
          assert.ok(await page.locator('.fbr-switch + .fbr-arbre .fbr-noeud').count() >= 1, 'des appareils sont reliés au switch');
          assert.equal(await page.locator('.fbr-branche').nth(1).evaluate((n) => getComputedStyle(n, '::before').borderTopWidth), '2px', 'rail horizontal sous la Freebox');
          // Focus au retour d’une fiche ouverte depuis la carte.
          await page.locator('.fbr-carte .fbr-appareil', { hasText: 'Apple TV Ethernet' }).click();
          await page.locator('.fbr-fiche').waitFor();
          await page.locator('.fbr-retour').click();
          assert.match(await page.evaluate(() => document.activeElement?.textContent ?? ''), /Apple TV Ethernet/, 'le focus revient sur le nœud de la carte');
          // … et depuis le volet replié des appareils hors ligne : il s’ouvre pour accueillir le focus.
          await page.locator('.fbr-hors summary').click();
          await page.locator('.fbr-hors .fbr-appareil', { hasText: 'PC portable' }).click();
          await page.locator('.fbr-fiche').waitFor();
          await page.locator('.fbr-hors').count();
          await page.locator('.fbr-retour').click();
          assert.match(await page.evaluate(() => document.activeElement?.textContent ?? ''), /PC portable/, 'le focus revient sur l’appareil hors ligne');
          // Depuis l’Aperçu : la carte « Réseau avancé » mène aux réglages experts.
          await page.locator('#freebox-tab-0').click();
          await page.locator('.freebox-apercu').waitFor();
          await capturer('apercu');
          await page.locator('[data-ouvrir="Avancé"]').click();
          assert.equal(await page.locator('#freebox-tab-4').getAttribute('aria-selected'), 'true');
          await capturer('avance');
          // Réglages : plus de rubrique Réseau ; la recherche mène à la carte de Freebox.
          await page.evaluate(() => document.querySelector('.freebox-fenetre[open]').close());
          await page.locator('#dock [data-systeme="reglages"]').click();
          await page.locator('#ios-groupes [data-destination="general"]').waitFor();
          assert.equal(await page.locator('#ios-groupes [data-destination="reseau"]').count(), 0, 'plus de rubrique Réseau dans Réglages');
          await page.locator('#reglages input[type="search"]').first().fill('réseau');
          await capturer('reglages-recherche');
          await page.locator('#ios-groupes [data-destination="freebox-reseau"]').click();
          await page.locator('.freebox-fenetre[open] .fbr-carte').waitFor();
          assert.equal(await page.locator('#freebox-tab-1').getAttribute('aria-selected'), 'true');
          // Le premier relevé sert de référence (#806) : rien n’y est « Nouveau ».
          assert.equal(await page.locator('.fbr-nouveau').count(), 0, 'aucun appareil « Nouveau » à la première observation');
          assert.match(await page.locator('.fbr-resume').textContent(), /0Nouveaux/);
          // Actions locales : renommer puis marquer comme connu.
          await page.locator('.fbr-appareil', { hasText: 'Synology DS1813+' }).click();
          await page.locator('.fbr-nom input').fill('NAS du salon');
          await page.locator('.fbr-nom button').click();
          await page.getByText('Nom enregistré.').waitFor();
          // Seul un appareil arrivé ensuite est « Nouveau », et lui seul est à reconnaître.
          assert.equal(await page.getByRole('button', { name: 'Marquer comme connu' }).count(), 0);
          await page.locator('.fbr-retour').click();
          simulation.hotes.push({ ...netgear, id: 'ether-02:00:00:00:00:99', primary_name: 'Appareil de passage', active: true,
            l2ident: { type: 'mac_address', id: '02:00:00:00:00:99' },
            l3connectivities: [{ addr: '192.168.99.77', af: 'ipv4', active: true, reachable: true }] });
          await page.waitForTimeout(31_000);   // l’inventaire garde son relevé 30 secondes
          await page.getByRole('button', { name: 'Actualiser Freebox', exact: true }).click();
          const passage = page.locator('.fbr-appareil', { hasText: 'Appareil de passage' }).first();
          await passage.locator('.fbr-nouveau').waitFor({ state: 'attached' });
          assert.equal(await page.locator('.fbr-appareil:not(:has-text("Appareil de passage")) .fbr-nouveau').count(), 0, 'les appareils de référence ne deviennent pas « Nouveau »');
          assert.match(await page.locator('.fbr-resume').textContent(), /1Nouveaux/);
          await passage.click();
          await page.getByRole('button', { name: 'Marquer comme connu' }).click();
          await page.getByText('Appareil marqué comme connu.').waitFor();
          await page.locator('.fbr-retour').click();
          await passage.waitFor({ state: 'attached' });
          assert.equal(await page.locator('.fbr-nouveau').count(), 0, 'reconnu, il n’est plus « Nouveau »');
          await passage.click();
          await page.getByRole('button', { name: /Ignorer cet appareil/ }).click();
          await page.getByText('Appareil ignoré.').waitFor();
          // Actualisation et indisponibilité.
          await page.locator('.fbr-retour').click();
          await page.route('**/admin/api/prive/reseau', (route) => route.fulfill({ status: 503, json: {} }));
          await page.getByRole('button', { name: 'Actualiser Freebox', exact: true }).click();
          await page.getByText('Les relevés réseau sont momentanément indisponibles.').waitFor();
          await page.unroute('**/admin/api/prive/reseau');
          // Déconnexion : session expirée, la fenêtre privée se ferme.
          await page.evaluate(() => dispatchEvent(new CustomEvent('session-expiree')));
          await page.locator('.freebox-fenetre[open]').waitFor({ state: 'detached' });
        }
        assert.deepEqual(erreurs, []);
        console.log(nom + ' · accueil, dock, recherche, bibliothèque, rubrique Réseau');
      } finally { await navigateur.close(); }
    }
  }
} finally {
  await app.supervision.arreter();
  app.admin.closeAllConnections();
  await new Promise(ok => app.admin.close(ok));
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
