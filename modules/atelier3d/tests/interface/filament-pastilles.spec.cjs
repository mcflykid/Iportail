const {test, expect} = require('./fixtures.cjs');
const {login} = require('./helpers.cjs');

const visibleLabels = {
  'AHPLBK-105': 'Couleur officielle',
  'AHPLBK-107': 'Couleur approchée',
  'AHLSBR-101': 'Couleur officielle · Marbré',
};
const tooltipCodes = {'AHPLBK-107': '#212721', 'AHLSBR-101': '#9D4815'};

const variants = [
  ['AHPLBK-105', 'Officielle', 'rgb(33, 39, 33)', false],
  ['AHPLBK-107', 'Couleur approchée', 'rgb(33, 39, 33)', false],
  ['AHPLBR-107', 'Couleur approchée', 'rgb(146, 121, 104)', false],
  ['HPL17-107', 'Couleur approchée', 'rgb(89, 93, 141)', false],
  ['AHPLCL-105', 'Transparent', null, true],
  ['AHPLCL-107', 'Transparent', null, true],
  ['AHLSBR-101', 'Marbré', 'rgb(157, 72, 21)', true],
  ['AHXKGL-101', 'Pailleté', 'rgb(31, 42, 68)', true],
  ['AHFGBL-101', 'Halo bleu', 'rgb(255, 255, 255)', true],
  ['AHFGGR-101', 'Halo vert', 'rgb(255, 255, 255)', true],
  ['AHYGAG-101', 'Mat', 'rgb(185, 233, 114)', false],
];

test('un code officiel prime sur une approximation avant le repli sur la finition', async () => {
  const {filamentSwatchAppearance} = await import('../../interface/js/filament-profiles-data.mjs');
  expect(filamentSwatchAppearance({hex: '#212721', approximateHex: '#363636', finish: 'matte'}))
    .toMatchObject({color: '#212721', approximate: false, finish: 'matte'});
  expect(filamentSwatchAppearance({approximateHex: '#595D8D'}))
    .toMatchObject({color: '#595D8D', approximate: true, finish: 'solid'});
  expect(filamentSwatchAppearance({finish: 'clear'})).toMatchObject({finish: 'clear', color: undefined});
  expect(filamentSwatchAppearance()).toMatchObject({finish: 'unknown', color: undefined});
});

for (const theme of ['light', 'dark']) {
  test(`les pastilles concordent entre le catalogue et sa fiche (${theme})`, async ({page}) => {
    await login(page, 'ace');
    await page.locator('html').evaluate((element, value) => { element.dataset.theme = value; }, theme);
    await page.getByRole('button', {name: 'Catalogue Anycubic'}).click();
    const catalogue = page.getByRole('dialog', {name: 'Catalogue Anycubic'});
    const fiche = page.getByRole('dialog', {name: 'Fiche filament', exact: true});
    const readPaint = swatch => swatch.evaluate(element => {
      const style = getComputedStyle(element);
      return {color: style.backgroundColor, motif: style.backgroundImage, contour: style.boxShadow};
    });
    const glows = [];
    for (const [sku, detail, color, pattern] of variants) {
      await catalogue.getByLabel('Rechercher un filament').fill(sku);
      const entry = catalogue.getByRole('button', {name: new RegExp(sku)});
      const swatch = entry.locator('.catalogue-swatch');
      await expect(swatch).toHaveAttribute('title', new RegExp(detail, 'i'));
      const paint = await readPaint(swatch);
      if (color) expect(paint.color).toBe(color);
      expect(paint.motif !== 'none').toBe(pattern);
      if (detail.startsWith('Halo')) glows.push(paint);
      await entry.click();
      for (const chip of [fiche.locator('.filament-identity-swatch'), fiche.locator('.filament-swatch')]) {
        await expect(chip).toBeVisible();
        await expect(chip).toHaveAccessibleName(new RegExp(detail, 'i'));
        expect(await readPaint(chip)).toEqual(paint);
      }
      const colorFact = fiche.locator('#filament-profile-facts > div')
        .filter({has: page.getByText('Couleur du filament', {exact: true})});
      await expect(colorFact.locator('dd')).not.toContainText(/#[0-9A-F]{6}/i, {useInnerText: true});
      if (visibleLabels[sku]) await expect(colorFact.locator('dd')).toHaveText(visibleLabels[sku], {useInnerText: true});
      if (tooltipCodes[sku]) {
        const chip = colorFact.locator('.filament-swatch');
        await fiche.getByRole('heading', {name: 'Impression', exact: true}).hover();
        await expect(fiche.getByRole('button', {name: 'Fermer'})).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(chip).toBeFocused();
        const tooltip = fiche.getByRole('tooltip');
        await expect(tooltip).toContainText(tooltipCodes[sku]);
        // Une sortie du pointeur ailleurs dans la fiche ne doit pas effacer l’aide au clavier.
        await fiche.getByRole('heading', {name: 'Fiche filament', exact: true}).hover();
        await expect(chip).toBeFocused();
        await expect(tooltip).toContainText(tooltipCodes[sku]);
        await page.keyboard.press('Tab');
        await expect(tooltip).toBeHidden();
        await chip.hover();
        await expect(tooltip).toContainText(tooltipCodes[sku]);
      }
      await page.keyboard.press('Escape');
    }
    expect(glows[0]).not.toEqual(glows[1]);
    await catalogue.getByLabel('Rechercher un filament').fill('');
    await expect(catalogue.locator('.catalogue-swatch[data-finish="unknown"]')).toHaveCount(0);
  });
}
