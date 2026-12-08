// Recette navigateur (données fictives, serveur réel en mémoire) : conflits à l'envoi, recherche dans les sous-dossiers et étiquettes.
// PLAYWRIGHT_MODULE=/chemin/playwright node modules/fichiers/tests/fichiers-conflits-rendu.mjs
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { exigerNavigateur } from '../../../outils/navigateur.mjs';
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Fichiers : conflits, recherche, étiquettes', { playwright: true });

const moteur = process.env.PLAYWRIGHT_BROWSER || 'webkit';
assert.ok(['chromium', 'webkit'].includes(moteur), 'Moteur attendu : chromium ou webkit');
const dossier = await mkdtemp(join(tmpdir(), 'iportail-fichiers-conflits-'));
let app, navigateur;
try {
  const racine = join(dossier, 'fictif'), dehors = join(dossier, 'dehors'), donnees = join(dossier, 'donnees');
  await Promise.all([mkdir(donnees), mkdir(dehors), mkdir(join(racine, 'Archives', 'Plage'), { recursive: true })]);
  await writeFile(join(racine, 'Archives', 'Plage', 'carte-plage.txt'), 'Plage fictive');
  await writeFile(join(racine, 'Notes.txt'), 'Original fictif');
  await writeFile(join(dehors, 'carte-secrete.txt'), 'hors volume');
  await symlink(dehors, join(racine, 'Archives', 'evasion'));
  const disposition = JSON.parse(await readFile(new URL('../../../test/exemples/catalogue.json', import.meta.url)));
  Object.assign(disposition, { dock: ['reglages'], widgets: {}, piles: {},
    pages: [{ id: 'public', elements: [] }, { id: 'privee', prive: true, elements: [{ type: 'systeme', id: 'fichiers', col: 0, lig: 0, w: 1, h: 1 }] }] });
  disposition.reglages.apparence = 'automatique';
  disposition.reglages.apparenceAuto = { mode: 'systeme' };
  await writeFile(join(donnees, 'disposition.json'), JSON.stringify(disposition));

  let code;
  app = creerApplication({ dossierDonnees: donnees, env: { DEV: '1', EXIGER_2FA: '0', FICHIERS_RACINE: racine },
    journal: (texte) => { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; } });
  assert.ok((await app.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok);
  await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', resolve));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  navigateur = await PLAYWRIGHT[moteur].launch();
  const contexte = await navigateur.newContext({ hasTouch: true, reducedMotion: 'reduce' });
  await contexte.addCookies([{ name: app.auth.nomCookie, value: app.auth.creerSession().jeton, url: origine, httpOnly: true }]);
  await contexte.route('**/*', (route) => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
  await contexte.addInitScript(() => { sessionStorage.setItem('nexus-privees', '1'); localStorage.setItem('nexus-ouverture-apps', 'plein-ecran'); });
  const page = await contexte.newPage();
  page.setDefaultTimeout(15000);
  const fichiers = page.locator('.fichiers-fenetre');
  const entree = (nom) => fichiers.getByRole('button', { name: nom, exact: true });
  const ouvrir = async () => {
    const point = page.locator('#points button.point.prive');
    await point.waitFor();
    if (await point.getAttribute('aria-current') !== 'page') await point.click();
    await page.locator('#pages [data-systeme="fichiers"][data-type="systeme"]').click();
    await entree('Notes.txt').waitFor();
  };
  const envoyer = (nom, contenu) => fichiers.locator('input[type=file]').setInputFiles({ name: nom, mimeType: 'text/plain', buffer: Buffer.from(contenu) });
  const conflit = page.getByRole('dialog', { name: 'Ce nom existe déjà' });
  const lireDisque = (nom) => readFile(join(racine, nom), 'utf8');

  // Mise en page du dialogue de conflit : dans l'écran, boutons tactiles, focus sur « Annuler », Échap = annuler.
  for (const [width, height] of [[1440, 900], [834, 1194], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await page.goto(origine + '/admin/');
      await ouvrir();
      await envoyer('Notes.txt', 'Nouveau fictif');
      await conflit.waitFor();
      const cadre = await conflit.boundingBox();
      assert.ok(cadre.x >= 0 && cadre.y >= 0 && cadre.x + cadre.width <= width && cadre.y + cadre.height <= height, 'Dialogue dans l’écran ' + width);
      for (const nom of ['Annuler', 'Garder les deux', 'Remplacer']) {
        const b = await conflit.getByRole('button', { name: nom }).boundingBox();
        assert.ok(b.height >= 40 && b.x >= cadre.x && b.x + b.width <= cadre.x + cadre.width + 1, 'Bouton ' + nom + ' contenu et assez grand');
      }
      assert.ok(await conflit.getByRole('button', { name: 'Annuler' }).evaluate((el) => el === document.activeElement), 'Focus sur Annuler');
      await page.keyboard.press('Escape');
      await conflit.waitFor({ state: 'detached' });
      assert.equal(await lireDisque('Notes.txt'), 'Original fictif', 'Annuler ne touche à rien');
      assert.ok(await fichiers.evaluate((el) => el.querySelector('.fi-zone').scrollWidth <= el.querySelector('.fi-zone').clientWidth), 'Pas de débordement');
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(origine + '/admin/');
  await ouvrir();

  // Conflit : garder les deux, puis remplacer.
  await envoyer('Notes.txt', 'Version B');
  await conflit.getByRole('button', { name: 'Garder les deux' }).click();
  await entree('Notes (1).txt').waitFor();
  assert.equal(await lireDisque('Notes.txt'), 'Original fictif');
  assert.equal(await lireDisque('Notes (1).txt'), 'Version B');
  await envoyer('Notes.txt', 'Version C');
  await conflit.getByRole('button', { name: 'Remplacer' }).click();
  await conflit.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelector('.fi-message')?.textContent.includes('envoyé'));
  assert.equal(await lireDisque('Notes.txt'), 'Version C');
  assert.equal(await lireDisque('Notes (1).txt'), 'Version B');
  assert.ok(!(await readdir(racine)).some((n) => n.startsWith('.envoi-')));

  // Recherche dans les sous-dossiers : le dossier ouvert ne contient pas « plage » ; l'option la trouve ; le lien sortant n'est pas suivi.
  await fichiers.getByRole('button', { name: 'Rechercher', exact: true }).click();
  const champ = fichiers.getByRole('searchbox');
  await champ.fill('plage');
  await fichiers.getByText('Aucun résultat').waitFor();
  const sous = fichiers.getByRole('button', { name: 'Sous-dossiers' });
  await sous.click();
  assert.equal(await sous.getAttribute('aria-pressed'), 'true');
  await entree('carte-plage.txt').waitFor();
  await fichiers.getByText('Archives/Plage').first().waitFor();
  await champ.fill('secrete');
  await fichiers.getByText('Aucun résultat').waitFor();
  await champ.fill('evasion');
  await fichiers.getByText('Aucun résultat').waitFor();
  await fichiers.getByRole('button', { name: 'Annuler', exact: true }).click();
  await entree('Notes.txt').waitFor();

  // Étiquette : choisir, retrouver dans le nom accessible, filtrer, retirer.
  await entree('Notes.txt').click({ button: 'right' });
  await page.getByRole('button', { name: 'Étiquette…' }).click();
  const choix = page.getByRole('dialog', { name: /Étiquette de/ });
  await choix.getByRole('button', { name: 'Rouge' }).click();
  assert.equal(await choix.getByRole('button', { name: 'Rouge' }).getAttribute('aria-pressed'), 'true');
  await choix.getByRole('button', { name: 'Enregistrer' }).click();
  await entree('Notes.txt, étiquette rouge').waitFor();
  assert.equal((await readdir(racine)).filter((n) => /etiquette/i.test(n)).length, 0, 'Rien dans le dossier de l’utilisateur');
  const filtre = fichiers.getByRole('group', { name: 'Filtrer par étiquette' }).getByRole('button', { name: 'Rouge' });
  await filtre.click();
  assert.equal(await filtre.getAttribute('aria-pressed'), 'true');
  await entree('Archives').waitFor({ state: 'detached' });
  await filtre.click();
  await entree('Archives').waitFor();
  await entree('Notes.txt, étiquette rouge').click({ button: 'right' });
  await page.getByRole('button', { name: 'Étiquette…' }).click();
  await choix.getByRole('button', { name: 'Aucune' }).click();
  await choix.getByRole('button', { name: 'Enregistrer' }).click();
  await entree('Notes.txt').waitFor();
  console.log('Fichiers (conflits, recherche, étiquettes) : recette ' + moteur + ' réussie.');
} finally {
  await navigateur?.close();
  if (app?.admin.listening) await new Promise((resolve) => app.admin.close(resolve));
  await app?.supervision?.arreter();
  await rm(dossier, { recursive: true, force: true });
}
