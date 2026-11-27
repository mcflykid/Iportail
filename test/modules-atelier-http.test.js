import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { ouvrirChromium, trouverChromium } from '../outils/banc/chromium.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../server/index.js';

async function portail(t, options = {}) {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'nx-portail-modules-'));
  if (options.disposition) await writeFile(join(dossierDonnees, 'disposition.json'), JSON.stringify(options.disposition));
  let codeInstallation;
  const app = creerApplication({ role: 'tout', env: { DEV: '1', ...options.env }, racineModules: options.racineModules,
    dossierDonnees, journal(message) {
      const code = /Code d'installation .* : ([A-Z2-9-]+)$/.exec(message);
      if (code) codeInstallation = code[1];
    } });
  if (options.compte) assert.ok((await app.auth.installer(codeInstallation, options.compte, 'simulation')).ok);
  for (const serveur of [app.publique, app.admin]) await new Promise(ok => serveur.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    await app.arreterModules();
    await Promise.all([app.publique, app.admin].map(s => new Promise(ok => { s.close(ok); s.closeAllConnections(); })));
    await rm(dossierDonnees, { recursive: true, force: true });
  });
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  return { admin: origine, publique: 'http://127.0.0.1:' + app.publique.address().port, cookie, dossierDonnees };
}

test('le socle démarre avec le module retiré ou désactivé', async t => {
  for (const options of [{ env: { ATELIER3D_MODE: 'actif', MODULES_DESACTIVES: 'atelier3d' } },
    { env: { ATELIER3D_MODE: 'actif' }, racineModules: join(tmpdir(), 'nx-exemple-modules-absents') }]) {
    const { admin, cookie } = await portail(t, options);
    const lire = path => fetch(admin + path, { headers: { cookie } });
    assert.equal((await lire('/health')).status, 200);
    assert.equal((await lire('/admin/atelier3d/')).status, 404);
    assert.equal((await lire('/imprimante')).status, 404);
    assert.equal((await (await lire('/api/disposition')).json()).apps.imprimante, undefined);
    assert.equal((await (await lire('/admin/api/disposition')).json()).apps.imprimante.href, '/imprimante');
    assert.equal((await lire('/imprimante-api/status')).status, 404);
    assert.equal((await (await lire('/admin/api/prive/modules')).json()).modules.includes('atelier3d'), false);
  }
});

test('l’ancienne icône Imprimante 3D garde sa place et ouvre directement le module après connexion', async t => {
  const disposition = JSON.parse(await readFile(new URL('../data/disposition.defaut.json', import.meta.url)));
  disposition.apps.imprimante.href = 'https://ancien-atelier.invalid/';
  disposition.apps.imprimante.icone = '/assets/icons/personnalisee.png';
  const { admin, publique, cookie } = await portail(t, { env: { ATELIER3D_MODE: 'demo' }, disposition });
  const visible = await (await fetch(admin + '/api/disposition')).json();
  const place = d => d.pages.flatMap(p => p.elements.filter(e => e.type === 'app' && e.id === 'imprimante').map(e => [p.id, e]));
  assert.ok(place(visible).length);
  assert.deepEqual(place(visible), place(disposition));
  assert.deepEqual(visible.apps.imprimante, { ...disposition.apps.imprimante, href: '/imprimante' });
  assert.equal((await (await fetch(publique + '/api/disposition')).json()).apps.imprimante, undefined);
  assert.equal((await fetch(publique + '/imprimante', { headers: { cookie } })).status, 404);
  for (const [headers, destination] of [[{}, '/?ouvrir=imprimante'], [{ cookie }, '/?ouvrir=imprimante']]) {
    const r = await fetch(admin + '/imprimante', { headers, redirect: 'manual' });
    assert.equal(r.status, 303);
    assert.equal(r.headers.get('location'), destination);
    assert.match(r.headers.get('cache-control'), /no-store/);
  }
});

test('lier le compte Anycubic exige l’origine et le jeton de la même session du portail', async t => {
  const { admin, cookie } = await portail(t, { env: { ATELIER3D_MODE: 'actif', ATELIER3D_PYTHON: process.env.ATELIER3D_PYTHON } });
  const poster = (headers, chemin = '/imprimante-api/account/configure') => fetch(admin + chemin, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}',
  });
  assert.equal((await poster({ origin: admin })).status, 401);
  assert.equal((await poster({ cookie, origin: admin })).status, 403);
  assert.equal((await poster({ cookie, origin: admin, 'x-csrf': 'invalide' })).status, 403);
  const { csrf } = await (await fetch(admin + '/admin/api/etat', { headers: { cookie } })).json();
  assert.equal((await poster({ cookie, origin: 'https://autre.invalid', 'x-csrf': csrf })).status, 403);
  if (process.env.ATELIER3D_PYTHON) {
    // Sans identifiants, le module valide le formulaire localement sans appeler le fournisseur.
    assert.equal((await poster({ cookie, origin: admin, 'x-csrf': csrf })).status, 400);
  }
});

test('un clic depuis l’accueil ouvre l’atelier dans le même onglet avec ou sans session initiale', {
  skip: process.env.AVEC_CHROMIUM !== '1' || !process.env.ATELIER3D_PYTHON,
}, async t => {
  const executable = await trouverChromium();
  if (!executable) return t.skip('Chromium absent.');
  const compte = randomUUID();
  const { admin, dossierDonnees } = await portail(t, { compte,
    env: { EXIGER_2FA: '0', ATELIER3D_MODE: 'demo', ATELIER3D_PYTHON: process.env.ATELIER3D_PYTHON } });
  const navigateur = await ouvrirChromium(executable, join(dossierDonnees, 'chromium'), admin);
  try {
    const attendre = async expression => {
      for (let i = 0; i < 100; i++) {
        if (await navigateur.evaluer(expression)) return;
        await pause(80);
      }
      assert.fail(expression);
    };
    for (const connecte of [false, true]) {
      await navigateur.appeler('Page.navigate', { url: admin + '/' });
      await attendre('document.querySelector("a[data-id=imprimante]")?.target === "_self"');
      await navigateur.evaluer('document.querySelector("a[data-id=imprimante]").click()');
      if (!connecte) {
        await attendre('document.querySelector("#connexion dialog[open] input[type=password]")');
        await navigateur.evaluer(`(() => {
          const form = document.querySelector('#connexion dialog form');
          form.querySelector('[autocomplete=username]').value = 'simulation';
          form.querySelector('[type=password]').value = ${JSON.stringify(compte)};
          form.requestSubmit();
        })()`);
      }
      await attendre('location.pathname === "/" && document.querySelector(".atelier3d-fenetre[open] iframe")?.contentDocument?.querySelector("[data-tab=ace]")');
      const masque = await navigateur.evaluer(`(() => {
        const doc=document.querySelector('.atelier3d-fenetre iframe').contentDocument;
        return !doc.querySelector('.printer-footer nav, #settings-container, form[action="/logout"]');
      })()`);
      assert.equal(masque, true);
    }
    assert.deepEqual([...navigateur.erreurs], []);
  } finally { await navigateur.fermer(); }
});

test('le portail ouvre le vrai moteur Python simulé, les fichiers et les ACE sous session privée', {
  skip: !process.env.ATELIER3D_PYTHON && 'Définir ATELIER3D_PYTHON avec les dépendances du module',
}, async t => {
  const { admin, publique, cookie } = await portail(t, { env: { ATELIER3D_MODE: 'demo', ATELIER3D_PYTHON: process.env.ATELIER3D_PYTHON } });
  const lire = path => fetch(admin + path, { headers: { cookie } });
  for (const chemin of ['/admin/atelier3d/', '/imprimante-api/status', '/imprimante-api/ui/js/imprimante.js']) {
    assert.equal((await fetch(publique + chemin, { headers: { cookie } })).status, 404);
    assert.equal((await fetch(admin + chemin)).status, 401);
  }
  assert.match(await (await lire('/admin/atelier3d/')).text(), /Démonstration · Données fictives/);
  assert.equal((await lire('/interne/releve')).status, 404);
  assert.equal((await lire('/imprimante-api/portail/v1')).status, 404);
  for (const chemin of ['/imprimante-api/printers', '/imprimante-api/files/cloud', '/imprimante-api/history']) {
    const r = await lire(chemin);
    assert.equal(r.status, 200, chemin);
    await r.json();
  }
  const body = JSON.stringify({ name: 'ace-deux-boitiers' });
  for (const origin of ['', 'https://ailleurs.invalid', admin]) {
    const r = await fetch(admin + '/imprimante-api/demo/scenario', { method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' }, body });
    assert.equal(r.status, origin === admin ? 200 : 403);
  }
  const carte = await (await lire('/admin/api/prive/kobra')).json();
  assert.equal(carte.demo, true);
  assert.equal(carte.availability, 'online');
  assert.equal(carte.aces.length, 2);
  assert.equal(carte.ace.find(([titre]) => titre === 'Humidité')[1], 0);
  assert.match(carte.boitiers[0].spools[0].color, /^#[0-9A-F]{6}$/);
  assert.doesNotMatch(JSON.stringify(carte), /serial_number|account-session|access_token|usuario|rfid/i);

  const chemin = '/admin/api/prive/notifications/atelier3d/alertes';
  assert.equal((await fetch(admin + chemin)).status, 401);
  assert.equal((await fetch(publique + chemin, { headers: { cookie } })).status, 404);
  assert.equal((await lire('/imprimante-api/discord')).status, 404);
  assert.equal((await lire('/imprimante-api/discord/reports')).status, 404);
  const etat = await (await lire(chemin)).json();
  assert.equal(etat.configure, false);
  assert.ok(etat.choix.some(x => x.id === 'ace_drying_done'));
  const { csrf } = await (await lire('/admin/api/etat')).json();
  const ecrire = (corps, jeton = csrf, cible = chemin) => fetch(admin + cible, { method:'POST',
    headers:{cookie,origin:admin,'content-type':'application/json','x-csrf':jeton},body:JSON.stringify(corps) });
  assert.equal((await ecrire({operation:'tester'}, '')).status,403);
  const adresse = 'https://discord.com/api/webhooks/' + '1'.repeat(18) + '/' + 'x'.repeat(64);
  const options = { operation:'enregistrer', actif:true, langue:'fr', nomFichier:false, evenements:['ace_drying_done'] };
  assert.equal((await ecrire({...options, adresse})).status,200);
  assert.equal((await ecrire(options)).status,200, 'le salon enregistré est conservé');
  const lu = await (await lire(chemin)).json();
  assert.equal(lu.actif,true);
  assert.deepEqual(lu.evenements,['ace_drying_done']);
  assert.doesNotMatch(JSON.stringify(lu), /api\/webhooks|xxxxxxxx/);
  assert.equal((await ecrire({...options, adresse},csrf,chemin.replace('alertes','bilans'))).status,409);
  assert.equal((await ecrire({operation:'tester'})).status,200, 'envoi simulé par le moteur de démonstration');
  assert.equal((await ecrire({operation:'retirer'})).status,200);
  assert.equal((await (await lire(chemin)).json()).configure,false);
});
