const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

const reconnect = 'Renouvellement de la session Anycubic refusé. Reconnectez votre compte Anycubic.';

/** Impose l’état du compte dans le relevé de la démo ; aucune connexion réelle n’est tentée. */
async function withAccount(page, state) {
  await page.route(/\/imprimante-api\/status(?:\?|$)/, async route => {
    const response = await route.fetch();
    await route.fulfill({response, json: {...await response.json(), ...state()}});
  });
}

test('compte connecté : aucun bouton « Reconnecter le compte Anycubic »', async ({page}) => {
  await withAccount(page, () => ({account_message: null, account_reconnect: false}));
  await login(page, 'summary');
  await expect(page.locator('#taskbar-state')).not.toHaveText('Connexion…');
  await expect(page.locator('#message-reconnect')).toBeHidden();
  await openSection(page, 'settings');
  await expect(page.locator('#account-row')).toBeHidden();
});

test('compte déconnecté : le bouton apparaît, un clic relance et affiche le succès en vert', async ({page}) => {
  let down = true;
  let posts = 0;
  await withAccount(page, () => down ? {ok: false, account_message: reconnect, account_reconnect: true} : {account_message: null, account_reconnect: false});
  await page.route('**/imprimante-api/account/reconnect', async route => {
    posts++;
    down = false;
    await route.fulfill({json: {ok: true, message: 'Compte Anycubic reconnecté.'}});
  });
  await login(page, 'summary');
  const banner = page.locator('#message');
  await expect(banner).toContainText(reconnect);
  const button = page.locator('#message-reconnect');
  await expect(button).toBeVisible();
  await button.click();
  await expect(banner).toContainText('Réussi : compte Anycubic reconnecté.');
  await expect(banner).toHaveClass(/success/);
  await expect(banner).not.toHaveClass(/error/);
  expect(posts).toBe(1);
  await expect(button).toBeHidden({timeout: 8000});
});

test('compte déconnecté : une reconnexion refusée s’affiche en rouge avec le mot « Échec » et le bouton reste', async ({page}) => {
  await withAccount(page, () => ({ok: false, account_message: reconnect, account_reconnect: true}));
  await page.route('**/imprimante-api/account/reconnect', route => route.fulfill({
    status: 400,
    json: {ok: false, message: 'Connexion Anycubic refusée : vérifiez les identifiants ou les contrôles du compte, puis mettez à jour la configuration.'},
  }));
  await login(page, 'summary');
  await page.locator('#message-reconnect').click();
  const banner = page.locator('#message');
  await expect(banner).toContainText('Échec : Connexion Anycubic refusée');
  await expect(banner).toHaveClass(/error/);
  await expect(page.locator('#message-reconnect')).toBeVisible();
  await openSection(page, 'settings');
  await expect(page.locator('#account-row')).toBeVisible();
  await expect(page.locator('#account-row').getByRole('button', {name: 'Reconnecter le compte Anycubic'})).toBeEnabled();
});
