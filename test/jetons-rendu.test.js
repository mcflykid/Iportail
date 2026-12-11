// Les alias des jetons suivent le thème là où une partie de la page redéfinit les rôles :
// accueil au style d’icônes sombre, fenêtres d’app élevées, réduction de transparence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();
const temoin = '<!doctype html><html lang="fr"><meta charset="utf-8">'
  + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css">'
  + '<link rel="stylesheet" href="/app/apps-apparence.css"><link rel="stylesheet" href="/app/modules/maison/maison.css">'
  + '<link rel="stylesheet" href="/app/modules/airvpn/airvpn.css">'
  + '<link rel="stylesheet" href="/app/modules/playstation/playstation.css">'
  + '<body><main id="pages"><div id="sur-pages"></div></main>'
  + '<div class="maison-fenetre" id="maison"></div><div class="cal-fenetre" id="cal"></div><div class="airvpn-fenetre" id="airvpn"></div>'
  + '<div class="atelier3d-fenetre" id="atelier"></div><div class="app-source-fenetre ps-fenetre" id="ps"></div></body></html>';

test('les alias des jetons suivent le thème, l’accueil sombre et les fenêtres élevées', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'jetons-rendu-'));
  const app = creerApplication({ modulesActifs: ['maison', 'airvpn', 'playstation'], dossierDonnees: dossier,
    role: 'tout', env: { DEV: '1' }, journal() {} });
  const gerer = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gerer);
  app.admin.on('request', (req, res) => {
    if (req.url === '/temoin-jetons') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(temoin);
    return gerer(req, res);
  });
  let navigateur;
  try {
    await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
    const origine = 'http://127.0.0.1:' + app.admin.address().port;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    const session = app.auth.creerSession();
    await appeler('Network.setCookie', { name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true });
    const transparence = (value) => appeler('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value }],
    });
    await transparence('no-preference');
    await appeler('Page.navigate', { url: origine + '/temoin-jetons' });
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete" && document.styleSheets.length === 6')); i++) await pause(30);
    assert.equal(await evaluer('Array.from(document.styleSheets).filter(s => s.cssRules.length > 0).length'), 6,
      'les six feuilles du témoin sont chargées avant la mesure des jetons');
    // Valeurs calculées des variables pour un état de <body>.
    const lire = (classes, icones = '') => evaluer(`(() => {
      document.body.className = ${JSON.stringify(classes)};
      if (${JSON.stringify(icones)}) document.body.dataset.icones = ${JSON.stringify(icones)}; else delete document.body.dataset.icones;
      const v = (selecteur, nom) => getComputedStyle(document.querySelector(selecteur)).getPropertyValue(nom).trim().toLowerCase();
      return JSON.stringify({
        fond: v('body', '--ios-fond'), texte: v('body', '--ios-texte'), pages: v('#sur-pages', '--ios-texte'),
        cal: v('#cal', '--cal-fond'), calIos: v('#cal', '--ios-groupe'), maison: v('#maison', '--texte-secondaire'),
        airvpn: v('#airvpn', '--fond-app'), airvpnSurface: v('#airvpn', '--surface'), airvpnScheme: getComputedStyle(document.querySelector('#airvpn')).colorScheme,
        maisonCarte: v('#maison', '--fond-carte'), atelier: v('#atelier', '--ios-fond'),
        psFond: v('#ps', '--app-fond'), psAccent: v('#ps', '--app-accent'), psHero: v('#ps', '--ps-hero-a'),
        verre: v('body', '--verre-surface'), carteVerre: v('body', '--carte-verre'), focus: v('body', '--focus-largeur'),
      });
    })()`).then(JSON.parse);

    const clair = await lire('');
    assert.equal(clair.fond, '#f2f2f7');
    assert.equal(clair.cal, '#f2f2f7');
    assert.equal(clair.maison, '#636366', 'Maison garde un texte secondaire valide');
    assert.equal(clair.airvpn, '#f2f2f7', 'AirVPN utilise le fond groupé commun en clair');
    assert.equal(clair.airvpnSurface, '#fff', 'AirVPN utilise la surface commune en clair');
    assert.equal(clair.airvpnScheme, 'light', 'les contrôles natifs suivent le thème clair');
    // Depuis sa reprise (#438), l’Atelier 3D suit le fond groupé des autres apps : groupes blancs sur fond gris.
    assert.equal(clair.atelier, '#f2f2f7', 'l’Atelier 3D suit le fond groupé du socle');
    assert.match(clair.verre, /^blur\(22px\)/);

    const icones = await lire('', 'sombre');
    assert.equal(icones.texte, '#1c1c1e');
    assert.equal(icones.pages, '#f5f5f7', 'le style d’icônes sombre assombrit l’accueil seul');

    const sombre = await lire('sombre');
    assert.equal(sombre.fond, '#000');
    assert.equal(sombre.cal, '#1c1c1e', 'une fenêtre d’app est élevée en sombre');
    assert.equal(sombre.calIos, '#2c2c2e');
    assert.equal(sombre.maison, '#aeaeb2');
    assert.equal(sombre.maisonCarte, '#2c2c2e');
    assert.equal(sombre.airvpn, '#1c1c1e', 'AirVPN utilise le fond élevé commun en sombre');
    assert.equal(sombre.airvpnSurface, '#2c2c2e', 'les groupes AirVPN utilisent la surface élevée commune');
    assert.equal(sombre.airvpnScheme, 'dark', 'les contrôles natifs suivent le thème sombre');
    assert.equal(sombre.atelier, '#1c1c1e', 'l’Atelier 3D est une fenêtre élevée en sombre');
    // En sombre, les neutres restent ceux de la couche partagée ; l’accent est l’identité de l’app (étude iportail-7).
    assert.equal(sombre.psHero, '#1d3a85', 'la feuille PlayStation est chargée');
    assert.equal(sombre.psFond, '#1c1c1e');
    assert.equal(sombre.psAccent, '#adbeff');

    const reduit = await lire('transparence-reduite verre-renforce');
    assert.equal(reduit.verre, 'none', 'la réduction l’emporte sur le verre renforcé');
    assert.equal(reduit.carteVerre, '#fff');

    const contraste = await lire('sombre contraste');
    assert.equal(contraste.focus, '3px');
    assert.equal(contraste.verre, 'none');

    await transparence('reduce');
    assert.equal((await lire('')).verre, 'none', 'la préférence système réduit aussi la transparence');
  } finally {
    await navigateur?.fermer?.();
    await app.arreterModules();
    app.admin.closeAllConnections();
    await new Promise(ok => app.admin.close(ok));
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
