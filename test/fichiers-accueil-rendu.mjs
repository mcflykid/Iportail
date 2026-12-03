// PLAYWRIGHT_MODULE=/chemin/playwright node test/fichiers-accueil-rendu.mjs
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Fichiers sur l’accueil', { playwright: true });

const { webkit } = PLAYWRIGHT;
const dossier = await mkdtemp(join(tmpdir(), 'iportail-fichiers-accueil-'));
let app, navigateur;
try {
  const racine = join(dossier, 'fictif');
  const donnees = join(dossier, 'donnees');
  await mkdir(donnees);
  await mkdir(join(racine, 'Archives'), { recursive: true });
  await writeFile(join(racine, 'Notes.txt'), 'Texte fictif');
  const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url)));
  disposition.reglages.apparence = 'automatique';
  disposition.reglages.apparenceAuto = { mode: 'systeme' };
  disposition.dock = ['reglages'];
  disposition.widgets = {};
  disposition.piles = {};
  disposition.pages = [{ id: 'public', elements: [] }, { id: 'privee', prive: true, elements: [{ type: 'systeme', id: 'fichiers', col: 0, lig: 0, w: 1, h: 1 }] }];
  await writeFile(join(donnees, 'disposition.json'), JSON.stringify(disposition));

  let code;
  app = creerApplication({
    dossierDonnees: donnees,
    env: { DEV: '1', EXIGER_2FA: '0', FICHIERS_RACINE: racine },
    journal: texte => { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; },
  });
  assert.ok((await app.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok);
  await new Promise(resolve => app.admin.listen(0, '127.0.0.1', resolve));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  navigateur = await webkit.launch();
  const contexte = await navigateur.newContext({ hasTouch: true, reducedMotion: 'reduce' });
  await contexte.addCookies([{ name: app.auth.nomCookie, value: app.auth.creerSession().jeton, url: origine, httpOnly: true }]);
  await contexte.route('**/*', route => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
  await contexte.addInitScript(() => sessionStorage.setItem('nexus-privees', '1'));
  const page = await contexte.newPage();
  page.setDefaultTimeout(15000);
  const selecteurLanceur = '#pages [data-systeme="fichiers"][data-type="systeme"]';
  const lanceur = page.locator(selecteurLanceur);
  const fichiers = page.locator('.fichiers-fenetre');
  const accueil = fichiers.getByRole('button', { name: 'Accueil', exact: true });
  const note = fichiers.getByRole('button', { name: 'Notes.txt', exact: true });
  const afficherPage = async () => {
    const point = page.locator('#points button.point.prive');
    await point.waitFor();
    if (await point.getAttribute('aria-current') !== 'page') await point.click();
    await page.locator('#points button.point.prive[aria-current="page"]').waitFor();
  };
  const ouvrir = async () => { await afficherPage(); await lanceur.click(); await note.waitFor(); };
  const ferme = async () => {
    await fichiers.waitFor({ state: 'detached' });
    await page.waitForFunction(selecteur => document.activeElement?.matches(selecteur), selecteurLanceur);
  };
  const verifierBarre = async () => {
    assert.equal(await fichiers.locator('.fi-quitter, [aria-label="Fermer Fichiers"]').count(), 0);
    assert.ok(await accueil.isVisible());
  };
  const verifierMenu = async () => {
    const bouton = fichiers.locator('.fi-autres-actions');
    const menu = page.getByRole('dialog', { name: 'Autres actions', exact: true });
    const { width, height } = page.viewportSize();
    const ancre = await bouton.boundingBox();
    for (const [ouvrirMenu, fermerMenu] of [
      [() => bouton.press('Enter'), () => page.keyboard.press('Escape')],
      [() => bouton.tap(), () => page.touchscreen.tap(width - 13, height - 23)],
    ]) {
      await ouvrirMenu();
      await menu.waitFor();
      const cadre = await menu.boundingBox();
      const gauche = Math.max(12, Math.min(ancre.x + ancre.width - cadre.width, width - 12 - cadre.width));
      assert.ok(Math.abs(cadre.x - gauche) <= 1 && Math.abs(cadre.y - ancre.y - ancre.height - 6) <= 1,
        'Le menu doit rester sous son bouton et dans la fenêtre');
      await fermerMenu();
      await menu.waitFor({ state: 'detached' });
      assert.ok(await bouton.evaluate(el => el === document.activeElement), 'Focus rendu au bouton Autres actions');
    }
  };

  for (const [width, height] of [[1440, 900], [834, 1194], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await page.goto(origine + '/admin/');
      await page.waitForFunction(sombre => document.body.classList.contains('sombre') === sombre, colorScheme === 'dark');
      await ouvrir();
      await verifierBarre();
      await verifierMenu();
      await accueil.tap();
      await ferme();
    }
  }

  const etatFichiers = '**/admin/api/prive/fichiers/etat';
  await page.route(etatFichiers, route => route.fulfill({ json: { actif: false } }));
  await afficherPage();
  await lanceur.click();
  await fichiers.getByText('Aucun dossier à afficher').waitFor();
  await verifierBarre();
  await accueil.press('Enter');
  await ferme();
  await page.unroute(etatFichiers);

  await ouvrir();
  await fichiers.getByRole('button', { name: 'Archives', exact: true }).click();
  const retour = fichiers.getByRole('button', { name: 'Précédent', exact: true });
  await verifierBarre();
  await retour.click();
  await note.waitFor();
  await fichiers.getByRole('button', { name: 'Partagé', exact: true }).click();
  await verifierBarre();
  await retour.click();
  await note.waitFor();
  await note.press('Meta+a');
  await fichiers.getByRole('button', { name: 'Terminé' }).waitFor();
  await verifierBarre();
  await fichiers.getByRole('button', { name: 'Terminé' }).click();
  await fichiers.getByRole('button', { name: 'Rechercher', exact: true }).click();
  await verifierBarre();
  await page.keyboard.press('Escape');
  assert.ok(await fichiers.isVisible());
  await page.keyboard.press('Escape');
  await ferme();

  await ouvrir();
  await note.click();
  const apercu = page.getByRole('dialog', { name: 'Aperçu de Notes.txt' });
  assert.ok(await apercu.getByRole('button', { name: 'Télécharger' }).isVisible());
  await page.keyboard.press('Escape');
  await apercu.waitFor({ state: 'detached' });
  assert.ok(await fichiers.isVisible());

  await note.click({ button: 'right' });
  await page.getByText('Modifier', { exact: true }).click();
  const editeur = page.locator('.fi-editeur');
  const texte = editeur.locator('textarea');
  await texte.fill('Brouillon fictif');
  const confirmation = page.getByRole('dialog', { name: 'Abandonner les modifications ?' });
  const accueilEditeur = editeur.getByRole('button', { name: 'Accueil', exact: true });
  await accueilEditeur.tap();
  await confirmation.getByRole('button', { name: 'Annuler' }).click();
  assert.equal(await texte.inputValue(), 'Brouillon fictif');
  await page.keyboard.press('Escape');
  await confirmation.getByRole('button', { name: 'Annuler' }).click();
  await accueilEditeur.tap();
  await confirmation.getByRole('button', { name: 'Abandonner', exact: true }).click();
  await ferme();
  assert.equal(await readFile(join(racine, 'Notes.txt'), 'utf8'), 'Texte fictif');

  await page.evaluate(() => localStorage.setItem('nexus-ouverture-apps', 'fenetres'));
  await ouvrir();
  await verifierBarre();
  await fichiers.getByRole('button', { name: 'Afficher les commandes de la fenêtre' }).click();
  await fichiers.getByRole('button', { name: 'Fermer', exact: true }).press('Enter');
  await ferme();
  console.log('Fichiers : recette WebKit réussie.');
} finally {
  await navigateur?.close();
  if (app?.admin.listening) await new Promise(resolve => app.admin.close(resolve));
  await app?.supervision?.arreter();
  await rm(dossier, { recursive: true, force: true });
}
