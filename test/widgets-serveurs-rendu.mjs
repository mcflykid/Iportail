// Recette manuelle avec une installation Playwright déjà présente hors du dépôt.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { Duplex } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { NOMS_SERVEURS, VARIANTES_WIDGETS } from '../web/public/widgets-variantes.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';

// Recette manuelle : ignorée par `npm test` (il faut un navigateur Chromium).
if (!process.env.CHROMIUM_BIN && !process.env.PLAYWRIGHT_MODULE) process.exit(0);

// Recette manuelle : Playwright et Chromium doivent déjà être installés.
if (!process.env.PLAYWRIGHT_MODULE) throw new Error('Indiquer le module Playwright existant dans PLAYWRIGHT_MODULE.');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
const dossier = await mkdtemp(join(tmpdir(), 'nexus-127-donnees-'));
const images = await mkdtemp(join(tmpdir(), 'nexus-127-captures-'));
const utilisateur = 'recette-widgets';
const motDePasse = randomBytes(24).toString('hex');
let application, code;

function dechunk(octets) {
  const morceaux = [];
  let debut = 0;
  while (debut < octets.length) {
    const fin = octets.indexOf('\r\n', debut);
    const taille = Number.parseInt(octets.toString('ascii', debut, fin), 16);
    if (!taille) break;
    debut = fin + 2;
    morceaux.push(octets.subarray(debut, debut + taille));
    debut += taille + 2;
  }
  return Buffer.concat(morceaux);
}

async function repondreSansPort(route) {
  // Même serveur HTTP et mêmes cookies, avec le transport local remplacé par un flux mémoire.
  const requete = route.request();
  const entetes = await requete.allHeaders();
  const url = new URL(requete.url());
  const corps = requete.postDataBuffer() ?? Buffer.alloc(0);
  const reponse = [];
  const socket = new Duplex({ read() {}, write(bloc, _, fin) { reponse.push(bloc); fin(); } });
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
  const fin = once(socket, 'finish');
  (url.port === '8080' ? application.publique : application.admin).emit('connection', socket);
  delete entetes['transfer-encoding'];
  const champs = Object.entries({ ...entetes, host: url.host, connection: 'close', 'content-length': corps.length });
  socket.push(Buffer.from([
    requete.method() + ' ' + url.pathname + url.search + ' HTTP/1.1',
    ...champs.map(([n, v]) => n + ': ' + v), '', '',
  ].join('\r\n')));
  if (corps.length) socket.push(corps);
  await fin;
  socket.destroy();
  const brut = Buffer.concat(reponse);
  const separation = brut.indexOf('\r\n\r\n');
  const [ligne, ...lignes] = brut.toString('latin1', 0, separation).split('\r\n');
  const entetesRecues = lignes.map((l) => {
    const i = l.indexOf(':');
    return [l.slice(0, i).toLowerCase(), l.slice(i + 1).trim()];
  });
  const cookies = entetesRecues.filter(([nom]) => nom === 'set-cookie').map(([, valeur]) => {
    const [paire, ...attributs] = valeur.split(';');
    const egal = paire.indexOf('=');
    const cookie = { name: paire.slice(0, egal).trim(), value: paire.slice(egal + 1), url: url.origin + url.pathname };
    for (const attribut of attributs) {
      const [cle, ...reste] = attribut.trim().split('=');
      const valeurAttribut = reste.join('=').trim();
      if (cle.toLowerCase() === 'path' && valeurAttribut.startsWith('/')) {
        if (cookie.domain) cookie.path = valeurAttribut;
        else cookie.url = url.origin + valeurAttribut;
      }
      if (cle.toLowerCase() === 'domain' && valeurAttribut) { delete cookie.url; cookie.domain = valeurAttribut; cookie.path ??= '/'; }
      if (cle.toLowerCase() === 'max-age' && /^-?\d+$/.test(valeurAttribut)) cookie.expires = Date.now() / 1000 + Number(valeurAttribut);
      if (cle.toLowerCase() === 'expires') { const date = Date.parse(valeurAttribut); if (Number.isFinite(date)) cookie.expires = date / 1000; }
      if (cle.toLowerCase() === 'secure') cookie.secure = true;
      if (cle.toLowerCase() === 'httponly') cookie.httpOnly = true;
      if (cle.toLowerCase() === 'samesite' && ['strict', 'lax', 'none'].includes(valeurAttribut.toLowerCase())) {
        cookie.sameSite = valeurAttribut[0].toUpperCase() + valeurAttribut.slice(1).toLowerCase();
      }
    }
    return cookie;
  });
  const headers = Object.fromEntries(entetesRecues.filter(([nom]) => nom !== 'set-cookie'));
  // route.fulfill fusionne ou écrase les Set-Cookie répétés : restituer chaque cookie au navigateur avant la réponse.
  if (cookies.length) await requete.frame().page().context().addCookies(cookies);
  const donnees = brut.subarray(separation + 4);
  const body = headers['transfer-encoding'] === 'chunked' ? dechunk(donnees) : donnees;
  delete headers['transfer-encoding'];
  delete headers.connection;
  await route.fulfill({ status: Number(ligne.split(' ')[1]), headers, body });
}

const d = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
d.reglages.apparence = 'automatique';
d.reglages.apparenceAuto = { mode: 'systeme' };
d.reglages.aujourdhui = [];
d.widgets = {};
d.piles = {};
d.pages = [{ id: 'public', elements: [] }];

const variantes = VARIANTES_WIDGETS['prive-serveur'];
const emplacements = {
  nexus: [[0, 0, 2, 2], [4, 0, 6, 4], [0, 2, 4, 4], [4, 4, 4, 2]],
  synology: [[0, 0, 4, 2], [0, 2, 4, 4], [4, 0, 6, 4], [4, 4, 4, 2]],
  freebox: [[0, 0, 4, 4], [4, 0, 4, 2], [4, 2, 4, 2], [0, 4, 2, 2]],
};
for (const machine of Object.keys(NOMS_SERVEURS)) {
  const elements = Object.entries(variantes).filter(([, v]) => v.machine === machine).map(([variante, v], i) => {
    const [col, lig, w, h] = emplacements[machine][i];
    d.widgets[variante] = { type: 'prive-serveur', label: v.nom, config: { machine, variante } };
    return { type: 'widget', id: variante, col, lig, w, h };
  });
  d.pages.push({ id: machine, prive: true, elements });
}
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(d));

const m = (libelle, valeur, unite) => ({ libelle, valeur, unite });
const section = (titre, ...mesures) => ({ titre, mesures });
const date = Date.now();
const disques = (n) => Array.from({ length: n }, (_, i) => ({
  position: i + 1, modele: 'Disque SATA', etat: i === 2 ? 'attention' : 'ok', temperature: 33 + i,
}));
const commun = [m('Processeur', 25, '%'), m('RAM', 48, '%'), m('En service', 180_000, 's'),
  m('Démarrage', date - 180_000_000, 'date')];
const cartes = {
  nexus: { mesures: [...commun, m('Temp. CPU', 43, '°C'), m('Charge 5m', 0.34), m('RAID', 'Normal')],
    sections: [section('Ventilation', m('Ventilo 1', 990, 'tr/min')), section('Réseau', m('Réception', 600000, 'o/s'), m('Émission', 0, 'o/s'))],
    volumes: [{ nom: 'Configuration', utilise: 180e9, libre: 320e9, total: 500e9 }, { nom: 'Données', utilise: 15e12, libre: 9e12, total: 24e12 }],
    disques: disques(9) },
  synology: { mesures: [...commun, m('Temp. NAS', 41, '°C'), m('RAID', 'Dégradé')], disques: disques(8),
    sections: [section('Conseiller de sécurité', m('État', 'À surveiller'), m('Alertes', 2)), section('Mises à jour DSM', m('État', 'Disponible'))],
    volumes: [{ position: 1, utilise: 19.37e12, libre: 1.63e12, total: 21e12, etat: 'attention', raid: 'RAID 6', reconstruction: 36 }] },
  freebox: { mesures: [m('Débit ↓', 3_700_000, 'o/s'), m('Débit ↑', 420_000, 'o/s'), m('Manqués', 0), m('Démarrage', date - 180_000_000, 'date')],
    sections: [
      section('Températures', ...['CP maître', 'CPU AP', 'CP esclave', 'Sonde 1', 'Sonde 2', 'Sonde 3'].map((nom, i) => m(nom, 42 + i, '°C'))),
      section('Ventilation', m('Ventilo 1', 975, 'tr/min'), m('Ventilo 2', 0, 'tr/min')),
      section('Disque', m('Libre (o)', 770e9, 'o'), m('Temp. HDD', 43, '°C')),
      section('Appareils', m('En ligne', 11), m('Wi-Fi', 7), m('Ethernet', 4)),
    ] },
};
cartes.synology.disques[1].smart = { etat: 'ok', vieRestante: 79, secteursRealloues: 0 };

const points = (v, amplitude) => Array.from({ length: 25 }, (_, i) => ({ date: date - (24 - i) * 120_000,
  valeurs: [v + amplitude * Math.sin(i * .9), v * .4 + amplitude * .4 * Math.cos(i * .7)] }));
const series = (noms, unite) => noms.map((nom) => ({ nom, unite }));
const sourcesPrivees = creerSourcesPrivees({ env: {} });
const lire = sourcesPrivees.lire.bind(sourcesPrivees);
sourcesPrivees.lire = (nom, arg) => {
  if (nom === 'serveur') return cartes[arg];
  if (nom === 'service' && arg === 'freebox') {
    return { valeurs: [m('Historique des débits', points(3_000_000, 1_000_000))] };
  }
  return lire(nom, arg);
};
application = creerApplication({
  dossierDonnees: dossier, sourcesPrivees, env: { DEV: '1', EXIGER_2FA: '0' },
  journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; },
});
assert.ok((await application.auth.installer(code, motDePasse, utilisateur)).ok);
application.supervision.lire = (nom) => nom === 'temperatures'
  ? { series: series(['Disque SATA', 'Processeur'], '°C'), points: points(55, 14) }
  : { series: series(['Réception', 'Émission'], 'o/s'), points: points(3_000_000, 1_000_000) };

const origine = 'http://127.0.0.1:8081', publicOrigine = 'http://127.0.0.1:8080';
const taillesRecette = process.env.WIDGETS_VUEPORT === '430' ? [[430, 932]]
  : process.env.WIDGETS_VUEPORT === '1280' ? [[1280, 800]]
  : [[1280, 800], [1920, 1080], [1080, 1920], [430, 932]];
  for (const [width, height] of taillesRecette) {
    for (const colorScheme of ['light', 'dark']) {
      const nom = width + 'x' + height + '-' + colorScheme;
      const navigateur = await chromium.launch({ args: ['--single-process', '--no-zygote'] });
      let page;
      try {
        const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce', hasTouch: width === 430 });
        page = await contexte.newPage();
        page.setDefaultTimeout(7000);
        const erreurs = [];
        page.on('pageerror', (e) => erreurs.push(e.message));
        await page.route('**/*', (r) => [origine, publicOrigine].includes(new URL(r.request().url()).origin) ? repondreSansPort(r) : r.abort());
        await page.goto(publicOrigine);
        assert.deepEqual(await page.evaluate(async () => {
          const d = await (await fetch('/api/disposition')).json();
          const codes = await Promise.all(['nexus', 'synology', 'freebox'].map(async (id) => (await fetch('/admin/api/prive/serveur/' + id)).status));
          return [Object.keys(d.widgets), codes];
        }), [[], [404, 404, 404]]);
        await page.goto(origine);
        assert.equal(await page.evaluate(async () => (await fetch('/admin/api/prive/serveur/nexus')).status), 401);
        assert.equal(await page.evaluate(async (data) => (await fetch('/admin/api/connexion', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
        })).status, { utilisateur, motDePasse }), 200);
        await page.evaluate(() => sessionStorage.setItem('nexus-privees', '1'));
        await page.goto(origine);
        await page.locator('body.session-ouverte').waitFor();
        assert.equal(await page.locator('body').evaluate((e) => e.classList.contains('sombre')), colorScheme === 'dark');
        let fondWidgetCommun;
        const cartesPage = {
          nexus: ['Charge 5m', 'Configuration', 'Températures · 1 h', 'Trafic · 1 h'],
          synology: ['Dégradé', 'RAID 6', 'Baie 1', 'Conseiller de sécurité'],
          freebox: ['Trafic · 1 h', 'CP esclave', 'Appels manqués', 'Ethernet'],
        };
        for (const [i, [machine, attentes]] of Object.entries(cartesPage).entries()) {
          const point = page.locator('#points button.point:not(.nouvelle)').nth(i + 1);
          if (width === 430) {
            const rect = await point.boundingBox();
            await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
          } else await point.click();
          // L’application anime le carrousel; fixer la position de la page évite de dépendre du minutage
          // du scroll lisse dans cette recette de rendu, puis synchronise l’état clavier de la page.
          await page.evaluate((rang) => {
            const zone = document.querySelector('#pages');
            zone.scrollTo({ left: rang * zone.clientWidth, behavior: 'instant' });
            zone.dispatchEvent(new Event('scroll'));
          }, i + 1);
          try {
            await page.waitForFunction((nom) => {
              const page = document.querySelector(`[data-page-id="${nom}"]`);
              if (!page || page.inert || Number(getComputedStyle(page).opacity) < .98) return false;
              const r = page.getBoundingClientRect();
              return Math.abs(r.left) < 2 && r.width > 0;
            }, machine);
          } catch (erreur) {
            console.log('page timeout state', machine, await page.evaluate(() => ({ session: document.body.classList.contains('session-ouverte'),
              priveesRetenues: sessionStorage.getItem('nexus-privees'), points: document.querySelectorAll('#points button.point:not(.nouvelle)').length,
              scrollLeft: document.querySelector('#pages').scrollLeft, scroll: [document.querySelector('#pages').clientWidth, document.querySelector('#pages').scrollWidth],
              boutons: [...document.querySelectorAll('#points button')].map((b) => [b.getAttribute('aria-label'), b.dataset.pageCible, b.className]),
              pages: [...document.querySelectorAll('.page[data-page-id]')].map((p) => [p.dataset.pageId, p.inert, getComputedStyle(p).opacity, Math.round(p.getBoundingClientRect().left)]) })));
            console.log('direct target click', await page.evaluate(async () => {
              const pages = document.querySelector('#pages'), bouton = document.querySelector('#points [data-page-cible="1"]');
              const avant = pages.scrollLeft; bouton.click(); await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              return { avant, apres: pages.scrollLeft, actif: [...document.querySelectorAll('.page[data-page-id]')].find((p) => !p.inert)?.dataset.pageId };
            }));
            throw erreur;
          }
          const widgets = page.locator(`.serveur-variante[data-machine="${machine}"]`);
          for (const [j, attendu] of attentes.entries()) {
            const variante = Object.keys(variantes).filter((id) => variantes[id].machine === machine)[j];
            const widget = widgets.and(page.locator(`[data-id="${variante}"]`));
            await widget.getByText(attendu, { exact: true }).first().waitFor();
            if (machine === 'synology' && variante === 'synology-disques') {
              const etatBaie = widget.locator('.serveur-baies button small').first();
              const couleurEtat = await etatBaie.evaluate((e) => getComputedStyle(e).color);
              const couleurTexte = await widget.evaluate((e) => getComputedStyle(e).color);
              assert.equal(couleurEtat, couleurTexte, 'l’état de baie doit garder le contraste du texte principal');
            }
            const fondWidget = await widget.evaluate((e) => getComputedStyle(e).backgroundColor);
            if (fondWidgetCommun === undefined) fondWidgetCommun = fondWidget;
            else assert.equal(fondWidget, fondWidgetCommun, 'les identités des machines ne doivent pas réintroduire des fonds colorés');
            assert.ok(await widget.locator('.serveur-corps').evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
            assert.equal(await widget.locator('h3').evaluate((e) => getComputedStyle(e).fontSize), '14px');
            if (machine === 'freebox' && variante === 'freebox-thermique') {
              const dernier = widget.locator('.serveur-mesures dd').nth(5);
              await dernier.waitFor();
              const mesure = await dernier.evaluate((e) => {
                const corps = e.closest('.serveur-corps');
                const valeur = e.getBoundingClientRect(), limite = corps.getBoundingClientRect();
                return { texte: e.textContent.trim(), valeur: [valeur.top, valeur.bottom], limite: [limite.top, limite.bottom], hauteur: corps.clientHeight, defilement: corps.scrollHeight };
              });
              assert.equal(mesure.texte, '47 °C');
              assert.ok(mesure.valeur[1] <= mesure.limite[1] + 1, JSON.stringify(mesure));
              assert.ok(mesure.valeur[0] >= mesure.limite[0] - 1, JSON.stringify(mesure));
            }
            if (width === 430) await widget.screenshot({ path: join(images, nom + '-' + await widget.getAttribute('data-variante') + '.png') });
          }
          if (machine === 'synology') {
            const chassis = widgets.and(page.locator('[data-variante="synology-disques"]'));
            assert.equal(await chassis.locator('.serveur-baies > *').count(), 8);
            assert.equal(await chassis.getByText('Vie restante', { exact: true }).count(), 0);
            const baie = chassis.getByRole('button', { name: /^Baie 2 ·/ });
            await baie.focus();
            await page.keyboard.press('Enter');
            await chassis.getByText('Vie restante', { exact: true }).waitFor();
            assert.equal(await baie.getAttribute('aria-pressed'), 'true');
            assert.equal(await chassis.getByText('79 %', { exact: true }).count(), 1);
          }
          await page.screenshot({ animations: 'disabled', path: join(images, nom + '-' + machine + '.png') });
        }
        if (width === 1920 && colorScheme === 'light') {
          await page.locator('#points button.point:not(.nouvelle)').nth(1).click();
          await page.locator('#cadenas').click();
          const barre = page.locator('#barre');
          await barre.getByRole('button', { name: 'Modifier l’écran d’accueil', exact: true }).click();
          await page.locator('#menu-personnaliser').getByRole('button', { name: 'Ajouter un widget', exact: true }).click();
          const panneau = page.locator('#panneau');
          const actif = panneau.locator('.galerie-slide[aria-hidden="false"]');
          for (const [machine, titre] of Object.entries(NOMS_SERVEURS)) {
            const nomEchappe = titre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            await panneau.getByRole('button', { name: new RegExp('^' + nomEchappe + ' : \\d+ widgets$') }).click();
            for (const [i, [id, v]] of Object.entries(variantes).filter(([, fiche]) => fiche.machine === machine).entries()) {
              if (i) await panneau.getByRole('button', { name: 'Widget suivant' }).click();
              await actif.locator('.galerie-nom').getByText(v.nom, { exact: true }).waitFor();
              const apercu = actif.locator(`[data-variante="${id}"]`);
              await apercu.locator('.serveur-corps > :first-child').first().waitFor();
              assert.equal(await apercu.getByText('Chargement…', { exact: true }).count(), 0);
              const tailles = panneau.locator('.galerie-tailles button');
              for (const [index, [w, h]] of v.tailles.entries()) {
                await tailles.nth(index).click();
                const format = w === 2 ? 'petit' : w === 6 ? 'large' : h >= 4 ? 'grand' : 'moyen';
                await page.waitForFunction(({ id, format }) =>
                  document.querySelector(`#panneau .galerie-slide[aria-hidden="false"] [data-variante="${id}"]`)?.getAttribute('data-format') === format,
                { id, format });
                assert.equal(await apercu.getAttribute('data-format'), format);
              }
            }
          }
          await panneau.getByRole('button', { name: /^Serveur : \d+ widgets$/ }).click();
          await panneau.getByRole('button', { name: 'Ajouter le widget', exact: true }).click();
          await panneau.getByText('Ajouté à la page.').waitFor();
          await panneau.getByRole('button', { name: 'Fermer', exact: true }).click();
          const ajoute = page.locator('[data-page-id="nexus"] .serveur-variante[data-variante="nexus-resume"]:not([data-id="nexus-resume"])');
          await ajoute.waitFor();
          const id = await ajoute.getAttribute('data-id');
          await ajoute.press('Enter');
          await panneau.getByRole('radiogroup', { name: 'Variante du widget' }).getByRole('radio', { name: 'Réseau', exact: true }).click();
          await page.locator(`[data-id="${id}"][data-variante="nexus-reseau"]`).waitFor();
          await page.keyboard.press('Escape');
          await panneau.waitFor({ state: 'hidden' });
          await barre.getByRole('button', { name: 'Terminer', exact: true }).click();
          await page.waitForFunction(async (id) => {
            const r = await fetch('/admin/api/disposition');
            if (!r.ok) return false;
            const d = await r.json();
            const e = d.pages?.find((p) => p.id === 'nexus')?.elements.find((e) => e.id === id);
            return e?.w === 4 && e?.h === 2 && d.widgets[id].config.variante === 'nexus-reseau';
          }, id);
        }
        assert.deepEqual(erreurs, []);
        console.log(nom + ' vérifié');
      } finally {
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        await navigateur.close();
      }
    }
  }
console.log('Captures ' + images);
