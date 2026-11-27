const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

for (const [lang, tab, width, height] of [
  ['fr', 'fleet', 280, 653], ['de', 'fleet', 280, 653], ['it', 'fleet', 280, 653],
  ['es', 'history', 280, 653], ['it', 'summary', 280, 653],
  ['it', 'files', 280, 653], ['de', 'statistics', 1133, 744],
]) {
  test(`la section ${tab} tient en ${width} × ${height} en ${lang}`, async ({page}) => {
    await page.setViewportSize({width, height});
    await login(page, 'summary');
    await page.evaluate(lang => localStorage.setItem('cloud-page-language', lang), lang);
    await page.reload();
    await openSection(page, tab);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page.locator('#tab-' + tab)).toBeVisible();
    const fits = () => page.evaluate(() =>
      document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
    await expect.poll(fits).toBe(true);
    if (tab === 'fleet') {
      await expect.poll(() => page.locator('#fleet-cards').evaluate(element =>
        element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    }
    await page.setViewportSize({width: height, height: width});
    await expect.poll(fits).toBe(true);
  });
}

test('le calendrier garde ses boutons atteignables après rotation vers un paysage peu haut', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await login(page, 'history');
  const dialog = page.locator('#history-period-dialog');
  await page.locator('#history-period-open').click();
  await page.setViewportSize({width:844,height:390});
  const fits = () => dialog.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight + 1 && r.height > 75;
  });
  await expect.poll(fits).toBe(true);
  await dialog.getByRole('button',{name:'Personnalisée',exact:true}).click();
  await expect.poll(fits).toBe(true);
  await page.locator('#history-period-apply').click();
  await expect(dialog).toBeHidden();
  await openSection(page, 'fleet');
});

for (const width of [280, 320]) {
  test(`le calendrier personnalisé reste dans sa fenêtre à ${width} px`, async ({page}) => {
    await page.setViewportSize({width, height: 653});
    await login(page, 'summary');
    await page.evaluate(() => localStorage.setItem('cloud-page-language', 'de'));
    await page.reload();
    await openSection(page, 'history');
    const dialog = page.locator('#history-period-dialog');
    await page.locator('#history-period-open').click();
    await page.locator('#history-range-presets [data-range="custom"]').click();
    await expect.poll(() => dialog.evaluate(element =>
      element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await page.locator('#history-period-apply').scrollIntoViewIfNeeded();
    await expect(page.locator('#history-period-apply')).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
}
