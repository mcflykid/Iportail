const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

/** Injecte deux références publiques, une bobine sans référence et un emplacement vide. */
async function chargerBobines(page, theme) {
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), json = await response.json();
    const spools = json.printer.boxes[0].spools;
    [
      {filament_sku: 'AHLSBR-101', filament_profile: 'PLA Marble', filament_recognition: 'exact'},
      {filament_sku: 'AHPLBK-107', filament_profile: 'PLA Basic', filament_recognition: 'exact'},
      {filament_profile: 'PLA Glow'},
      {spool_loaded: false},
    ].forEach((fields, index) => {
      Object.assign(spools[index], {rfid: true, spool_loaded: true, color: [12, 34, 56]}, fields);
    });
    await route.fulfill({response, json});
  });
  await page.addInitScript(value => localStorage.setItem('cloud-page-theme', value), theme);
  await login(page, 'summary');
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

/** Compare la couleur, le motif et le contour issus de la feuille de style. */
function lirePastille(pastille) {
  return pastille.evaluate(element => {
    const style = getComputedStyle(element);
    return {couleur: style.backgroundColor, motif: style.backgroundImage, contour: style.boxShadow};
  });
}

for (const theme of ['light', 'dark']) {
  test(`les pastilles ACE, fiche et accueil concordent avec le catalogue (${theme})`, async ({page}) => {
    await chargerBobines(page, theme);
    const accueil = page.locator('#summary-ace-boxes .summary-spool-color');
    await expect(accueil).toHaveCount(4);
    const peinturesAccueil = await Promise.all([0, 1].map(index => lirePastille(accueil.nth(index))));
    await expect(accueil.nth(2)).toHaveCSS('background-color', 'rgb(12, 34, 56)');
    await expect(accueil.nth(0)).toHaveAccessibleName('Couleur officielle · Marbré');
    await expect(accueil.nth(3)).toHaveAttribute('data-color', 'empty');

    await openSection(page, 'ace');
    const catalogue = page.getByRole('dialog', {name: 'Catalogue Anycubic'});
    const fiche = page.getByRole('dialog', {name: 'Fiche filament', exact: true});
    const lignes = page.locator('#spools .ace-spool-row');
    for (const [index, sku, finition, description, couleur, profil] of [
      [0, 'AHLSBR-101', 'marble', 'Couleur officielle · Marbré', 'Brick Red', 'PLA Marble'],
      [1, 'AHPLBK-107', 'solid', 'Couleur approchée', 'Black', 'PLA Basic'],
    ]) {
      await page.getByRole('button', {name: 'Catalogue Anycubic'}).click();
      await catalogue.getByLabel('Rechercher un filament').fill(sku);
      const modele = catalogue.getByRole('button', {name: new RegExp(sku)}).locator('.catalogue-swatch');
      await expect(modele).toHaveAttribute('data-finish', finition);
      const peinture = await lirePastille(modele);
      await catalogue.getByRole('button', {name: 'Fermer', exact: true}).click();

      expect(peinturesAccueil[index]).toEqual(peinture);
      const pastilleAce = lignes.nth(index).getByRole('img', {name: description, exact: true});
      await expect(pastilleAce).toBeVisible();
      expect(await lirePastille(pastilleAce)).toEqual(peinture);

      const meta = lignes.nth(index).locator('.ace-spool-meta');
      await expect.soft(meta).toContainText(couleur);
      await expect.soft(meta).not.toContainText('#0C2238');

      await lignes.nth(index).getByRole('button', {name: new RegExp(`Emplacement ${index + 1}`)}).click();
      await expect.soft(fiche.locator('.filament-identity-text')).toHaveText(profil);
      await expect.soft(fiche.locator('#filament-profile-reference')).toHaveText('Valeurs du fabricant pour ' + profil);
      for (const pastille of [fiche.locator('.filament-identity-swatch'), fiche.locator('.filament-swatch')]) {
        await expect(pastille).toHaveAccessibleName(description);
        expect(await lirePastille(pastille)).toEqual(peinture);
      }
      await fiche.getByRole('button', {name: 'Fermer', exact: true}).click();
    }
    await page.getByRole('button', {name: 'Catalogue Anycubic'}).click();
    await catalogue.getByLabel('Rechercher un filament').fill('AHLSBR-101');
    await catalogue.getByRole('button', {name: /AHLSBR-101/}).click();
    await expect(fiche.locator('.filament-identity-text')).toContainText('AHLSBR-101');
    await expect(fiche.locator('#filament-color-tooltip')).toHaveCount(1);
    await expect(fiche.locator('.filament-swatch')).toHaveAccessibleDescription('#9D4815');
    await fiche.getByRole('button', {name: 'Fermer', exact: true}).click();
    await catalogue.getByRole('button', {name: 'Fermer', exact: true}).click();

    await expect(lignes.nth(2).locator('.ace-spool-meta')).toContainText('#0C2238');
    await expect(lignes.nth(2).locator('.filament-catalogue-chip')).toHaveCount(0);
    await expect(lignes.nth(3).locator('.filament-catalogue-chip')).toHaveCount(0);
    await lignes.nth(2).getByRole('button', {name: /Emplacement 3/}).click();
    await expect(fiche.locator('.filament-identity-swatch')).toHaveCSS('background-color', 'rgb(12, 34, 56)');
  });
}
