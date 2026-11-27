/** Vues hors tableau de bord : vérifie que contenu et commandes restent accessibles aux tailles extrêmes. */
const {test, expect} = require('./fixtures.cjs');
const {login} = require('./helpers.cjs');

const viewports = [
  {name: 'très petit', width: 320, height: 568},
  {name: 'portrait', width: 390, height: 844},
  {name: 'paysage peu haut', width: 844, height: 390},
  {name: 'tablette', width: 1024, height: 768},
  {name: 'bureau', width: 1440, height: 900},
  {name: '4K', width: 3840, height: 2160},
];

test('connexion, vue mur et pages d’information ne débordent pas aux tailles usuelles', async ({page}) => {
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.goto('/login');
    await page.waitForLoadState('networkidle');
    await expect(page.getByLabel('Identifiant')).toBeInViewport();
    await expect(page.getByLabel('Mot de passe', {exact: true})).toBeInViewport();
    await expect(page.getByRole('button', {name: 'Se connecter', exact: true})).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), viewport.name)
      .toBeLessThanOrEqual(viewport.width);

    await login(page, 'summary');
    await page.goto('/imprimante-api/ui/mur');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('#wall-printer')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `Vue mur ${viewport.name}`)
      .toBeLessThanOrEqual(viewport.width);

    for (const path of ['/about', '/conditions', '/cookies', '/credits']) {
      await page.goto(`/imprimante-api/ui${path}`);
      await page.waitForLoadState('networkidle');
      await expect(page.locator('.information-page h1')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path} ${viewport.name}`)
        .toBeLessThanOrEqual(viewport.width);
    }
  }
});
