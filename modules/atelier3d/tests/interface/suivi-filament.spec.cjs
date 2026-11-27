const { test, expect } = require('./fixtures.cjs');
const { login } = require('./helpers.cjs');

test('la fiche montre les étapes ACE et garde les nouveaux envois bloqués pendant le chargement', async ({ page }) => {
  await page.route('**/imprimante-api/status', async route => {
    const data = await (await route.fetch()).json();
    data.printer.curr_nozzle_temp = 214;
    data.printer.feed_progress = {
      action: 'load', box_id: 0, slot: 1, phase: 'running', retry_allowed: false,
      reports: [1, 2, 3].map(current_status => ({feed_status: {current_status}})),
    };
    await route.fulfill({json: data});
  });
  await login(page, 'ace');
  await page.locator('#go-spool').click();
  await expect(page.locator('#spool-feed-status')).toContainText('Machine occupée');
  await expect(page.locator('#spool-feed-details')).toContainText('1 → 2 → 3');
  await expect(page.locator('#spool-feed-details')).toContainText('214 °C');
  await expect(page.locator('#feed')).toBeDisabled();
  await expect(page.locator('#retract')).toBeDisabled();
  await expect(page.locator('#feed-finish')).toBeEnabled();
});

test('une fin de retrait avec erreur conserve la chauffe restante et confirme toute nouvelle tentative', async ({ page }) => {
  const orders = [];
  await page.route('**/imprimante-api/status', async route => {
    const data = await (await route.fetch()).json();
    data.printer.feed_progress = {
      action: 'unload', box_id: 0, slot: null, phase: 'ended', retry_allowed: true,
      error_code: 10107, nozzle_target_left: 250,
      reports: [{feed_status: {current_status: 11}, loaded_slot: -1}],
    };
    await route.fulfill({json: data});
  });
  await page.route('**/imprimante-api/command', async route => {
    orders.push(route.request().postDataJSON());
    await route.fulfill({json: {ok: true, message: 'Commande fictive'}});
  });
  await login(page, 'ace');
  await page.locator('#go-spool').click();
  await expect(page.locator('#spool-feed-status')).toContainText('Retour au repos observé');
  await expect(page.locator('#spool-feed-status')).toContainText('10107');
  await expect(page.locator('#spool-feed-details')).toContainText('250 °C');
  await expect(page.locator('#spool-feed-details')).toContainText('Aucun emplacement engagé');
  await page.getByRole('button', {name:'Réessayer le retrait'}).click();
  await expect(page.locator('#confirm-dialog')).toBeVisible();
  expect(orders).toHaveLength(0);
  await page.locator('#confirm-yes').click();
  await expect.poll(() => orders.length).toBe(1);
  expect(orders[0]).toMatchObject({action: 'retract', box: 0});
});

test('une réaction absente ne propose le nouvel essai que pour la case du chargement', async ({ page }) => {
  await page.route('**/imprimante-api/status', async route => {
    const data = await (await route.fetch()).json();
    data.printer.feed_progress = {
      action: 'load', box_id: 0, slot: 2, phase: 'no_reaction', retry_allowed: true, reports: [],
    };
    await route.fulfill({json: data});
  });
  await login(page, 'ace');
  await page.locator('#go-spool').click();
  await expect(page.locator('#spool-feed-status')).toContainText('Aucune réaction observée');
  await page.locator('#spool-slot-options label').nth(1).click();
  await expect(page.locator('#feed')).toHaveText('Réessayer le chargement');
  await page.locator('#spool-slot-options label').first().click();
  await expect(page.locator('#feed')).toHaveText('Charger');
});
