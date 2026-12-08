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

const moteur = process.env.PLAYWRIGHT_BROWSER || 'webkit';
assert.ok(['chromium', 'webkit'].includes(moteur), 'Moteur attendu : chromium ou webkit');
const dossier = await mkdtemp(join(tmpdir(), 'iportail-fichiers-accueil-'));
let app, navigateur;
try {
  const racine = join(dossier, 'fictif');
  const donnees = join(dossier, 'donnees');
  await mkdir(donnees);
  await mkdir(join(racine, 'Archives'), { recursive: true });
  await writeFile(join(racine, 'Archives', 'Rapport.txt'), 'Rapport fictif');
  await writeFile(join(racine, 'Archives', 'Inventaire.csv'), 'Inventaire fictif');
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
  navigateur = await PLAYWRIGHT[moteur].launch();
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
  // Barre propre à Fichiers : on ferme par Accueil. Écran vide : barre d’app commune, donc sa croix (#840).
  const verifierBarre = async (croixCommune = 0) => {
    assert.equal(await fichiers.locator('.fi-quitter').count(), 0);
    assert.equal(await fichiers.locator('[aria-label="Fermer Fichiers"]').count(), croixCommune);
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
  await verifierBarre(1);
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
  // Sans clavier ni commandes de fenêtre (plein écran), « Terminé » reste la sortie de l'aperçu.
  await note.click();
  await apercu.getByRole('button', { name: 'Terminé' }).tap();
  await apercu.waitFor({ state: 'detached' });
  assert.ok(await fichiers.isVisible());

  const editeur = page.locator('.fi-editeur');
  const texte = editeur.locator('textarea');
  const confirmation = page.getByRole('dialog', { name: 'Abandonner les modifications ?' });
  const terminer = editeur.getByRole('button', { name: 'Terminé' });
  const modifier = async () => {
    await note.click({ button: 'right' });
    await page.getByText('Modifier', { exact: true }).click();
    await texte.waitFor();
  };
  // « Terminé » ferme l'éditeur intact sans question, et protège un brouillon.
  await modifier();
  await terminer.tap();
  await editeur.waitFor({ state: 'detached' });
  await modifier();
  await texte.fill('Brouillon fictif');
  await terminer.tap();
  await confirmation.getByRole('button', { name: 'Annuler' }).click();
  assert.equal(await texte.inputValue(), 'Brouillon fictif');
  await terminer.tap();
  await confirmation.getByRole('button', { name: 'Abandonner', exact: true }).click();
  await editeur.waitFor({ state: 'detached' });
  assert.ok(await fichiers.isVisible());
  assert.equal(await readFile(join(racine, 'Notes.txt'), 'utf8'), 'Texte fictif');

  await modifier();
  await texte.fill('Brouillon fictif');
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

  const partage = '**/admin/api/prive/fichiers/partages';
  await page.route(partage, route => route.fulfill({ json: {
    partages: [{ id: 'exemple', nom: 'Rapport partagé', actif: true, telechargements: 0 }], urlPublique: '',
  } }));
  const zone = fichiers.locator('.fi-zone');
  const nav = fichiers.getByRole('complementary', { name: 'Navigation' });
  const detail = fichiers.getByRole('complementary', { name: 'Informations' });
  const largeur = () => fichiers.evaluate(el => el.clientWidth);
  const redimensionner = async cible => {
    const cadre = await fichiers.boundingBox();
    const prise = await fichiers.locator('.fenetre-prise').boundingBox();
    const x = prise.x + prise.width / 2, y = prise.y + prise.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + cible - cadre.width, y, { steps: 8 });
    await page.mouse.up();
    assert.ok(Math.abs(await largeur() - cible) <= 3, 'La poignée redimensionne réellement la fenêtre');
  };
  for (const [width, height] of [[1440, 900], [834, 1194], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await page.goto(origine + '/admin/');
      await page.evaluate(({ x, y, w, h }) => {
        localStorage.setItem('nexus-ouverture-apps', 'fenetres');
        localStorage.setItem('nexus-fenetre-fichiers', JSON.stringify({ x, y, w, h }));
      }, { x: 8, y: 8, w: Math.min(width - 16, 1250), h: 680 });
      await ouvrir();
      const bascule = fichiers.getByRole('button', { name: 'Barre latérale' });
      if (!await nav.isVisible()) await bascule.tap();
      const recents = nav.getByRole('button', { name: 'Récents', exact: true });
      const geometrie = await recents.evaluate(el => ({
        largeur: el.getBoundingClientRect().width, hauteur: el.getBoundingClientRect().height,
        libelle: getComputedStyle(el.querySelector('.fi-texte')).display,
      }));
      console.log(JSON.stringify({ moteur, colorScheme, viewport: width, fenetre: await largeur(), navigation: geometrie }));
      await recents.press('Enter');
      // Récents liste les fichiers modifiés dernièrement sur le volume d’essai (78169e8e) : il n’est plus vide.
      await fichiers.locator('.fi-zone').getByText('Notes.txt', { exact: true }).first().waitFor();
      await fichiers.locator('.fi-commandes').getByRole('button', { name: 'Partagé', exact: true }).tap();
      await fichiers.getByText('Rapport partagé', { exact: true }).waitFor();
      await fichiers.getByRole('button', { name: 'Explorer', exact: true }).press('Enter');
      await fichiers.getByRole('button', { name: 'Archives', exact: true }).tap();
      const rapport = fichiers.getByRole('button', { name: 'Rapport.txt', exact: true });
      await rapport.waitFor();
      const declencheur = fichiers.getByRole('button', { name: 'Actions pour Rapport.txt' });
      if (process.env.IPORTAIL_FICHIERS_MESURE === '1') {
        await declencheur.press('Enter');
        await page.getByRole('button', { name: 'Lire les informations' }).press('Enter');
        const information = detail.or(page.getByRole('dialog', { name: 'Informations sur « Rapport.txt »' }));
        await information.waitFor();
        console.log(JSON.stringify({ listeVisible: await zone.isVisible(), information: await information.boundingBox() }));
        await page.keyboard.press('Escape');
        await information.waitFor({ state: 'hidden' });
        continue;
      }
      assert.ok(geometrie.largeur >= 44 && geometrie.hauteur >= 44);
      assert.equal(geometrie.libelle === 'none', width === 834, 'Le rail tablette garde un nom accessible');
      const actionsRapport = await declencheur.boundingBox();
      assert.ok(actionsRapport.width >= 44 && actionsRapport.height >= 44);
      await fichiers.getByRole('button', { name: 'Autres actions', exact: true }).tap();
      await page.getByRole('dialog', { name: 'Autres actions', exact: true }).getByRole('button', { name: 'Sélectionner' }).tap();
      await rapport.press('Enter');
      const selection = fichiers.getByRole('button', { name: 'Autres actions de sélection' });
      const menu = page.getByRole('dialog', { name: 'Actions de sélection', exact: true });
      await selection.press('Enter');
      await menu.getByRole('button', { name: 'Lire les informations' }).press('Enter');
      const retourDetail = detail.getByRole('button', { name: 'Retour à la liste' });
      await retourDetail.waitFor();
      assert.ok((await retourDetail.boundingBox()).height >= 44);
      assert.equal(await zone.isVisible(), width === 1440, 'Liste et détail cohabitent seulement en fenêtre large');
      if (width === 1440) {
        await redimensionner(800);
        await zone.waitFor({ state: 'hidden' });
        await redimensionner(520);
        assert.ok(await retourDetail.evaluate(el => el === document.activeElement));
        await redimensionner(1250);
        await zone.waitFor();
      }
      if (colorScheme === 'dark') await retourDetail.tap();
      else await retourDetail.press('Escape');
      await detail.waitFor({ state: 'hidden' });
      assert.ok(await selection.evaluate(el => el === document.activeElement));
      assert.equal(await rapport.getAttribute('aria-pressed'), 'true');
      assert.equal(await fichiers.locator('.fi-fil h1').textContent(), 'Archives');
      const inventaire = fichiers.getByRole('button', { name: 'Inventaire.csv', exact: true });
      await inventaire.tap();
      assert.equal(await inventaire.getAttribute('aria-pressed'), 'true');
      await selection.tap();
      assert.ok(await menu.getByRole('button', { name: 'Lire les informations' }).isDisabled());
      assert.ok(await menu.getByRole('button', { name: 'Déplacer' }).isEnabled());
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached' });
      assert.ok(await selection.evaluate(el => el === document.activeElement));
      await fichiers.getByRole('button', { name: 'Terminé' }).tap();
      await fichiers.getByRole('button', { name: 'Précédent', exact: true }).press('Enter');
      await note.waitFor();
    }
  }
  console.log('Fichiers : recette ' + moteur + ' réussie.');
} finally {
  await navigateur?.close();
  if (app?.admin.listening) await new Promise(resolve => app.admin.close(resolve));
  await app?.supervision?.arreter();
  await rm(dossier, { recursive: true, force: true });
}
