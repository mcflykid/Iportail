const {test, expect} = require('./fixtures.cjs');
const {login, openSection, chooseFileAction} = require('./helpers.cjs');

const viewports = [
  {width: 280, height: 720},
  {width: 320, height: 720},
  {width: 390, height: 844},
  {width: 844, height: 390},
  {width: 667, height: 375},
  {width: 768, height: 1024},
  {width: 1024, height: 768},
];

async function checkDialog(page, selector, {width, height}) {
  const dialog = page.locator(selector);
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box.x, selector + ' dépasse à gauche').toBeGreaterThanOrEqual(0);
  expect(box.y, selector + ' dépasse en haut').toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, selector + ' dépasse à droite').toBeLessThanOrEqual(width + 1);
  expect(box.y + box.height, selector + ' dépasse en bas').toBeLessThanOrEqual(height + 1);
  const overflow = await dialog.evaluate(element => ({
    client: element.clientWidth,
    scroll: element.scrollWidth,
    children: [...element.children].map(child => ({
      id: child.id, className: child.className,
      scroll: child.scrollWidth, client: child.clientWidth,
    })),
  }));
  expect(overflow.scroll, selector + ' déborde horizontalement: ' + JSON.stringify(overflow.children))
    .toBeLessThanOrEqual(overflow.client + 1);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
}

test('le détail d’impression reste contenu aux largeurs portrait, paysage court et tablette', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await login(page, 'history');
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.locator('#tasks-list .history-detail').first().click();
    await expect(page.locator('#past-task-state')).toContainText('Impression terminée');
    await checkDialog(page, '#past-task-dialog', viewport);
  }
});

test('le journal des notifications reste contenu aux largeurs portrait, paysage court et tablette', async ({page}) => {
  await login(page, 'history');
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.locator('#historical-notifications-open').click();
    await checkDialog(page, '#historical-notifications-dialog', viewport);
    await page.locator('#historical-notifications-open').click();
    await page.locator('#historical-notifications-dialog .notification-open').first().click();
    await checkDialog(page, '#notification-preview-dialog', viewport);
    await page.keyboard.press('Escape');
    await expect(page.locator('#historical-notifications-dialog')).toBeHidden();
  }
});

test('l’aperçu de fichier reste contenu aux largeurs portrait, paysage court et tablette', async ({page}) => {
  await login(page, 'files');
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    const file = page.locator('#file-rows tr').filter({hasText: 'Cube de calibration'});
    await chooseFileAction(file, 'Détails du fichier');
    await checkDialog(page, '.file-preview-dialog', viewport);
  }
});

test('la configuration de bobine reste contenue aux largeurs portrait, paysage court et tablette', async ({page}) => {
  await login(page, 'ace');
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    const inventory = await page.locator('#spools').evaluate(element => ({
      client: element.clientWidth,
      scroll: element.scrollWidth,
    }));
    expect(inventory.scroll, 'L’inventaire filament déborde horizontalement à ' + viewport.width + ' px')
      .toBeLessThanOrEqual(inventory.client + 1);
    await page.locator('#go-spool').click();
    await checkDialog(page, '#spool-dialog', viewport);
  }
});

test('le graphique de santé reste contenu aux largeurs portrait, paysage court et tablette', async ({page}) => {
  await login(page, 'fleet');
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.locator('#monitor-grid [data-monitor-key="latency"]').click();
    await expect.poll(() => page.locator('#monitor-detail').evaluate(dialog => dialog.getAnimations().length)).toBe(0);
    await checkDialog(page, '#monitor-detail', viewport);
  }
});
