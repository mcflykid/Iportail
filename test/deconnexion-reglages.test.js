import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();

// La recette des sessions ne dépend pas de la disponibilité du fournisseur météo.
const appelerHttp = async adresse => {
  assert.ok(String(adresse).startsWith('https://api.open-meteo.com/'), 'seule la météo attendue est simulée');
  return new Response(JSON.stringify({ current: { time: '2026-11-28T12:00', temperature_2m: 15,
    weather_code: 0, is_day: 1 }, daily: { temperature_2m_max: [17], temperature_2m_min: [9] } }));
};

test('la reprise de session démarre pendant le chargement du bureau public', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'session-au-chargement-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'tout', env: {}, appelerHttp, journal() {} });
  const servir = app.admin.listeners('request')[0];
  const disposition = Promise.withResolvers();
  const sessionDemandee = Promise.withResolvers();
  app.admin.removeListener('request', servir);
  app.admin.on('request', async (req, res) => {
    if (req.url === '/api/disposition') await disposition.promise;
    if (req.url === '/admin/api/etat') sessionDemandee.resolve();
    servir(req, res);
  });
  let navigateur;
  try {
    await new Promise(resolve => app.admin.listen(0, '127.0.0.1', resolve));
    const origine = 'http://127.0.0.1:' + app.admin.address().port;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    await navigateur.appeler('Page.navigate', { url: origine + '/' });
    const controle = new AbortController();
    try {
      const demarree = await Promise.race([sessionDemandee.promise.then(() => true), pause(6000, false, { signal: controle.signal })]);
      assert.ok(demarree, 'la requête de session part avant la première réponse de disposition');
    } finally { controle.abort(); }
    disposition.resolve();
    for (let i = 0; i < 150 && !await navigateur.evaluer('document.body.classList.contains("pret")'); i++) await pause(30);
    assert.ok(await navigateur.evaluer('document.body.classList.contains("pret")'));
  } finally {
    disposition.resolve();
    await navigateur?.fermer();
    app.admin.closeAllConnections();
    if (app.admin.listening) await new Promise(resolve => app.admin.close(resolve));
    app.connexions?.fermer?.();
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('déconnexion depuis Compte et sécurité ferme uniquement la session courante', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'deconnexion-reglages-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'tout', env: {}, appelerHttp, journal() {} });
  let navigateur;
  try {
    await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.admin.address().port}`;
    const sessionA = app.auth.creerSession();
    const sessionB = app.auth.creerSession();
    const profil = join(dossier, 'chromium');
    await mkdir(profil);
    navigateur = await ouvrirChromium(chromium, profil, origine);
    const { appeler, evaluer, erreurs, echecs } = navigateur;
    // Le test de déconnexion vérifie le cas où l’administrateur a choisi de masquer ses pages.
    const amorce = await appeler('Page.addScriptToEvaluateOnNewDocument', {
      source: "sessionStorage.setItem('nexus-privees', '0');",
    });
    await appeler('Network.setCookie', { url: origine, name: app.auth.nomCookie, value: sessionA.jeton });

    for (const width of [430, 1280]) {
      await appeler('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width === 430 });
      await appeler('Page.navigate', { url: origine + '/' });
      for (let i = 0; i < 150 && !(await evaluer('document.readyState === "complete" && !!document.querySelector("[data-systeme=reglages]")')); i++) await pause(40);
      await evaluer(`document.querySelector('[data-systeme="reglages"]').click()`);
      for (let i = 0; i < 150 && !(await evaluer('!!document.querySelector(".fenetre-visiteur[open]")')); i++) await pause(40);
      // Refonte de Réglages (décision du propriétaire) : la carte Administrateur ouvre Compte et sécurité, qui porte « Se déconnecter ».
      await evaluer(`document.querySelector('#reglages .compte-bloc button.compte-portail')?.click()`);
      for (let i = 0; i < 150 && !(await evaluer('!!document.querySelector("#reglages .ios-detail-contenu .compte-deconnexion")')); i++) await pause(40);
      const carte = await evaluer(`(() => {
        const sortie=document.querySelector('#reglages .ios-detail-contenu .compte-deconnexion');
        return {visible:Boolean(sortie && getComputedStyle(sortie).display!=='none' && sortie.getBoundingClientRect().width),
          privees:sessionStorage.getItem('nexus-privees'), largeur:innerWidth};
      })()`);
      assert.deepEqual(carte, { visible: true, privees: '0', largeur: width }, 'le bouton reste accessible même quand les pages privées sont masquées');
      if (width === 430) continue;
      await appeler('Page.removeScriptToEvaluateOnNewDocument', { identifier: amorce.identifier });
      await evaluer(`document.querySelector('#reglages .ios-detail-contenu .compte-deconnexion').click()`);
      for (let i = 0; i < 150 && (await evaluer('document.body.classList.contains("session-ouverte")')); i++) await pause(40);
      assert.equal(await evaluer('document.body.classList.contains("session-ouverte")'), false, 'le portail revient au mode visiteur');
      assert.equal(await evaluer("sessionStorage.getItem('nexus-privees')"), null, 'le choix des pages privées est effacé');
      await appeler('Page.reload', { ignoreCache: true });
      for (let i = 0; i < 150 && !(await evaluer('document.readyState === "complete"')); i++) await pause(40);
      assert.equal(await evaluer(`(async () => (await fetch('/admin/api/prive/journal-connexions')).status)()`), 401,
        'après rechargement, le navigateur ne peut plus lire le journal privé');
      assert.equal((await fetch(origine + '/admin/api/prive/journal-connexions', { headers: { cookie: `${app.auth.nomCookie}=${sessionA.jeton}` } })).status, 401,
        'la session déconnectée est refusée côté serveur');
    }

    const reponseB = await fetch(origine + '/admin/api/prive/journal-connexions', { headers: { cookie: `${app.auth.nomCookie}=${sessionB.jeton}` } });
    assert.equal(reponseB.status, 200, 'la seconde session reste active');
    const journal = await reponseB.json();
    assert.ok(journal.lignes.some((ligne) => ligne.evenement === 'deconnexion'), 'la déconnexion a laissé une trace au journal');
    const erreursAvantDeconnexion = [...erreurs].filter((message) => !message.includes('401 (Unauthorized) · /admin/api/prive/'));
    const echecsInattendus = [...echecs].filter((message) => !message.startsWith('HTTP 401 · /admin/api/prive/'));
    assert.deepEqual(erreursAvantDeconnexion, [], 'aucune erreur navigateur avant déconnexion');
    assert.deepEqual(echecsInattendus, [], 'aucun échec réseau autre que le refus attendu des API privées');
  } finally {
    await navigateur?.fermer();
    for (const serveur of [app.admin, app.publique]) {
      serveur.closeAllConnections();
      if (serveur.listening) await new Promise((resolve) => serveur.close(resolve));
    }
    app.connexions?.fermer?.();
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});


test('les pages privées suivent la session et le masquage explicite', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'pages-privees-'));
  const fichierDefaut = join(dossier, 'fixture.json');
  await writeFile(fichierDefaut, JSON.stringify({ pages: [
    { id: 'publique', elements: [{ type: 'systeme', id: 'actualites', col: 0, lig: 0, w: 1, h: 1 }] },
    { id: 'privee', prive: true, elements: [{ type: 'systeme', id: 'hp', col: 0, lig: 0, w: 1, h: 1 }] },
  ] }));
  // Le scénario de masquage part d’une installation où l’utilisateur a choisi l’app HP.
  await writeFile(join(dossier, 'modules-catalogue.json'), JSON.stringify({ version: 1, installes: ['hp'] }));
  let code;
  const app = creerApplication({ dossierDonnees: dossier, fichierDefaut, role: 'tout',
    env: { EXIGER_2FA: '0' }, appelerHttp, journal(message) {
      code ??= /: ([A-Z0-9]{4}-[A-Z0-9]{4})$/.exec(message)?.[1];
    } });
  const servir = app.admin.listeners('request')[0];
  let dispositionIndisponible = false;
  app.admin.removeListener('request', servir);
  app.admin.on('request', (req, res) => {
    if (dispositionIndisponible && req.url === '/admin/api/disposition') {
      res.writeHead(503).end();
      return;
    }
    servir(req, res);
  });
  let navigateur;
  try {
    const mdp = 'mot-de-passe-fictif-pour-la-recette';
    assert.ok((await app.auth.installer(code, mdp, 'test')).ok);
    await new Promise(resolve => app.admin.listen(0, '127.0.0.1', resolve));
    const origine = 'http://127.0.0.1:' + app.admin.address().port;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    const attendre = async (condition) => {
      for (let i = 0; i < 150; i++) {
        if (await evaluer(condition).catch(() => false)) return;
        await pause(40);
      }
      assert.fail(condition);
    };
    const recharger = async () => {
      await evaluer('window.avantRechargement = true');
      await appeler('Page.reload');
      await attendre('!window.avantRechargement && document.body.classList.contains("pret")');
    };
    const privee = 'document.querySelector(".page.privee")';
    const session = 'document.body.classList.contains("session-ouverte")';
    const cliquer = async (selecteur) => {
      const element = `document.querySelector(${JSON.stringify(selecteur)})`;
      await attendre(`Boolean(${element})`);
      await evaluer(`${element}.click()`);
    };
    const connecter = async () => {
      await cliquer('#dock [data-systeme="reglages"]');
      await cliquer('.fenetre-visiteur .compte-portail');
      await attendre('Boolean(document.querySelector(".connexion-formulaire"))');
      await evaluer(`
        document.querySelector('.connexion-formulaire input[autocomplete="username"]').value = 'test';
        document.querySelector('.connexion-formulaire input[type="password"]').value = ${JSON.stringify(mdp)};
        document.querySelector('.connexion-formulaire').requestSubmit();
      `);
      await attendre(session);
      await attendre(`Boolean(${privee})`);
    };
    await appeler('Page.navigate', { url: origine });
    await attendre('document.body.classList.contains("pret")');
    assert.equal(await evaluer(`Boolean(${privee})`), false);
    assert.equal((await fetch(origine + '/admin/api/disposition')).status, 401);
    await connecter();
    await recharger();
    await attendre(session);
    await attendre(`Boolean(${privee})`);
    for (const theme of ['clair', 'sombre']) {
      await evaluer(`document.body.dataset.icones = '${theme}'`);
      const fichier = `/assets/icons-v2/apps/hp${theme === 'sombre' ? '-sombre' : ''}-180.png`;
      const octets = await readFile(new URL('..' + fichier, import.meta.url));
      const adresse = fichier + '?v=' + createHash('sha256').update(octets).digest('hex').slice(0, 16);
      await attendre(`Array.from(document.querySelectorAll('.page.privee img[data-icone-systeme="hp"]'))
        .some(image => image.getAttribute('src') === '${adresse}' && image.naturalWidth === 180)`);
    }
    // Tuile « Pages privées » retirée du Centre de contrôle (maquette validée le 1er décembre 2026) : Réglages porte ce choix.
    await cliquer('#dock [data-systeme="reglages"]');
    await cliquer('#reglages[open] input[aria-label="Pages privées"]');
    await cliquer('#reglages[open] .trait-accueil');
    await attendre(`!${privee}`);
    assert.equal(await evaluer("sessionStorage.getItem('nexus-privees')"), '0');
    await recharger();
    await attendre(session);
    assert.equal(await evaluer(`Boolean(${privee})`), false);

    await cliquer('#dock [data-systeme="reglages"]');
    await cliquer('#reglages[open] input[aria-label="Pages privées"]');
    await cliquer('#reglages[open] .trait-accueil');
    await attendre(`Boolean(${privee})`);
    assert.equal(await evaluer("sessionStorage.getItem('nexus-privees')"), null);

    dispositionIndisponible = true;
    await recharger();
    await attendre('document.body.classList.contains("pret")');
    await attendre(`(async () => (await fetch('/admin/api/disposition')).status === 503)()`);
    assert.equal(await evaluer(`Boolean(${privee}) || ${session}`), false);
    dispositionIndisponible = false;
    await recharger();
    await attendre(session);
    await attendre(`Boolean(${privee})`);

    await evaluer("sessionStorage.setItem('nexus-privees', '0')");
    const { cookies } = await appeler('Network.getCookies', { urls: [origine] });
    app.auth.fermer(cookies.find(cookie => cookie.name === app.auth.nomCookie).value);
    await cliquer('#dock [data-systeme="reglages"]');
    await attendre(`!${session} && !${privee} && Boolean(document.querySelector('.fenetre-visiteur[open]'))`);
    assert.equal(await evaluer("sessionStorage.getItem('nexus-privees')"), null);

    // La connexion explicite efface aussi un choix résiduel dans cet onglet.
    await evaluer("sessionStorage.setItem('nexus-privees', '0')");
    await connecter();
    assert.equal(await evaluer("sessionStorage.getItem('nexus-privees')"), null);
  } finally {
    await navigateur?.fermer();
    app.admin.closeAllConnections();
    if (app.admin.listening) await new Promise(resolve => app.admin.close(resolve));
    app.connexions?.fermer?.();
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
