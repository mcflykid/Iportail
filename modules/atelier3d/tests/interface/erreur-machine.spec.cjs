const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

/** Remplace l’alerte d’erreur machine de la démo ; aucune donnée ne vient d’une vraie imprimante. */
async function withMachineError(page, error) {
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), data = await response.json();
    data.printer.machine_error = typeof error === 'function' ? error() : error;
    await route.fulfill({json: data});
  });
}

const refresh = page =>
  page.evaluate(async () => (await import(document.querySelector('#workshop-script').src)).refresh());
const alert = page => page.locator('#machine-error');
const withSheet = {
  code: 10113, at: '2026-11-15T09:12:00+00:00', report: 'print/update',
  title: 'Intégrité du fichier téléchargé non vérifiée',
  help_url: 'https://wiki.anycubic.com/en/error-codes/10113-code/s1', sheet: true,
};
// Texte anglais de Slicer Next joint par le serveur depuis #622, même sans fiche de l’atelier.
const withoutSheet = {
  code: 10108, at: '2026-11-15T09:40:00+00:00', report: '', title: '',
  text: 'Print scratch, please detect nozzle and hotbed distance',
  help_url: 'https://wiki.anycubic.com/en/error-codes', sheet: false,
};

test('sans erreur machine, aucune alerte n’apparaît', async ({page}) => {
  await withMachineError(page, null);
  await login(page, 'summary');
  await expect(page.locator('#taskbar-state')).not.toHaveText('Connexion…');
  await expect(alert(page)).toBeHidden();
});

test('une erreur avec fiche : code, titre, heure et fiche, sur chaque section (#557)', async ({page}) => {
  await withMachineError(page, withSheet);
  await login(page, 'summary');
  await expect(alert(page)).toBeVisible();
  await expect(alert(page).getByRole('heading')).toHaveText('Erreur machine 10113');
  await expect(page.locator('#machine-error-text')).toHaveText('Intégrité du fichier téléchargé non vérifiée');
  await expect(page.locator('#machine-error-time')).toContainText('Signalée par l’imprimante le');
  await expect(page.locator('#machine-error-time')).toContainText('Rapport : print/update.');
  await expect(page.locator('#machine-error-help')).toBeHidden();
  for (const section of ['files', 'history', 'settings']) {
    await openSection(page, section);
    await expect(alert(page), section).toBeVisible();
  }
  await alert(page).getByRole('button', {name: 'Voir la fiche d’erreur'}).click();
  const dialog = page.locator('#notification-error-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('#notification-error-dialog-title')).toHaveText('Code d’erreur : 10113');
  await expect(dialog.locator('#notification-error-heading')).toHaveText('Intégrité du fichier téléchargé non vérifiée');
});

test('l’erreur 10107 de l’essai C4 montre sa fiche', async ({page}) => {
  await withMachineError(page, {...withSheet, code: 10107, help_url: 'https://wiki.anycubic.com/en/error-codes'});
  await login(page, 'summary');
  await expect(alert(page).getByRole('heading')).toHaveText('Erreur machine 10107');
  await expect(page.locator('#machine-error-text')).toHaveText('Problème de filament signalé');
  await expect(page.locator('#machine-error-sheet')).toBeVisible();
});

test('une erreur sans fiche : le numéro, le texte de Slicer Next et la liste des codes Anycubic', async ({page}) => {
  await withMachineError(page, withoutSheet);
  await login(page, 'summary');
  await expect(alert(page).getByRole('heading')).toHaveText('Erreur machine 10108');
  await expect(page.locator('#machine-error-text')).toHaveText('Print scratch, please detect nozzle and hotbed distance');
  await expect(page.locator('#machine-error-text')).toHaveAttribute('lang', 'en');
  await expect(page.locator('#machine-error-time')).not.toContainText('Rapport');
  await expect(page.locator('#machine-error-sheet')).toBeHidden();
  const help = alert(page).getByRole('link', {name: 'Liste des codes Anycubic'});
  await expect(help).toHaveAttribute('href', 'https://wiki.anycubic.com/en/error-codes');
  await expect(help).toHaveAttribute('target', '_blank');
});

test('une erreur sans fiche ni texte : l’alerte dit que le code n’est pas documenté', async ({page}) => {
  await withMachineError(page, {...withoutSheet, code: 10999, text: ''});
  await login(page, 'summary');
  await expect(alert(page).getByRole('heading')).toHaveText('Erreur machine 10999');
  await expect(page.locator('#machine-error-text')).toHaveText('Ce code n’est pas encore documenté dans l’atelier.');
  await expect(page.locator('#machine-error-text')).not.toHaveAttribute('lang', /.+/);
});

test('un lien d’aide hors du wiki Anycubic n’est pas affiché', async ({page}) => {
  await withMachineError(page, {...withoutSheet, help_url: 'https://exemple.invalid/error-codes'});
  await login(page, 'summary');
  await expect(alert(page)).toBeVisible();
  await expect(page.locator('#machine-error-help')).toBeHidden();
});

test('« Fermer l’alerte » envoie le code au serveur et ne la fait pas revenir', async ({page}) => {
  let error = withoutSheet;
  await withMachineError(page, () => error);
  let sent;
  await page.route('**/imprimante-api/machine-error/dismiss', async route => {
    sent = route.request().postDataJSON();
    await route.fulfill({json: {ok: true, dismissed: true}});
  });
  await login(page, 'summary');
  await alert(page).getByRole('button', {name: 'Fermer l’alerte'}).click();
  await expect.poll(() => sent).toEqual({code: 10108});
  await expect(alert(page)).toBeHidden();
  // Un relevé parti avant la fermeture porte encore la même alerte : elle reste fermée.
  await refresh(page);
  await expect(alert(page)).toBeHidden();
  // Le même code signalé de nouveau par l’imprimante (nouvelle heure) réapparaît, comme dans l’atelier officiel.
  error = {...withoutSheet, at: '2026-11-15T10:05:00+00:00'};
  await refresh(page);
  await expect(alert(page)).toBeVisible();
  error = null;
  await refresh(page);
  await expect(alert(page)).toBeHidden();
});

test('si la fermeture échoue, l’alerte reste et le motif est affiché', async ({page}) => {
  await withMachineError(page, withoutSheet);
  await page.route('**/imprimante-api/machine-error/dismiss', route =>
    route.fulfill({status: 500, json: {ok: false, message: 'Erreur fictive'}}));
  await login(page, 'summary');
  await alert(page).getByRole('button', {name: 'Fermer l’alerte'}).click();
  await expect(page.locator('#message')).toBeVisible();
  await expect(alert(page)).toBeVisible();
  await expect(alert(page).getByRole('button', {name: 'Fermer l’alerte'})).toBeEnabled();
});

test('l’alerte est traduite', async ({page}) => {
  await withMachineError(page, withoutSheet);
  await login(page, 'summary');
  await page.evaluate(() => localStorage.setItem('cloud-page-language', 'en'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(alert(page).getByRole('heading')).toHaveText('Machine error 10108');
  await expect(alert(page).getByRole('button', {name: 'Close alert'})).toBeVisible();
  await expect(alert(page).getByRole('link', {name: 'Anycubic code list'})).toBeVisible();
});
