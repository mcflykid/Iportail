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
  const headers = Object.fromEntries(lignes.map((l) => {
    const i = l.indexOf(':');
    return [l.slice(0, i).toLowerCase(), l.slice(i + 1).trim()];
  }));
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
  for (const [width, height] of [[1920, 1080], [1080, 1920], [430, 932]]) {
    for (const colorScheme of ['light', 'dark']) {
      const nom = width + 'x' + height + '-' + colorScheme;
      const navigateur = await chromium.launch({ args: ['--single-process', '--no-zygote'] });
      try {
        const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce' });
        const page = await contexte.newPage();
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
        const fonds = colorScheme === 'dark'
          ? { nexus: 'rgb(28, 40, 51)', synology: 'rgb(34, 46, 66)', freebox: 'rgb(100, 23, 42)' }
          : { nexus: 'rgb(237, 243, 247)', synology: 'rgb(231, 237, 247)', freebox: 'rgb(255, 240, 242)' };
        const cartesPage = {
          nexus: ['Charge 5m', 'Configuration', 'Températures · 1 h', 'Trafic · 1 h'],
          synology: ['Dégradé', 'RAID 6', 'Baie 1', 'Conseiller de sécurité'],
          freebox: ['Trafic · 1 h', 'CP esclave', 'Appels manqués', 'Ethernet'],
        };
        for (const [i, [machine, attentes]] of Object.entries(cartesPage).entries()) {
          await page.locator('#points button.point:not(.nouvelle)').nth(i + 1).click();
          const widgets = page.locator(`.serveur-variante[data-machine="${machine}"]`);
          for (const [j, attendu] of attentes.entries()) {
            const variante = Object.keys(variantes).filter((id) => variantes[id].machine === machine)[j];
            const widget = widgets.and(page.locator(`[data-id="${variante}"]`));
            await widget.getByText(attendu, { exact: true }).first().waitFor();
            assert.equal(await widget.evaluate((e) => getComputedStyle(e).backgroundColor), fonds[machine]);
            assert.ok(await widget.locator('.serveur-corps').evaluate((e) => getComputedStyle(e).display === 'grid' && e.scrollWidth <= e.clientWidth + 1));
            assert.equal(await widget.locator('h3').evaluate((e) => getComputedStyle(e).fontSize), '12px');
            await page.waitForFunction((nom) => {
              const page = document.querySelector(`[data-page-id="${nom}"]`);
              return page && !page.inert && Number(getComputedStyle(page).opacity) >= .98;
            }, machine);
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
          await barre.getByRole('button', { name: 'Ajouter', exact: true }).click();
          const panneau = page.locator('#panneau');
          const actif = panneau.locator('.galerie-slide[aria-hidden="false"]');
          for (const [machine, titre] of Object.entries(NOMS_SERVEURS)) {
            await panneau.getByRole('button', { name: titre + ' : 4 widgets' }).click();
            for (const [i, [id, v]] of Object.entries(variantes).filter(([, fiche]) => fiche.machine === machine).entries()) {
              if (i) await panneau.getByRole('button', { name: 'Widget suivant' }).click();
              await actif.getByText(v.nom, { exact: true }).waitFor();
              const apercu = actif.locator(`[data-variante="${id}"]`);
              await apercu.locator('.serveur-corps > :first-child').first().waitFor();
              assert.equal(await apercu.getByText('Chargement…', { exact: true }).count(), 0);
              const tailles = panneau.locator('.galerie-tailles button');
              for (const [index, [w, h]] of v.tailles.entries()) {
                await tailles.nth(index).click();
                assert.equal(await apercu.getAttribute('data-format'), w === 2 ? 'petit' : w === 6 ? 'large' : h >= 4 ? 'grand' : 'moyen');
              }
            }
            await panneau.getByRole('button', { name: 'Retour aux widgets' }).click();
          }
          await panneau.getByRole('button', { name: 'Nexus : 4 widgets' }).click();
          await panneau.getByRole('button', { name: 'Ajouter le widget', exact: true }).click();
          await panneau.getByText('Ajouté à la page.').waitFor();
          await panneau.getByRole('button', { name: 'Fermer', exact: true }).click();
          const ajoute = page.locator('[data-page-id="nexus"] .serveur-variante[data-variante="nexus-resume"]:not([data-id="nexus-resume"])');
          await ajoute.waitFor();
          const id = await ajoute.getAttribute('data-id');
          await ajoute.press('Enter');
          await panneau.getByRole('button', { name: /Variante/ }).click();
          await page.getByRole('dialog', { name: 'Variante' }).getByRole('button', { name: 'Réseau', exact: true }).click();
          await panneau.getByRole('button', { name: 'Appliquer' }).click();
          await page.locator(`[data-id="${id}"][data-variante="nexus-reseau"]`).waitFor();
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
      } finally { await navigateur.close(); }
    }
  }
console.log('Captures ' + images);
