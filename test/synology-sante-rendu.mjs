// Recette manuelle avec une installation Playwright déjà présente hors du dépôt.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { Duplex } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { donnees } from './fixtures/synology-sante.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { exigerNavigateur, argumentsChromium } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Santé Synology', { playwright: true });

const { chromium } = PLAYWRIGHT;
const dossier = await mkdtemp(join(tmpdir(), 'nexus-120-donnees-'));
const images = await mkdtemp(join(tmpdir(), 'nexus-120-captures-'));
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
  // route.fulfill n’accepte pas fidèlement plusieurs Set-Cookie dans un objet ; rétablir chacun dans le contexte de test.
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
d.pages = [{ id: 'public-120', elements: [{ type: 'systeme', id: 'reglages', col: 0, lig: 0, w: 1, h: 1 }] },
  { id: 'prive-120', prive: true, elements: [] }];
function placer(id, type, config, col, lig, w, h, page = 1) {
  d.widgets[id] = { label: 'Synology DS1813+', type, config };
  d.pages[page].elements.push({ type: 'widget', id, col, lig, w, h });
}
placer('syno-petit', 'prive-appareil', { appareil: 'synology' }, 0, 0, 2, 2);
placer('syno-moyen', 'prive-appareil', { appareil: 'synology' }, 2, 0, 4, 2);
placer('syno-grand', 'disques', { source: 'synology' }, 0, 2, 4, 4);
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(d));
// En portrait, la grande carte occupe quatre hautes lignes. Ces réseaux fictifs
// donnent assez de sections pour exercer le défilement au clavier dans les deux orientations.
const utilisation = donnees['SYNO.Core.System.Utilization'];
const donneesRecette = { ...donnees, 'SYNO.Core.System.Utilization': { ...utilisation,
  network: [...utilisation.network, ...Array.from({ length: 8 }, (_, i) => ({ device: 'eth' + (i + 1), rx: 100, tx: 200 }))],
} };
const sourcesPrivees = creerSourcesPrivees({
  env: { SYNOLOGY_URL: 'https://dsm.example.test', SYNOLOGY_USERNAME: 'recette-dsm', SYNOLOGY_PASSWORD: 'fictif-local' },
  appelerHttp: async (url) => {
    assert.equal(url.origin, 'https://dsm.example.test');
    if (url.pathname.endsWith('/auth.cgi')) return Response.json({ success: true, data: { sid: 'session-fictive-dsm' } });
    const api = url.searchParams.get('api');
    return Response.json({ success: Object.hasOwn(donneesRecette, api), data: donneesRecette[api] });
  },
});
application = creerApplication({
  dossierDonnees: dossier, sourcesPrivees, env: { DEV: '1', EXIGER_2FA: '0' },
  journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; },
});
assert.ok((await application.auth.installer(code, motDePasse, utilisateur)).ok);

const origine = 'http://127.0.0.1:8081';
const originePublique = 'http://127.0.0.1:8080';
for (const [width, height] of [[1920, 1080], [1080, 1920]]) {
  for (const colorScheme of ['light', 'dark']) {
    const nom = width + 'x' + height + '-' + colorScheme;
    const navigateur = await chromium.launch({ args: argumentsChromium() });
    try {
      const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce' });
      const page = await contexte.newPage();
      await page.addLocatorHandler(page.locator('dialog.nouveautes-feuille[open]'),
        (feuille) => feuille.getByRole('button', { name: 'J’ai vu' }).click());
      page.setDefaultTimeout(8000);
      const erreurs = [];
      page.on('pageerror', (e) => erreurs.push(e.message));
      await page.route('**/*', (r) => [origine, originePublique].includes(new URL(r.request().url()).origin) ? repondreSansPort(r) : r.abort());
      await page.goto(originePublique);
      const publicReel = await page.evaluate(async () => {
        const d = await (await fetch('/api/disposition')).json();
        return [Object.keys(d.widgets), (await fetch('/api/widget/disques/synology')).status,
          (await fetch('/admin/api/prive/serveur/synology')).status];
      });
      // La route publique des baies est explicitement autorisée par la vitrine, même si cette disposition n'y pose aucun widget.
      assert.deepEqual(publicReel, [[], 200, 404]);
      await page.goto(origine);
      assert.equal(await page.evaluate(async () => (await fetch('/admin/api/prive/serveur/synology')).status), 401);
      const statut = await page.evaluate(async (data) => (await fetch('/admin/api/connexion', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      })).status, { utilisateur, motDePasse });
      assert.equal(statut, 200);
      await page.evaluate(() => sessionStorage.setItem('nexus-privees', '1'));
      await page.goto(origine);
      await page.locator('body.session-ouverte').waitFor();
      assert.equal(await page.locator('body').evaluate((e) => e.classList.contains('sombre')), colorScheme === 'dark');
      await page.locator('#points button.point:not(.nouvelle)').nth(1).click();
      for (const id of ['syno-petit', 'syno-moyen', 'syno-grand']) {
        const carte = page.locator('[data-id="' + id + '"].equipement-synology');
        await carte.waitFor();
        if (id === 'syno-grand') await carte.getByText('Baie 1', { exact: true }).waitFor();
        else {
          const premiereBaie = carte.locator('.synology-baies .baie').first();
          await premiereBaie.waitFor();
          assert.match(await premiereBaie.getAttribute('aria-label'), /^Baie 1 · /);
        }
        assert.ok(await carte.locator('.equipement-interieur').evaluate((e) =>
          e.scrollWidth <= e.clientWidth + 1 && (e.closest('.synology-compact') ? e.scrollHeight <= e.clientHeight + 1 : true)));
        assert.equal(await carte.locator('h3').evaluate((e) => getComputedStyle(e).fontSize), '12px');
      }
      const grand = page.locator('[data-id="syno-grand"].equipement-synology');
      for (const texte of ['Volume 1', 'Baie 1', 'Secteurs réalloués', 'Conseiller de sécurité', 'Réseau eth0', 'Mises à jour DSM']) {
        assert.equal(await grand.getByText(texte, { exact: true }).count(), 1);
      }
      await page.waitForFunction(() => {
        const e = document.querySelector('[data-id="syno-grand"]');
        return e && !e.closest('[inert]') && Number(getComputedStyle(e.closest('.page')).opacity) >= 0.98;
      });
      await page.screenshot({ animations: 'disabled', path: join(images, nom + '.png') });
      const contenu = grand.locator('.equipement-interieur');
      assert.ok(await contenu.evaluate(e => e.scrollHeight > e.clientHeight + 1), nom + ' · le détail doit défiler');
      await contenu.focus();
      assert.ok(await contenu.evaluate((e) => document.activeElement === e));
      await page.keyboard.press('End');
      await page.waitForFunction(() => {
        const e = document.activeElement;
        return e?.scrollTop > 0 && e.scrollHeight - e.clientHeight - e.scrollTop <= 1;
      });
      assert.ok(await grand.getByText('Secteurs réalloués', { exact: true }).evaluate((e) => {
        const cible = e.getBoundingClientRect(), cadre = e.closest('.equipement-interieur').getBoundingClientRect();
        return cible.top >= cadre.top && cible.bottom <= cadre.bottom;
      }));
      await grand.screenshot({ path: join(images, nom + '-details.png') });
      assert.deepEqual(erreurs, []);
      console.log(nom + ' vérifié');
    } finally {
      await navigateur.close();
    }
  }
}
console.log('Captures ' + images);
