const { createHash } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { test, expect } = require('./fixtures.cjs');
const { login, openSection } = require('./helpers.cjs');

test('Ω retrouve le diagnostic et le témoin sans envoyer de commande', async ({page}) => {
  const changes = [];
  page.on('request', request => {
    if (request.url().includes('/imprimante-api/') && request.method() !== 'GET') changes.push(new URL(request.url()).pathname);
  });
  await login(page, 'settings');
  const mutations = () => changes.filter(path => !['/imprimante-api/preview', '/imprimante-api/camera-close'].includes(path));
  const toggle = page.locator('#developer-mode');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  const devTab = page.locator('#atelier-tabs [data-tab=developer]');
  await expect(devTab).toBeHidden();
  await expect(page.locator('.developer-card')).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(devTab).toBeVisible();
  await expect(page.locator('#tab-developer')).toBeHidden();
  await expect(page.locator('#diagnostic-download')).toBeVisible();
  await openSection(page, 'developer');
  const tools = page.locator('#tab-developer .developer-card');
  await expect(tools).toBeVisible();
  await expect(page.locator('.developer-card')).toHaveCount(1);
  await tools.getByText('Contrôles relevés', {exact:true}).click();
  await expect(tools.getByRole('combobox', {name:'Onglet relevé'})).toHaveValue('settings');
  await expect(tools.getByText(/Dernier relevé : Réglages, il y a \d+ s/)).toBeVisible();
  const inventory = JSON.parse(await tools.getByLabel('Contrôles de l’onglet relevé').textContent());
  expect(inventory.contrôles.find(row => row.repère === 'diagnostic-download').masqué).toBe(false);
  await tools.getByRole('button', {name:'Relever le diagnostic'}).click();
  await expect(tools.getByLabel('Diagnostic du serveur')).toContainText('serialized_mapping');
  await expect(tools.getByLabel('Diagnostic du serveur')).toContainText('"observed_slot": 3');
  await tools.getByRole('tab', {name:/^Requêtes de la page/}).click();
  const requests = tools.getByRole('list', {name:'Requêtes', exact:true});
  await tools.getByLabel('Route').selectOption('/diagnostic');
  await expect(requests).toContainText(/GET \/diagnostic\s+réponse 200/);
  await tools.getByText('Simulation', {exact:true}).click();
  await tools.getByLabel('Simulation GET en démo').selectOption('timeout');
  await tools.getByRole('button', {name:'Armer la simulation'}).click();
  await tools.getByLabel('Statut').selectOption('retry');
  await expect(requests).toContainText(/Reprise · GET \/diagnostic\s+interruption/);
  await tools.getByText('Rapport expurgé', {exact:true}).click();
  await tools.getByRole('button', {name:'Copier un rapport expurgé'}).click();
  const report = JSON.parse(await tools.getByLabel('Aperçu du rapport expurgé').inputValue());
  expect(report.version).toMatch(/^\d+\.\d+\.\d+$/);
  expect(report.ace[0].observed_slot).toBe(3);
  expect(report.requêtes.every(row => !row.route.includes('?'))).toBe(true);
  expect(report.requêtes.length).toBeLessThanOrEqual(20);

  await tools.getByText('Pièce témoin', {exact:true}).click();
  await expect(tools.getByText(/10 couches/)).toBeVisible();
  for (const format of ['STL', '3MF', 'GCODE', 'GCODE.3MF']) {
    const link = tools.getByRole('link', {name:format, exact:true});
    const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
    const bytes = await readFile(await download.path());
    const digest = createHash('sha256').update(bytes).digest('hex');
    await expect(link.locator('..').locator('code')).toHaveText(digest);
  }
  expect(mutations()).toEqual([]);
  await page.reload();
  await openSection(page, 'settings');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(devTab).toBeVisible();
  await openSection(page, 'developer');
  await tools.getByRole('button', {name:'Désactiver le mode développeur'}).click();
  await expect(devTab).toBeHidden();
  await expect(page.locator('#tab-settings')).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.developer-card')).toHaveCount(0);
  expect(mutations()).toEqual([]);
});

test('une interruption hors de l’onglet signale un incident jusqu’à son ouverture', async ({page}) => {
  await login(page, 'settings');
  await page.locator('#developer-mode').click();
  const dot = page.locator('[data-tab=developer] .developer-unread');
  await expect(dot).toBeHidden();
  await page.route('**/imprimante-api/files/local?**', route => route.abort());
  await openSection(page, 'files');
  await page.locator('[data-source=local]').click();
  await expect(dot).toBeVisible();
  await openSection(page, 'developer');
  await expect(dot).toBeHidden();
  await page.getByRole('tab', {name:/^Requêtes de la page/}).click();
  await expect(page.getByRole('list', {name:'Requêtes', exact:true})).toContainText('interruption');
  await page.getByText('Contrôles relevés', {exact:true}).click();
  const picker = page.getByRole('combobox', {name:'Onglet relevé'});
  await expect(picker).toHaveValue('files');
  await picker.selectOption('settings');
  await expect(page.getByText(/Dernier relevé : Réglages/)).toBeVisible();
  await picker.selectOption('files');
  await expect(page.getByText(/Dernier relevé : Fichiers/)).toBeVisible();
});

test('la page suit l’ordre validé : actions, état, constats et serveur, journal, outils repliés', async ({page}) => {
  await login(page, 'settings');
  await page.locator('#developer-mode').click();
  await openSection(page, 'developer');
  const tools = page.locator('#tab-developer .developer-card');
  const top = async locator => (await locator.boundingBox()).y;
  const refresh = tools.getByRole('button', {name:'Relever le diagnostic'});
  const compare = tools.getByRole('button', {name:'Fixer un point de comparaison'});
  const tiles = tools.getByRole('navigation', {name:'État en un coup d’œil'});
  const findings = tools.getByRole('heading', {name:'À examiner'});
  const server = tools.getByRole('heading', {name:'Serveur', exact:true});
  const journal = tools.getByRole('heading', {name:'Journal'});
  const toolbox = tools.getByRole('heading', {name:'Outils', exact:true});
  // Les deux actions principales ne sont plus sous dix sections.
  await expect(refresh).toBeInViewport();
  await expect(compare).toBeInViewport();
  await expect(tools.getByRole('button', {name:'Copier le rapport', exact:true})).toBeVisible();
  await expect(tools.getByRole('button', {name:'Désactiver le mode développeur'})).toContainText('Quitter');
  expect(await top(refresh)).toBeLessThan(await top(tiles.locator('button').first()));
  await expect(tiles.locator('button')).toHaveCount(6);
  expect(await top(tiles.locator('button').first())).toBeLessThan(await top(findings));
  expect(Math.abs(await top(findings) - await top(server))).toBeLessThan(2);
  expect(await top(server)).toBeLessThan(await top(journal));
  expect(await top(journal)).toBeLessThan(await top(toolbox));
  // Les outils sont repliés, chacun avec une phrase d’explication.
  for (const name of ['Rapport expurgé', 'Bandeaux et fraîcheur des données', 'Contrôles relevés', 'Pièce témoin']) {
    const tool = tools.locator('details', {has: page.locator('summary', {hasText: name})});
    await expect(tool).not.toHaveJSProperty('open', true);
    await expect(tool.locator('.developer-hint').first()).not.toBeEmpty();
  }
  // Un seul journal, quatre vues, au clavier comme à la souris.
  const tabs = tools.getByRole('tab');
  await expect(tabs).toHaveCount(4);
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await tabs.nth(0).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(1)).toBeFocused();
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(tools.getByRole('list', {name:'Requêtes', exact:true})).toBeVisible();
  await expect(tools.getByRole('list', {name:'Activité unifiée'})).toBeHidden();
  await page.keyboard.press('End');
  await expect(tabs.nth(3)).toHaveAttribute('aria-selected', 'true');
  await expect(tools.getByRole('list', {name:'Erreurs du navigateur', exact:true})).toBeVisible();
  // Les actions du haut fonctionnent : relevé, point de comparaison, copie.
  await refresh.click();
  await expect(tools.getByRole('status')).toHaveText('Diagnostic relevé.');
  await expect(tools.getByRole('list', {name:'Connexions'})).toContainText('MQTT');
  await compare.click();
  await expect(tools.getByRole('status')).toHaveText('Point de comparaison fixé.');
  await tools.getByRole('button', {name:'Copier le rapport', exact:true}).click();
  expect(JSON.parse(await tools.getByLabel('Aperçu du rapport expurgé').inputValue()).version).toMatch(/^\d+\.\d+\.\d+$/);
});
