/** Recette du tableau de bord (#468, USI-483) : deux écarts de présentation relevés vue par vue. */
const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

test('Résumé : un emplacement vide reste un rond vide, même si le Cloud garde une couleur', async ({page}) => {
  await page.setViewportSize({width: 1366, height: 900});
  await page.route('**/imprimante-api/status*', async route => {
    const response = await route.fetch(), json = await response.json();
    const spools = json.printer.boxes[0].spools;
    spools[1] = {...spools[1], spool_loaded: false, color: [38, 90, 145]};
    await route.fulfill({response, json});
  });
  await login(page, 'summary');
  const pastille = page.locator('#summary-ace-boxes .summary-spools > li').nth(1).locator('.summary-spool-color');
  await expect(pastille).toHaveAttribute('data-color', 'empty');
  await expect(pastille).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  // Une bobine chargée garde sa couleur.
  await expect(page.locator('#summary-ace-boxes .summary-spools > li').first().locator('.summary-spool-color')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
});

test('Imprimante : Pause, Arrêter et Reprendre ont la même hauteur et le même bord haut, sur une rangée', async ({page}) => {
  await page.setViewportSize({width: 1366, height: 900});
  await login(page, 'overview');
  const boutons = await Promise.all(['pause', 'cancel', 'resume'].map(commande => page.locator(`.printer-job [data-command="${commande}"]`).boundingBox()));
  for (const bouton of boutons) {
    expect(Math.abs(bouton.height - boutons[0].height)).toBeLessThan(1);
    expect(Math.abs(bouton.y - boutons[0].y)).toBeLessThan(1);
  }
});
