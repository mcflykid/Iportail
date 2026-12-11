// Recette facultative : PLAYWRIGHT_MODULE=<chemin du module> node test/journal-reglages-rendu.mjs
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { creerJournalConnexions } from '../server/prive/journal-connexions.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Journal dans Réglages', { playwright: true });

const playwright = PLAYWRIGHT;
const destination = process.env.RECETTE_CAPTURES;
const avant = process.env.RECETTE_ETAPE === 'avant';
const capturerDefaut = process.env.RECETTE_ETAPE === 'defaut-fiche';
const dossier = await mkdtemp(join(tmpdir(), 'iportail-journal-rendu-'));
const fichier = join(dossier, 'journal-connexions.sqlite');
const journal = creerJournalConnexions(fichier, { horloge: () => date });
let date = Date.now() - 3_600_000;
const contexte = {
  ip: '192.0.2.14', origine: 'tunnel', appareil: 'iPhone', navigateur: 'Safari 18',
  systeme: 'iOS 18', pays: 'FR', ville: 'Ville-Exemple', region: '',
};
if (!avant) {
  for (let i = 0; i < 10; i++) {
    date += 1000;
    journal.noter('deconnexion', { ...contexte, ip: '192.0.2.' + (20 + i) }, 'compte-fictif', '', 'double');
  }
}
for (const evenement of ['visite', 'deconnexion', 'blocage', 'refus', 'connexion']) {
  date += 60_000;
  journal.noter(evenement, contexte, evenement === 'connexion' ? 'compte-fictif' : '', '', 'double');
}
journal.fermer();
if (!avant) {
  // Simule une ancienne valeur importée qui contient du balisage.
  const base = new DatabaseSync(fichier);
  base.prepare("UPDATE connexions SET region = ? WHERE evenement = 'connexion'").run('<em>Région fictive</em>');
  base.close();
  const atelier = join(dossier, 'atelier3d');
  const historique = join(atelier, 'private/vendor');
  await mkdir(historique, { recursive: true, mode: 0o700 });
  await writeFile(join(historique, 'client.json'), JSON.stringify({ app_secret: 'profil-fictif-journal' }), { mode: 0o600 });
  await chmod(atelier, 0o775);
  await writeFile(join(dossier, 'modules-catalogue.json'), JSON.stringify({ version: 1, rev: 0, installes: [], desactives: [], migrations: [] }));
}

const app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: { AUTH_DESACTIVEE: '1', SUPERVISION_ACTIVE: '0' }, journal() {} });
const traiter = app.admin.listeners('request')[0];
app.admin.removeListener('request', traiter);
let codeErreur = 0;
app.admin.on('request', (req, res) => {
  if (req.url === '/temoin') {
    return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/admin/app/fenetre-reglages.css"><body></body></html>');
  }
  if (codeErreur && req.url.startsWith('/admin/api/prive/journal-connexions')) return res.writeHead(codeErreur).end();
  return traiter(req, res);
});
try {
  await new Promise((resolve, reject) => app.admin.once('error', reject).listen(0, '127.0.0.1', resolve));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const session = app.auth.creerSession();
  if (destination) await mkdir(destination, { recursive: true });
  for (const moteur of ['chromium', 'webkit']) {
    const navigateur = await playwright[moteur].launch();
    try {
      for (const [format, width, height] of [['telephone', 390, 844], ['tablette', 820, 1180], ['paysage', 1194, 834], ['bureau', 1280, 800]]) {
        for (const theme of ['light', 'dark']) {
          const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme: theme,
            reducedMotion: 'reduce', hasTouch: format !== 'bureau' });
          try {
            await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine }]);
            const page = await contexte.newPage();
            page.setDefaultTimeout(7000);
            const erreurs = [];
            page.on('pageerror', e => erreurs.push(e.message));
            await page.goto(origine + '/temoin');
            await page.evaluate(async sombre => {
              document.body.classList.toggle('sombre', sombre);
              const module = await import('/admin/app/fenetre-reglages.js');
              const connexion = performance.getEntriesByType('resource').find(r => r.name.includes('/app/connexion.js'));
              const { setCsrf } = await import(connexion?.name || '/app/connexion.js');
              setCsrf((await (await fetch('/admin/api/etat')).json()).csrf);
              const modele = await (await fetch('/admin/api/disposition')).json();
              const fenetre = module.creerFenetre({ modele: () => modele, privees: () => true,
                ressources: () => ({ icones: [] }), conteneursInfos: () => [], conteneursConnus: () => [],
                pageActuelle: () => 0, modifie: () => false, apresFermeture() {} });
              fenetre.ouvrir('journal');
            }, theme === 'dark');
            const zone = page.getByRole('region', { name: 'Journal des connexions' });
            await zone.getByText('Connexion réussie', { exact: true }).last().waitFor();
            if (!avant) {
              await zone.getByText('Pensez à tester une sauvegarde tous les trois mois.', { exact: true }).waitFor();
              await zone.getByText(/Session courante ouverte le/).waitFor();
              for (const texte of ['Droits du dossier trop ouverts', 'Matériel MQTT historique non repris.']) {
                const ligne = zone.getByText(texte, { exact: true });
                await ligne.waitFor();
                assert.equal(await ligne.evaluate(n => n.scrollWidth <= n.clientWidth + 1), true, texte);
              }
            }
            if (destination && moteur === 'chromium' && !capturerDefaut) await page.screenshot({ path: join(destination, `journal-${avant ? 'avant' : 'apres'}-${format}-${theme}.png`) });
            const captureFiche = destination && join(destination,
              `fiche-${avant || capturerDefaut ? 'avant' : 'apres'}-${moteur}-${format}-${theme}.png`);
            if (avant || capturerDefaut) {
              await zone.getByRole('button', { name: /Connexion réussie/ }).click();
              const fiche = page.getByRole('dialog', { name: 'Connexion réussie' });
              await fiche.waitFor();
              if (captureFiche) await page.screenshot({ path: captureFiche });
              await page.keyboard.press('Escape');
              await fiche.waitFor({ state: 'detached' });
            } else {
              await verifierJournal(page, zone, code => { codeErreur = code; }, {
                tactile: format !== 'bureau', colonnes: format === 'paysage' || format === 'bureau', width, height, captureFiche,
              });
              if (format === 'bureau' && theme === 'light') await verifierReponsesDesordonnees(page, zone);
            }
            assert.deepEqual(erreurs, []);
            console.log(`${moteur} · ${format} · ${theme}`);
          } finally { await contexte.close(); }
        }
      }
    } finally { await navigateur.close(); }
  }
} finally {
  await app.arreterModules();
  if (app.admin.listening) {
    app.admin.closeAllConnections();
    await new Promise(resolve => app.admin.close(resolve));
  }
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

async function verifierJournal(page, zone, simulerErreur, { tactile, colonnes, width, height, captureFiche }) {
  const etat = zone.getByRole('status');
  const evenements = zone.locator('.journal-ligne');
  const suivants = zone.getByRole('button', { name: 'Charger les événements plus anciens' });
  const chercher = zone.getByRole('button', { name: 'Rechercher', exact: true });
  const champ = zone.getByRole('searchbox');
  const filtre = zone.getByRole('combobox', { name: 'Événement' });
  const attendreListe = async (texte, taille) => {
    await etat.getByText(texte, { exact: true }).waitFor();
    assert.equal(await evenements.count(), taille);
  };
  await attendreListe('16 événements · 10 lignes affichées', 10);
  assert.equal(await zone.getByRole('navigation', { name: 'Pages du journal' }).count(), 0);
  assert.equal(await zone.evaluate((n) => {
    const a = n.querySelector('.journal-apercu').getBoundingClientRect();
    const e = n.querySelector('.journal-evenements').getBoundingClientRect();
    return a.right <= e.left && Math.abs(a.top - e.top) <= 1;
  }), colonnes, 'Aperçu et Événements côte à côte en paysage et sur bureau');
  if (colonnes) {
    await suivants.waitFor();
    assert.deepEqual(await zone.evaluate(n => {
      const liste = n.querySelector('.journal-defilement');
      const panneau = n.closest('.ios-detail-contenu');
      const commandes = n.querySelector('.journal-commandes').getBoundingClientRect();
      return { listeDefilante: liste.scrollHeight > liste.clientHeight,
        panneauFixe: panneau.scrollHeight <= panneau.clientHeight + 1,
        commandesVisibles: commandes.top >= liste.getBoundingClientRect().bottom && commandes.bottom <= panneau.getBoundingClientRect().bottom };
    }), { listeDefilante: true, panneauFixe: true, commandesVisibles: true },
    'seuls les événements défilent et le chargement reste visible');
  }
  assert.deepEqual(await zone.getByRole('row', { name: /Connexions réussies/ }).getByRole('cell').allTextContents(), ['1', '1']);
  assert.match(await zone.locator('.journal-derniere').filter({ hasText: /session administrateur active/ }).textContent(), /1 session administrateur active/);
  assert.match(await zone.locator('.journal-derniere').filter({ hasText: /Session courante ouverte le/ }).textContent(), /Session courante ouverte le/);
  assert.equal(await zone.locator('.journal-bilan').getByRole('row').count(), 5);
  assert.equal(await zone.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, 'largeur de la liste');
  assert.deepEqual(await zone.locator('button:visible, input:visible, select:visible').evaluateAll(
    commandes => commandes.map(c => [c.getAttribute('aria-label') || c.textContent, c.getBoundingClientRect().height])
      .filter(([, hauteur]) => hauteur < 44)), [], 'cibles de 44 px');

  // Un échec pendant le chargement des événements anciens garde les lignes déjà affichées.
  const premieres = await evenements.allTextContents();
  simulerErreur(503);
  try {
    await suivants.focus();
    await page.keyboard.press('Enter');
    await etat.getByText('Impossible de charger les événements plus anciens.', { exact: true }).waitFor();
    assert.deepEqual(await evenements.allTextContents(), premieres);
  } finally { simulerErreur(0); }
  const reessayer = zone.getByRole('button', { name: 'Réessayer' });
  assert.equal(await reessayer.evaluate(n => n === document.activeElement), true);
  const lot = page.waitForRequest(r => new URL(r.url()).searchParams.has('avant'));
  await page.keyboard.press('Enter');
  assert.equal(new URL((await lot).url()).searchParams.get('limite'), '10');
  await attendreListe('16 événements', 16);
  assert.deepEqual((await evenements.allTextContents()).slice(0, 10), premieres);
  assert.equal(await evenements.nth(10).evaluate(n => n === document.activeElement), true);
  assert.equal(await suivants.count(), 0);

  const premiere = zone.getByRole('button', { name: /Connexion réussie/ });
  await premiere.focus();
  await page.keyboard.press('Enter');
  const fiche = page.getByRole('dialog', { name: 'Connexion réussie' });
  await fiche.waitFor();
  if (captureFiche) await page.screenshot({ path: captureFiche });
  const rectangle = await fiche.boundingBox();
  assert.ok(Math.abs(rectangle.x * 2 + rectangle.width - width) <= 2, 'centrée horizontalement');
  assert.ok(Math.abs(rectangle.y * 2 + rectangle.height - height) <= 2, 'centrée verticalement');
  const filets = await fiche.locator('.ios-ligne + .ios-ligne').evaluateAll(lignes =>
    lignes.map(n => getComputedStyle(n, '::before').height));
  assert.ok(filets.length > 0 && filets.every(h => h === '1px'), 'filets de même épaisseur');
  assert.match(await fiche.textContent(), /<em>Région fictive<\/em>/);
  assert.equal(await fiche.locator('em').count(), 0);
  assert.match(await fiche.textContent(), /Date et heure de Paris.*il y a.*Double authentification.*192\.0\.2\.14.*Tunnel Cloudflare.*iPhone.*Safari 18/);
  assert.equal(await fiche.getByRole('button', { name: 'Fermer' }).evaluate(n => n === document.activeElement), true);
  assert.equal(await fiche.evaluate(n => {
    const { left, right, top, bottom } = n.getBoundingClientRect();
    return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight;
  }), true, 'la fiche tient dans la fenêtre');
  await page.keyboard.press('Escape');
  await fiche.waitFor({ state: 'detached' });
  assert.equal(await premiere.evaluate(n => n === document.activeElement), true);
  if (tactile) {
    await premiere.tap();
    await fiche.getByRole('button', { name: 'Fermer' }).tap();
    await fiche.waitFor({ state: 'detached' });
  }
  await premiere.click();
  await fiche.waitFor();
  if (tactile) await page.touchscreen.tap(2, 2);
  else await page.mouse.click(2, 2);
  await fiche.waitFor({ state: 'detached' });
  assert.equal(await premiere.evaluate(n => n === document.activeElement), true);

  await filtre.selectOption('refus');
  await attendreListe('1 événement', 1);
  assert.match(await evenements.first().textContent(), /Refusée/);
  assert.deepEqual(await zone.getByRole('row', { name: /Connexions réussies/ }).getByRole('cell').allTextContents(), ['1', '1']);
  await zone.getByRole('combobox', { name: 'Période' }).selectOption('1');
  await attendreListe('1 événement', 1);
  await champ.fill('Sans résultat');
  await champ.press('Enter');
  await attendreListe('Aucun événement pour ces filtres.', 0);

  simulerErreur(503);
  try {
    await champ.fill('Ville-Exemple');
    await champ.press('Enter');
    await etat.getByText('Journal indisponible.', { exact: true }).waitFor();
  } finally { simulerErreur(0); }
  await zone.getByRole('button', { name: 'Réessayer' }).focus();
  await page.keyboard.press('Enter');
  await attendreListe('1 événement', 1);
  assert.equal(await chercher.evaluate(n => n === document.activeElement), true);

  simulerErreur(401);
  try {
    await chercher.press('Enter');
    await etat.getByText('Reconnectez-vous pour consulter le journal.', { exact: true }).waitFor();
    assert.equal(await evenements.count(), 0);
    assert.equal(await zone.locator('.journal-bilan').count(), 0);
    assert.equal(await zone.getByRole('button', { name: 'Réessayer' }).count(), 0);
  } finally { simulerErreur(0); }
}

async function verifierReponsesDesordonnees(page, zone) {
  const champ = zone.getByRole('searchbox');
  const statut = zone.getByRole('status');
  const motif = '**/admin/api/prive/journal-connexions?*';
  const attente = Promise.withResolvers();
  const demarree = Promise.withResolvers();
  await page.route(motif, async route => {
    const recherche = new URL(route.request().url()).searchParams.get('q');
    if (recherche === 'Requête lente') {
      demarree.resolve();
      await attente.promise;
    }
    await route.continue();
  });
  try {
    await champ.fill('Requête lente');
    await champ.press('Enter');
    await demarree.promise;
    await statut.getByText('Chargement…', { exact: true }).waitFor();
    assert.equal(await zone.getByRole('button', { name: 'Charger les événements plus anciens' }).count(), 0);
    await champ.fill('Ville-Exemple');
    await champ.press('Enter');
    await statut.getByText('1 événement', { exact: true }).waitFor();
    const reponse = page.waitForResponse(r => new URL(r.url()).searchParams.get('q') === 'Requête lente');
    attente.resolve();
    await (await reponse).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await statut.textContent(), '1 événement');
    assert.match(await zone.locator('.journal-ligne').textContent(), /Connexion refusée/);
  } finally {
    attente.resolve();
    await page.unroute(motif);
  }
}
