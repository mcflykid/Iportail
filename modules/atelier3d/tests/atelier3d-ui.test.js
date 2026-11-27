import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { trouverChromium, ouvrirChromium } from '../../../outils/banc/chromium.mjs';

const chromium = await trouverChromium();
const kobra = {
  availability: 'online', diagnostic: '', updated_at: 1_800_000_000,
  kobra: [['État', 'En impression'], ['Avancement', 37, '%'], ['Restant', 42, 'min'],
    ['Buse', 208, '°C'], ['Plateau', 60, '°C'], ['Relevé', '2027-01-15T12:00:00.000Z']],
  aces: [
    [['Séchage', 'Inactif'], ['Temp.', 24, '°C'], ['Humidité', 31, '%'], ['Restant', '—']],
    [['Séchage', 'En cours'], ['Temp.', 45, '°C'], ['Humidité', 18, '%'], ['Restant', 22, 'min']],
  ],
  boitiers: [
    { box_id: 'ace-0', model: 'ACE 2 Pro', loaded_slot: 1, spools: [
      { slot: 1, display_slot: 1, spool_loaded: true, material_type: 'PLA Basic', color: '#003594', filament_sku: 'AHPLDB-105', remaining_percent: 52 },
      { slot: 2, display_slot: 2, spool_loaded: false, material_type: null, color: null, filament_sku: null, remaining_percent: null },
    ] },
    { box_id: 'ace-1', model: 'ACE 2 Pro', loaded_slot: null, spools: [] },
  ],
};

test('Atelier 3D : ouverture privée, vue d’ensemble, ACE et historique en navigateur', { skip: !chromium }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-atelier3d-'));
  const app = creerApplication({ dossierDonnees: dossier, env: { AUTH_DESACTIVEE: '1', ATELIER3D_MODE: 'demo' }, role: 'prive', journal() {} });
  app.admin.setMaxListeners(20);
  const gerer = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gerer);
  const appels = [];
  const requetes = [];
  const statiques = new Map([
    ['/app/modules/atelier3d/atelier3d.js', join(process.cwd(), 'modules/atelier3d/portail/atelier3d.js')],
    ['/app/modules/atelier3d/atelier3d-modele.js', join(process.cwd(), 'modules/atelier3d/portail/atelier3d-modele.js')],
    ['/app/modules/atelier3d/atelier3d.css', join(process.cwd(), 'modules/atelier3d/portail/atelier3d.css')],
    ...['dom.js', 'fenetres.js', 'geometrie-fenetre.js', 'transition-app.js'].map((nom) => ['/app/' + nom, join(process.cwd(), 'web/public', nom)]),
  ]);
  let snapshot = kobra;
  let historiqueDisponible = true;
  app.admin.on('request', (req, res) => {
    requetes.push(req.url);
    if (statiques.has(req.url)) {
      const type = req.url.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8';
      void readFile(statiques.get(req.url)).then((octets) => res.writeHead(200, { 'Content-Type': type }).end(octets));
      return;
    }
    if (req.url === '/temoin-atelier3d') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/app/style.css"><body><main id="temoin"></main><script type="module" src="/temoin-atelier3d.js"></script></body></html>');
    if (req.url === '/temoin-atelier3d.js') return res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(
      'import { ouvrirAtelier3D } from "/app/modules/atelier3d/atelier3d.js"; window.ouvrir = () => ouvrirAtelier3D({ autorise: () => true });');
    if (req.url === '/admin/api/prive/kobra') {
      appels.push(req.url);
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(snapshot));
    }
    if (req.url?.startsWith('/admin/api/prive/supervision/')) {
      appels.push(req.url);
      if (!historiqueDisponible) return res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"disponible":false}');
      const metric = req.url.split('/').at(-1).split('?')[0];
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        series: [{ nom: metric, unite: metric === 'ace-humidite' ? '%' : '°C' }],
        points: [{ date: 1_800_000_000_000, valeurs: [metric === 'buse' ? 208 : metric === 'ace-humidite' ? 31 : 45] },
          { date: 1_800_000_300_000, valeurs: [metric === 'buse' ? 210 : metric === 'ace-humidite' ? 29 : 46] }],
      }));
    }
    return gerer(req, res);
  });
  try {
    await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.admin.address().port}`;
    const profil = join(dossier, 'chrome');
    await mkdir(profil);
    const navigateur = await ouvrirChromium(chromium, profil, origine);
    const { appeler, evaluer, erreurs, echecs } = navigateur;
    try {
      await appeler('Page.navigate', { url: origine + '/temoin-atelier3d' });
      await pause(150);
      assert.equal(await evaluer('typeof window.ouvrir'), 'function', `module d'essai non chargé; url=${await evaluer('location.href')} requetes=${JSON.stringify(requetes)} erreurs=${JSON.stringify(erreurs)} échecs=${JSON.stringify(echecs)}`);
      await evaluer('ouvrir()');
      await evaluer('new Promise(resolve => setTimeout(resolve, 80))');
      assert.equal(await evaluer("document.querySelector('.atelier3d-fenetre')?.open"), true);
      assert.equal(await evaluer("document.querySelector('.atelier3d-contenu')?.getAttribute('role')"), 'tabpanel');
      assert.equal(await evaluer("document.querySelector('[data-atelier-onglet=vue]')?.getAttribute('aria-selected')"), 'true');
      assert.match(await evaluer("document.querySelector('.atelier3d-fenetre').textContent"), /En impression/);
      assert.match(await evaluer("document.querySelector('.atelier3d-fenetre').textContent"), /208 °C/);
      assert.match(await evaluer("document.querySelector('.atelier3d-fenetre').textContent"), /22 min/);
      assert.match(await evaluer("document.querySelector('.atelier3d-fenetre').textContent"), /ACE 2 Pro/);
      assert.match(await evaluer("document.querySelector('.atelier3d-fenetre').textContent"), /PLA Basic · Blue/);
      assert.match(await evaluer("document.querySelector('.atelier3d-fenetre').textContent"), /52 %/);
      assert.equal(await evaluer("document.querySelector('.atelier3d-atelier-complet').getAttribute('href')"), '/admin/atelier3d/');
      assert.equal(await evaluer("document.querySelectorAll('.atelier3d-fenetre iframe').length"), 0);

      await evaluer("document.querySelector('[data-atelier-onglet=vue]').focus()");
      await appeler('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight' });
      await appeler('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight' });
      assert.equal(await evaluer("document.querySelector('[data-atelier-onglet=historique]')?.getAttribute('aria-selected')"), 'true', 'la navigation des onglets fonctionne au clavier');
      assert.equal(await evaluer("document.querySelector('.atelier3d-contenu')?.getAttribute('aria-labelledby')"), 'atelier3d-tab-historique');
      await evaluer('new Promise(resolve => setTimeout(resolve, 120))');
      const historique = await evaluer("document.querySelector('.atelier3d-contenu').textContent");
      assert.match(historique, /Historique/);
      assert.match(historique, /Humidité ACE/);
      assert.ok(appels.filter((url) => url.includes('/supervision/')).length >= 3);

      await evaluer("document.querySelector('[data-atelier-onglet=vue]').click()");
      await evaluer('new Promise(resolve => setTimeout(resolve, 80))');
      for (const [largeur, hauteur] of [[1280,800],[1920,1080],[1080,1920],[430,932]]) {
        await appeler('Emulation.setDeviceMetricsOverride', { width: largeur, height: hauteur, deviceScaleFactor: 1, mobile: largeur < hauteur });
        await evaluer('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        const dimensions = await evaluer("(() => { const d=document.querySelector('.atelier3d-fenetre'); const c=document.querySelector('.atelier3d-contenu'); return {dw:d.scrollWidth, cw:d.clientWidth, sh:c.scrollHeight, ch:c.clientHeight}; })()");
        assert.ok(dimensions.dw <= dimensions.cw + 1, `${largeur}×${hauteur}: débordement horizontal ${JSON.stringify(dimensions)}`);
        assert.ok(dimensions.sh >= dimensions.ch, `${largeur}×${hauteur}: contenu tronqué ${JSON.stringify(dimensions)}`);
        if (process.env.ATELIER3D_CAPTURES && [1280, 430].includes(largeur)) {
          await mkdir(process.env.ATELIER3D_CAPTURES, { recursive: true });
          const light = await appeler('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
          await writeFile(join(process.env.ATELIER3D_CAPTURES, `atelier3d-${largeur}-clair.png`), Buffer.from(light.data, 'base64'));
          await evaluer("document.body.classList.add('sombre')");
          await evaluer('new Promise(resolve => requestAnimationFrame(resolve))');
          const dark = await appeler('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
          await writeFile(join(process.env.ATELIER3D_CAPTURES, `atelier3d-${largeur}-sombre.png`), Buffer.from(dark.data, 'base64'));
          await evaluer("document.body.classList.remove('sombre')");
        }
      }

      historiqueDisponible = false;
      await evaluer("document.querySelector('[data-atelier-onglet=vue]').click()");
      await evaluer("document.querySelector('[data-atelier-onglet=historique]').click()");
      await evaluer('new Promise(resolve => setTimeout(resolve, 80))');
      assert.match(await evaluer("document.querySelector('.atelier3d-contenu').textContent"), /Historique indisponible/);
      snapshot = { availability: 'unmonitored', kobra: [], aces: [], boitiers: [] };
      await evaluer("document.querySelector('[data-atelier-onglet=vue]').click()");
      await evaluer("document.querySelector('.atelier3d-actualiser').click()");
      await evaluer('new Promise(resolve => setTimeout(resolve, 80))');
      assert.match(await evaluer("document.querySelector('.atelier3d-contenu').textContent"), /Aucune imprimante suivie/);
      assert.deepEqual([...erreurs], []);
      assert.deepEqual([...echecs], []);
    } finally { await navigateur.fermer(); }
  } finally {
    await new Promise((resolve) => app.admin.close(resolve));
    await rm(dossier, { recursive: true, force: true });
  }
});

test('Atelier 3D : ajout depuis la bibliothèque et ouverture par le portail authentifié', { skip: !chromium || !process.env.ATELIER3D_PYTHON }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-atelier3d-portail-'));
  const env = { ATELIER3D_MODE: 'demo', ATELIER3D_PYTHON: process.env.ATELIER3D_PYTHON };
  const app = creerApplication({ dossierDonnees: dossier, env, role: 'prive', journal() {} });
  app.admin.setMaxListeners(20);
  const gerer = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gerer);
  app.admin.on('request', (req, res) => {
    if (req.url === '/admin/api/prive/kobra') return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(kobra));
    if (/^\/admin\/api\/prive\/service-riche\/(?:prowlarr|sonarr|radarr)(?:\?|$)/.test(req.url || '')) {
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"disponible":false,"elements":[]}');
    }
    if (req.url?.startsWith('/admin/api/prive/supervision/')) {
      const metric = new URL(req.url, 'http://localhost').pathname.split('/').at(-1);
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        series: [{ nom: metric, unite: metric === 'ace-humidite' ? '%' : '°C' }],
        points: [{ date: 1_800_000_000_000, valeurs: [42] }, { date: 1_800_000_300_000, valeurs: [44] }],
      }));
    }
    gerer(req, res);
  });
  let navigateur;
  try {
    await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.admin.address().port}`;
    const session = app.auth.creerSession();
    const profil = join(dossier, 'chrome');
    await mkdir(profil);
    navigateur = await ouvrirChromium(chromium, profil, origine);
    const { appeler, evaluer, erreurs, echecs } = navigateur;
    await appeler('Network.setCookie', { url: origine, name: app.auth.nomCookie, value: session.jeton });
    await appeler('Page.addScriptToEvaluateOnNewDocument', { source: "sessionStorage.setItem('nexus-privees','1')" });
    await appeler('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await appeler('Page.navigate', { url: origine + '/' });
    for (let i = 0; i < 200 && !(await evaluer('document.readyState === "complete" && !!document.querySelector("[data-systeme=reglages]") && document.body.classList.contains("session-ouverte")')); i++) await pause(40);
    assert.equal(await evaluer('document.body.classList.contains("session-ouverte")'), true, 'la vraie session admin est restaurée');
    assert.equal(await evaluer("sessionStorage.getItem('nexus-privees')"), '1');
    await evaluer("document.querySelector('#cadenas').click()");
    for (let i = 0; i < 200 && !(await evaluer("!!document.querySelector('.bibliotheque')")); i++) await pause(40);
    assert.ok(await evaluer("!!document.querySelector('.bibliotheque')"), 'l’éditeur privé est ouvert');
    await evaluer("document.querySelector('.bibliotheque-bouton').click()");
    for (let i = 0; i < 200 && !(await evaluer("!!document.querySelector('[data-app-bibliotheque=\"systeme:atelier3d\"]')")); i++) await pause(40);
    assert.ok(await evaluer("!!document.querySelector('[data-app-bibliotheque=\"systeme:atelier3d\"]')"), 'Atelier 3D est proposé dans la bibliothèque de la session privée');
    await evaluer("document.querySelector('[data-app-bibliotheque=\"systeme:atelier3d\"]').click()");
    for (let i = 0; i < 200 && !(await evaluer("!!document.querySelector('.page[data-p] [data-systeme=atelier3d]')")); i++) await pause(40);
    assert.ok(await evaluer("!!document.querySelector('.page[data-p] [data-systeme=atelier3d]')"), 'le glisser depuis la bibliothèque ajoute l’icône à l’écran privé');
    await evaluer("document.querySelector('button[aria-label=Terminer]')?.click()");
    for (let i = 0; i < 200 && await evaluer("document.body.classList.contains('edition')"); i++) await pause(40);
    // L’icône est gardée dans la disposition de travail jusqu’à la fermeture de l’éditeur.
    if (await evaluer("!!document.querySelector('.bibliotheque-active')")) await evaluer("document.querySelector('.bibliotheque-active .biblio-fermer')?.click()");
    // Le tableau de bord de démonstration a ses propres sources absentes; la recette ci-dessous porte sur l’app et son moteur.
    await pause(250);
    erreurs.clear(); echecs.clear();
    await evaluer("document.querySelector('.page[data-p] [data-systeme=atelier3d]').click()");
    for (let i = 0; i < 200 && !(await evaluer("!!document.querySelector('.atelier3d-fenetre[open]')")); i++) await pause(40);
    assert.equal(await evaluer("!!document.querySelector('.atelier3d-fenetre[open]')"), true, 'le clic de la grille charge le module natif et ouvre sa fenêtre');
    assert.equal(await evaluer("document.querySelector('.atelier3d-atelier-complet')?.getAttribute('href')"), '/admin/atelier3d/');
    await evaluer("document.querySelector('.atelier3d-atelier-complet').click()");
    for (let i = 0; i < 200 && !(await evaluer("location.pathname === '/admin/atelier3d/' || location.pathname.startsWith('/admin/atelier3d/')")); i++) await pause(50);
    assert.match(await evaluer('location.pathname'), /^\/admin\/atelier3d\//, 'l’action ouvre l’atelier intégré à la même origine');
    assert.deepEqual([...erreurs], []);
    assert.deepEqual([...echecs], []);
  } finally {
    await navigateur?.fermer();
    app.admin.closeAllConnections();
    if (app.admin.listening) await new Promise((resolve) => app.admin.close(resolve));
    await app.arreterModules?.();
    await rm(dossier, { recursive: true, force: true });
  }
});
