// Disposition fictive avec chaque type de widget ; relevés absents (les en-têtes ne dépendent pas des données).
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();
// [id, type, config, largeur, hauteur]
const WIDGETS = [
  ['w-horloge', 'horloge', { variante: 'ville', fuseau: 'Europe/Paris' }, 4, 2],
  ['w-sorties', 'sorties', {}, 4, 2],
  ['w-actualites', 'actualites', {}, 4, 2],
  ['w-lecture', 'lecture', {}, 4, 2],
  ['w-recents', 'media-recents', {}, 4, 2],
  ['w-livres', 'media-livres', {}, 4, 2],
  ['w-classement', 'media-classement', {}, 4, 2],
  ['w-historique', 'media-historique', {}, 4, 2],
  ['w-disques', 'disques', {}, 4, 2],
  ['w-disques-nas', 'disques', { source: 'synology' }, 4, 2],
  ['w-cpu', 'prive-stats-cpu', { fenetre: '24h' }, 4, 2],
  ['w-memoire', 'prive-stats-memoire', { fenetre: '24h' }, 4, 2],
  ['w-reseau', 'prive-stats-reseau', { fenetre: '24h' }, 4, 2],
  ['w-temperatures', 'prive-stats-temperatures', { fenetre: '24h' }, 4, 4],
  ['w-debits', 'prive-serveur', { variante: 'freebox-debits', machine: 'freebox' }, 4, 2],
  ['w-playstation', 'prive-appareil', { appareil: 'playstation' }, 4, 2],
  ['w-xbox', 'prive-appareil', { appareil: 'xbox' }, 4, 2],
  ['w-appletv', 'prive-appareil', { appareil: 'appletv' }, 4, 2],
  ['w-imprimante', 'prive-appareil', { appareil: 'imprimante' }, 4, 2],
  ['w-electricite', 'prive-appareil', { appareil: 'enedis' }, 4, 2],
  ['w-lumieres', 'prive-lumieres', {}, 4, 2],
  ['w-camera', 'prive-camera', {}, 4, 2],
  ['w-consommation', 'prive-consommation', {}, 2, 2],
  ['w-services', 'prive-services', {}, 4, 2],
  ['w-sante', 'prive-conteneurs-sante', {}, 4, 2],
  ['w-plex', 'prive-conteneur', { conteneur: 'plex' }, 4, 2],
  ['w-sonarr', 'prive-conteneur', { conteneur: 'sonarr' }, 4, 2],
  ['w-inconnu', 'prive-conteneur', { conteneur: 'exemple-fictif' }, 4, 2],
];

async function disposition() {
  const base = JSON.parse(await readFile(new URL('./exemples/disposition-conteneurs.json', import.meta.url), 'utf8'));
  base.widgets = Object.fromEntries(WIDGETS.map(([id, type, config]) => [id, { type, label: 'Exemple ' + id.slice(2), config }]));
  // Rangement en étagères sur des pages de 8 colonnes et 6 rangées.
  const pages = [];
  let page = null, col = 0, lig = 0, hauteur = 0;
  for (const [id, , , w, h] of WIDGETS) {
    if (!page || col + w > 8) { col = 0; lig += hauteur; hauteur = 0; }
    if (!page || lig + h > 6) { page = { id: 'page-' + pages.length, prive: true, elements: [] }; pages.push(page); col = 0; lig = 0; hauteur = 0; }
    page.elements.push({ id, type: 'widget', col, lig, w, h });
    col += w; hauteur = Math.max(hauteur, h);
  }
  base.pages = [...pages, { id: 'page-accueil', elements: [] }];
  return base;
}

test('chaque widget aligne son titre à gauche sans pictogramme', { skip: !chromium }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'icones-widgets-'));
  await writeFile(join(dossier, 'disposition.json'), JSON.stringify(await disposition()));
  const app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
  const gerer = app.admin.listeners('request')[0];
  const date = '2026-11-24';
  let releve = { aujourdhui: date, lampes: [{ prise: false, jours: [{ date, wh: 20, estimee: true }] }] };
  app.admin.removeListener('request', gerer);
  app.admin.on('request', (req, res) => {
    if (req.url === '/admin/api/prive/maison/energie') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(releve));
    } else gerer(req, res);
  });
  let navigateur;
  await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    await navigateur?.fermer();
    await app.arreterModules?.();
    await new Promise((ok) => { app.admin.close(ok); app.admin.closeAllConnections(); });
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
  const { appeler, evaluer } = navigateur;
  const session = app.auth.creerSession();
  await appeler('Network.setCookie', { name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true });
  await appeler('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 1, mobile: false });
  await appeler('Page.navigate', { url: origine + '/' });
  for (let i = 0; i < 150 && !(await evaluer("document.body?.classList.contains('pret') && document.body.classList.contains('session-ouverte')")); i++) await pause(40);
  const consommation = '#pages [data-id="w-consommation"]';
  assert.equal(await evaluer(`document.querySelector('${consommation}').getBoundingClientRect().width`), 0);
  releve = { aujourdhui: date, lampes: [{ prise: true, jours: [{ date, wh: 0 }] }] };
  assert.equal(await evaluer(`(async () => {
    const entree = performance.getEntriesByType('resource').find((r) => r.name.includes('/app/rafraichissement.js'));
    const { relireSource } = await import(entree?.name ?? '/app/rafraichissement.js');
    for (let i = 0; i < 50; i++) {
      if (relireSource('/admin/api/prive/maison/energie')) return true;
      await new Promise((ok) => setTimeout(ok, 40));
    }
    return false;
  })()`), true);
  for (let i = 0; i < 100 && !(await evaluer(`document.querySelector('${consommation}').offsetWidth > 0`)); i++) await pause(40);
  assert.match(await evaluer(`document.querySelector('${consommation}').innerText`), /Prises\s*0 Wh/);
  await pause(800);
  // Le widget de lecture n’a d’en-tête qu’une fois ses données reçues : rendu avec des données fictives (aucune lecture en cours).
  assert.equal(await evaluer(`(async () => { const { rendreLecture } = await import('/app/widget-lecture.js');
    const corps = document.querySelector('#pages [data-id="w-lecture"] .lec-corps');
    corps.replaceChildren(...rendreLecture({ lectures: [], demo: true }, 'moyen')); return corps.querySelector('header h3 span')?.textContent; })()`), 'Plex - Diffusion');
  await evaluer(`(async () => {
    const entreeConnexion = performance.getEntriesByType('resource').find((r) => r.name.includes('/app/connexion.js'));
    const { setCsrf } = await import(entreeConnexion?.name ?? '/app/connexion.js');
    const etat = await (await fetch('/admin/api/etat')).json();
    setCsrf(etat.csrf);
    const charger = window.fetch;
    window.fetch = (...args) => String(args[0]).endsWith('/admin/api/prive/service/appletv')
      ? Promise.resolve(Response.json({ demo: false, telecommande: true, valeurs: [{ libelle: 'État', valeur: 'Veille' }] }))
      : charger(...args);
    const { monter } = await import('/app/modules/appletv/widgets/appletv.js');
    const carte = document.createElement('article');
    carte.className = 'carte verre-reflet';
    monter(carte, { label: 'Apple TV' }, { w: 4, h: 2 });
    carte.id = 'temoin-appletv';
    carte.style.cssText = 'position:fixed;inset:10px auto auto 10px;width:280px;height:140px';
    document.body.prepend(carte);
  })()`);
  for (let i = 0; i < 50 && !(await evaluer(`!!document.querySelector('#temoin-appletv .telecommande-raccourci')`)); i++) await pause(40);
  assert.equal(await evaluer(`(() => {
    const entete = document.querySelector('#temoin-appletv > header');
    const bouton = entete.querySelector('.telecommande-raccourci');
    const etat = entete.querySelector('.appareil-etat');
    return !!bouton && etat === entete.lastElementChild && bouton.getBoundingClientRect().right <= etat.getBoundingClientRect().left;
  })()`), true, 'la pastille Apple TV est à droite du bouton de télécommande');
  await evaluer(`document.querySelector('#temoin-appletv').remove()`);
  const badgesEnEdition = await evaluer(`(async () => {
    const { fabriquerWidget } = await import('/app/widgets.js');
    const recouvrements = [];
    document.body.classList.add('edition');
    for (const appareil of ['playstation', 'xbox', 'appletv']) {
      for (const w of [2, 4]) {
        const carte = fabriquerWidget({ type: 'prive-appareil', config: { appareil }, label: appareil }, { w, h: 2, rafraichir: false });
        carte.style.cssText = 'position:fixed;top:10px;left:10px;height:140px;width:' + (w * 70) + 'px';
        document.body.append(carte);
        for (let i = 0; i < 100 && !carte.querySelector('.appareil-etat'); i++) await new Promise((ok) => setTimeout(ok, 20));
        const pastille = carte.querySelector('.appareil-etat')?.getBoundingClientRect();
        if (!pastille || carte.querySelector('.widget-verrou-prive')) recouvrements.push(appareil + ' ' + w);
        carte.remove();
      }
    }
    document.body.classList.remove('edition');
    return recouvrements;
  })()`);
  assert.deepEqual(badgesEnEdition, [], 'la pastille d’état reste présente et le cadenas est retiré en édition');
  for (const theme of ['clair', 'sombre']) {
    await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
    await pause(300);
    const m = await evaluer(`(() => Object.fromEntries([...document.querySelectorAll('#pages [data-id^="w-"]')].map((n) => {
      const h3 = n.querySelector('header h3');
      if (!h3) return [n.dataset.id, null];
      const avant = getComputedStyle(h3, '::before');
      const fond = avant.content !== 'none' ? avant.backgroundImage : 'none';
      const visibles = [...h3.querySelectorAll('svg, img')].filter((x) => getComputedStyle(x).display !== 'none' && x.getBoundingClientRect().width > 0 && !x.closest('.nav, .appareil-etat'));
      const texte = document.createRange();
      texte.selectNodeContents(h3);
      const titre = texte.getBoundingClientRect();
      const carte = h3.closest('.carte');
      const marge = carte.getBoundingClientRect().left + parseFloat(getComputedStyle(carte).paddingLeft) + carte.clientLeft;
      return [n.dataset.id, {
        fond, ecart: Math.abs(titre.left - marge),
        visibles: visibles.map((x) => x.tagName + '.' + String(x.className.baseVal ?? x.className)),
      }];
    })))()`);
    for (const [id] of WIDGETS) {
      const r = m[id], ou = `${id} (${theme})`;
      assert.ok(r, `${ou} : widget rendu avec un en-tête ${JSON.stringify(m[id])}`);
      assert.equal(r.fond, 'none', ou);
      assert.deepEqual(r.visibles, [], ou);
      assert.ok(r.ecart <= 1, ou + ' : écart à gauche ' + r.ecart);
    }
  }
});
