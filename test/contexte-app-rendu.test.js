import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import test from 'node:test';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { creerApplication } from './serveur-fixture.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();

test('Calendrier et Maison reprennent leur vue depuis le portail et respectent la destination explicite', { skip: !chromium }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-contexte-'));
  const app = creerApplication({ modulesActifs: ['maison', 'calendrier'], dossierDonnees: dossier, env: { DEV: '1' }, role: 'tout', journal() {} });
  const gerer = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gerer);
  app.admin.on('request', (req, res) => {
    if (!req.url.startsWith('/temoin-contexte.js?')) return gerer(req, res);
    res.writeHead(200, { 'Content-Type': 'application/javascript' }).end(`
      const version = new URL(import.meta.url).search;
      const { etat, setCsrf } = await import('/app/connexion.js' + version);
      const { contexteApp } = await import('/app/contexte-app.js' + version);
      setCsrf((await etat()).csrf);
      window.contexte = contexteApp({ id: 'temoin', prive: true, choix: ['Accueil', 'Section'], accueil: 'Accueil' });
      window.contexte.retenir('Section');
    `);
  });
  let navigateur;
  await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    await navigateur?.fermer();
    await app.arreterModules();
    await new Promise(ok => { app.admin.close(ok); app.admin.closeAllConnections(); });
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
  const { appeler, evaluer } = navigateur;
  const session = app.auth.creerSession();
  await appeler('Network.setCookie', { name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true });
  await appeler('Page.addScriptToEvaluateOnNewDocument', {
    source: "sessionStorage.setItem('nexus-privees', '1');",
  });
  await appeler('Page.navigate', { url: origine });
  async function attendre(expression) {
    for (let i = 0; i < 100; i++) {
      if (await evaluer(expression)) return;
      await pause(40);
    }
    assert.fail('Condition absente dans le portail : ' + expression);
  }
  await attendre("document.body?.classList.contains('pret') && document.body.classList.contains('session-ouverte')");
  const version = await evaluer("new URL(document.querySelector('script[src*=\"/app/main.js\"]').src).search");
  const calendrier = '.cal-fenetre';
  const maison = '.maison-fenetre';
  const onglet = (nom) => attendre(`document.querySelector('${maison}[open] [role="tab"][aria-selected="true"]')?.textContent === ${JSON.stringify(nom)}`);
  const vue = (nom) => attendre(`document.querySelector('${calendrier}[open] .cal-segments [aria-pressed="true"]')?.textContent === ${JSON.stringify(nom)}`);
  async function ouvrir(attributs, focus = true) {
    await evaluer(`(() => {
      const bouton = document.createElement('button');
      Object.assign(bouton.dataset, ${JSON.stringify(attributs)});
      document.getElementById('dock').append(bouton);
      bouton.dataset.lanceurRecette = 'true';
      if (${focus}) bouton.focus();
      bouton.click();
    })()`);
  }
  async function touche(key, windowsVirtualKeyCode) {
    for (const type of ['keyDown', 'keyUp']) {
      await appeler('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode });
    }
  }
  async function fermer(selecteur) {
    await touche('Escape', 27);
    await attendre(`!document.querySelector('${selecteur}')`);
  }

  await ouvrir({ systeme: 'calendrier' });
  await vue('Mois');
  await evaluer(`[...document.querySelectorAll('${calendrier} .cal-segments button')].find(b => b.textContent === 'Semaine').click()`);
  await fermer(calendrier);
  await ouvrir({ systeme: 'calendrier' });
  await vue('Semaine');
  await fermer(calendrier);

  await ouvrir({ systeme: 'maison' }, false);
  await onglet('Accueil');
  await evaluer(`document.querySelector('${maison} [aria-selected="true"]').focus()`);
  await touche('End', 35);
  await onglet('Appareils');
  await fermer(maison);
  assert.equal(await evaluer("document.activeElement.dataset.lanceurRecette === 'true' && document.activeElement.dataset.systeme === 'maison'"), true);
  await ouvrir({ systeme: 'maison' });
  await onglet('Appareils');
  await fermer(maison);
  await ouvrir({ ongletMaison: 'Lumières' });
  await onglet('Lumières');
  await fermer(maison);

  await evaluer(`(() => {
    document.getElementById('ouvrir-recherche').click();
    const champ = document.querySelector('.recherche-rapide input');
    champ.value = 'Maison';
    champ.dispatchEvent(new Event('input'));
    [...document.querySelectorAll('.recherche-action')].find(b => b.querySelector('.recherche-libelle span')?.textContent === 'Maison').click();
  })()`);
  await onglet('Appareils');
  await fermer(maison);

  await evaluer(`(async () => {
    const { choisirOuvertureApps } = await import(${JSON.stringify('/app/fenetres.js' + version)});
    await choisirOuvertureApps('fenetres');
  })()`);
  await ouvrir({ systeme: 'maison' });
  await onglet('Accueil');
  await evaluer(`document.querySelector('${maison} [aria-selected="true"]').focus()`);
  await touche('End', 35);
  await onglet('Appareils');
  await evaluer(`document.querySelector('${maison} [data-commande=reduire]').click()`);
  await attendre("document.querySelector('.dock-fenetre-reduite[aria-label=\"Restaurer Maison\"]') && !document.querySelector('.maison-fenetre[open]')");

  await evaluer(`(async () => {
    const { ouvrirMaison } = await import(${JSON.stringify('/app/modules/maison/maison.js' + version)});
    await ouvrirMaison({ piece: 'Pièce fictive supprimée' });
  })()`);
  await onglet('Lumières');
  assert.equal(await evaluer("Boolean(document.querySelector('.dock-fenetre-reduite[aria-label=\"Restaurer Maison\"]'))"), false);
  await attendre("document.querySelector('.maison-fenetre button[aria-pressed=true]') && [...document.querySelectorAll('.maison-fenetre button[aria-pressed=true]')].some(b => b.textContent === 'Toutes les pièces')");
  await fermer(maison);
  await ouvrir({ systeme: 'maison' });
  await onglet('Appareils');
  await fermer(maison);

  await evaluer(`(() => {
    const temoin = window.open('about:blank', 'session-temoin');
    const script = temoin.document.createElement('script');
    script.type = 'module';
    script.src = ${JSON.stringify(origine + '/temoin-contexte.js' + version)};
    temoin.document.head.append(script);
    window.temoinSession = temoin;
  })()`);
  await attendre("window.temoinSession.contexte?.ouvrir() === 'Section'");
  const statutDeconnexion = await evaluer(`(async () => {
    const { api } = await import(${JSON.stringify('/app/connexion.js' + version)});
    const resultat = await api('deconnexion', { method: 'POST', corps: {} });
    if (resultat.ok) dispatchEvent(new Event('session-expiree'));
    return resultat.statut;
  })()`);
  assert.equal(statutDeconnexion, 200, 'la session fictive peut se déconnecter');
  await attendre("window.temoinSession.contexte.ouvrir() === 'Accueil'");
  await evaluer('window.temoinSession.close()');
  await attendre("!document.body.classList.contains('session-ouverte')");
  await ouvrir({ systeme: 'calendrier' });
  await vue('Mois');
  await fermer(calendrier);
  await ouvrir({ systeme: 'maison' });
  assert.equal(await evaluer(`Boolean(document.querySelector('${maison}'))`), false);
});
