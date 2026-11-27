const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

/** Mesure l’opacité sans dépendre de la notation choisie par le navigateur pour la couleur. */
function opaciteFond(carte) {
  return carte.evaluate(element => {
    const pixel = document.createElement('canvas').getContext('2d');
    pixel.fillStyle = getComputedStyle(element).backgroundColor;
    pixel.fillRect(0, 0, 1, 1);
    return pixel.getImageData(0, 0, 1, 1).data[3];
  });
}

for (const [mode, libelle] of [['light', 'clair'], ['dark', 'sombre']]) {
  test(`le Résumé garde un fond fixe et adapte le verre en mode ${libelle}`, async ({page, context, browserName}) => {
    test.skip(browserName !== 'chromium', 'La préférence de transparence est simulée par le protocole Chromium.');
    await page.emulateMedia({reducedMotion: 'reduce'});
    await login(page, 'settings');
    await page.locator('#interface-theme').selectOption(mode);
    await page.locator('#interface-contrast').selectOption('standard');
    await openSection(page, 'summary');

    const cadre = page.locator('body');
    const carte = page.locator('#tab-summary .atelier-card').first();
    await expect(carte).toBeVisible();
    await expect(cadre).toHaveCSS('background-image', /gradient\(/);
    await expect(cadre).toHaveCSS('background-attachment', /^fixed(, fixed)*$/);
    await expect(carte).toHaveCSS('backdrop-filter', /^blur\(/);
    expect(await opaciteFond(carte)).toBeGreaterThan(0);
    expect(await opaciteFond(carte)).toBeLessThan(255);

    const decor = await cadre.evaluate(element => getComputedStyle(element).backgroundImage);
    const session = await context.newCDPSession(page);
    await session.send('Emulation.setEmulatedMedia', {
      features: [{name: 'prefers-reduced-transparency', value: 'reduce'}],
    });
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches)).toBe(true);
    await expect(cadre).toHaveCSS('background-image', decor);
    await expect(carte).toHaveCSS('backdrop-filter', 'none');
    expect(await opaciteFond(carte)).toBe(255);
    await session.send('Emulation.setEmulatedMedia', {features: []});
    await expect(carte).toHaveCSS('backdrop-filter', /^blur\(/);

    await openSection(page, 'settings');
    await page.locator('#interface-contrast').selectOption('high');
    await openSection(page, 'summary');
    await expect(cadre).toHaveCSS('background-image', 'none');
    await expect(carte).toHaveCSS('backdrop-filter', 'none');
    expect(await opaciteFond(carte)).toBe(255);
  });
}
