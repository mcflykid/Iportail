const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

/** Refonte B (#548, groupe 5) : pages Fichiers et Envoyer, détails, renommage, téléchargements, lancement. */
const file = (name, size, extra = {}) => ({name, size_mb: size, is_dir: false, path: '/', handle: 'h-' + name, ...extra});
const LOCAL = [
  {name: 'Archives', size_mb: null, is_dir: true, path: '/', handle: 'd-archives'},
  file('Cube de calibration.gcode', 2.6, {details: {seconds: 2760, material: 'PLA', layer_mm: 0.2, x: 40, y: 40, z: 40}}),
  file('Boîte de rangement avec couvercle à charnière.gcode', 8.4),
  file('Support de téléphone.gcode', 5.1),
];
const CLOUD = [
  file('Cube de calibration.gcode', 2.6, {details: {seconds: 2760, material: 'PLA', layer_mm: 0.2, x: 40, y: 40, z: 40}}),
  file('Support de téléphone.gcode', 5.1),
  file('Clip de câble.stl', 0.4),
];

/** Données fictives : la démonstration ne contient ni dossier ni modèle à trancher. */
async function fixtureFiles(page, {usb = 'liste'} = {}) {
  await page.route('**/imprimante-api/files/**', route => {
    const url = new URL(route.request().url());
    const source = url.pathname.split('/').pop();
    if (source === 'cloud') return route.fulfill({json: {files: CLOUD, page: 1, has_more: false, path: '/'}});
    if (source === 'usb' && usb === 'erreur') return route.fulfill({status: 503, json: {ok: false, message: 'Liste indisponible.'}});
    if (source === 'usb' && usb === 'vide') return route.fulfill({json: {files: [], path: '/'}});
    return route.fulfill({json: {files: LOCAL, page: 1, has_more: false, path: url.searchParams.get('path') || '/'}});
  });
}

test('Fichiers : un titre de page, une rangée de commandes et « Imprimer » visible sur chaque G-code', async ({page}) => {
  await page.setViewportSize({width: 1366, height: 768});
  await fixtureFiles(page);
  await login(page, 'files');
  const head = page.locator('#tab-files .workshop-page-head');
  await expect(head.getByRole('heading', {name: 'Fichiers', exact: true})).toBeVisible();
  await expect(head.locator('[data-context-help="files"]')).toBeVisible();
  await expect(page.locator('.files-card [data-context-help]')).toHaveCount(0);
  // Libellés écrits dans les commandes, plus au-dessus ; « Emplacement » reste lu par les lecteurs d’écran.
  await expect(page.getByRole('group', {name: 'Emplacement'})).toBeVisible();
  await expect(page.getByRole('textbox', {name: 'Dossier', exact: true})).toBeVisible();
  await expect(page.getByRole('combobox', {name: 'Trier'})).toBeVisible();
  await expect(page.getByRole('searchbox', {name: 'Rechercher sur cette page'})).toHaveAttribute('placeholder', 'Rechercher sur cette page');
  const boxes = await Promise.all(['#files-form .files-sources', '#file-path-label', '#parent-folder', '#files-form [type=submit]', '.files-search-field', '.files-sort-field']
    .map(selector => page.locator(selector).boundingBox()));
  expect(new Set(boxes.map(box => Math.round(box.height)))).toEqual(new Set([36]));
  expect(new Set(boxes.map(box => Math.round(box.y))).size).toBe(1);

  const rows = page.locator('#file-rows tr');
  await expect(rows).toHaveCount(4);
  const folder = rows.filter({hasText: 'Archives'});
  await expect(folder.locator('.files-row-primary')).toHaveText('Ouvrir');
  await expect(folder.getByRole('button', {name: /Actions du fichier/})).toHaveCount(0);
  const cube = rows.filter({hasText: 'Cube de calibration'});
  await expect(cube.getByRole('button', {name: 'Imprimer', exact: true})).toBeVisible();
  await cube.getByRole('button', {name: /Actions du fichier/}).click();
  const menu = page.locator('.files-action-menu:popover-open');
  await expect(menu.getByRole('button')).toHaveText(['Détails du fichier', 'Supprimer']);
  await page.keyboard.press('Escape');
  // Cinq à six lignes tiennent dans l’écran de 1366 × 768.
  expect((await rows.last().boundingBox()).y + 56).toBeLessThanOrEqual(768);
});

test('Fichiers : le menu Cloud garde ses commandes et la sélection remplace l’état', async ({page}) => {
  await fixtureFiles(page);
  await login(page, 'files');
  await page.locator('[data-source=cloud]').click();
  const rows = page.locator('#file-rows tr');
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({hasText: 'Clip de câble.stl'}).locator('.files-row-primary')).toHaveCount(0);
  await rows.first().getByRole('button', {name: /Actions du fichier/}).click();
  await expect(page.locator('.files-action-menu:popover-open').getByRole('button'))
    .toHaveText(['Télécharger', 'Renommer', 'Ajouter à la file', 'Détails du fichier', 'Supprimer']);
  await page.keyboard.press('Escape');
  await rows.nth(0).locator('input[type=checkbox]').check();
  await rows.nth(1).locator('input[type=checkbox]').check();
  const header = page.locator('.files-card > .atelier-card-header');
  await expect(header.locator('#files-state')).toBeHidden();
  await expect(header.locator('#cloud-selected-count')).toHaveText('2 sélections');
  await expect(header.locator('#cloud-selected-size')).toHaveText('7,7 Mo');
  for (const name of ['Télécharger', 'Supprimer', 'Décocher']) await expect(header.getByRole('button', {name, exact: true})).toBeVisible();
  const title = await header.getByRole('heading').boundingBox();
  const clear = await header.getByRole('button', {name: 'Décocher'}).boundingBox();
  expect(Math.abs(title.y + title.height / 2 - clear.y - clear.height / 2)).toBeLessThanOrEqual(4);
  await expect(page.locator('#cloud-quota')).toHaveText('184 Mo sur 2 Go');
  const quota = await page.locator('#cloud-quota').boundingBox();
  const bar = await page.locator('#cloud-quota-bar').boundingBox();
  expect(Math.abs(quota.y + quota.height / 2 - bar.y - bar.height / 2)).toBeLessThanOrEqual(4);
});

test('Fichiers : « Imprimer » se grise dès que l’imprimante est occupée, sans ouvrir de menu', async ({page}) => {
  let available = true;
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), json = await response.json();
    json.printer.is_available = available;
    await route.fulfill({response, json});
  });
  await fixtureFiles(page);
  await login(page, 'files');
  await page.locator('[data-source=cloud]').click();
  const print = page.locator('#file-rows tr').first().getByRole('button', {name: 'Imprimer', exact: true});
  await expect(print).toBeEnabled();
  available = false;
  await expect(print).toBeDisabled({timeout: 20000});
  await expect(print).toHaveAttribute('title', 'L’imprimante est occupée.');
});

test('Fichiers : chaque état de la liste est écrit dans la carte', async ({page}) => {
  await fixtureFiles(page, {usb: 'erreur'});
  await login(page, 'files');
  const empty = page.locator('#files-empty');
  await page.locator('#files-search').fill('zzz');
  await expect(empty).toBeVisible();
  await expect(page.locator('#files-empty-text')).toHaveText('Aucun fichier ne correspond à « zzz ».');
  await expect(page.locator('#files-empty-hint')).toHaveText('Modifiez la recherche ou videz le champ.');
  await expect(page.locator('#files-state')).toHaveText('0 éléments');
  await page.locator('#files-search').fill('');
  await expect(empty).toBeHidden();
  await page.locator('[data-source=usb]').click();
  await expect(page.locator('#files-state')).toHaveText('Liste indisponible.');
  await expect(page.locator('#files-empty-text')).toHaveText('Liste indisponible.');
  await expect(page.locator('#files-empty-hint')).toHaveText('Vérifiez la clé puis actualisez la liste.');
  await expect(empty).toHaveAttribute('data-state', 'error');
  // Liste non reçue : un mot dans l’en-tête, la phrase d’origine dans la carte.
  await page.locator('#file-path').fill('/Modèles');
  await page.locator('#files-search').dispatchEvent('input');
  await expect(page.locator('#files-state')).toHaveText('En attente');
  await expect(page.locator('#files-empty-text')).toHaveText('Liste non reçue. Actualisez ; les résultats arrivent par MQTT.');
});

test('Fichiers : un dossier vide l’écrit dans la carte', async ({page}) => {
  await fixtureFiles(page, {usb: 'vide'});
  await login(page, 'files');
  await page.locator('[data-source=usb]').click();
  await expect(page.locator('#files-empty-text')).toHaveText('Ce dossier est vide.');
  await expect(page.locator('#files-empty')).toHaveAttribute('data-state', 'empty');
  await expect(page.locator('#tab-files .files-table thead')).toBeHidden();
});

test('Envoyer : titre et limites en haut, deux cartes de même hauteur', async ({page}) => {
  await page.setViewportSize({width: 1366, height: 768});
  await login(page, 'upload');
  const head = page.locator('#tab-upload .workshop-page-head');
  await expect(head.getByRole('heading', {name: 'Envoyer', exact: true})).toBeVisible();
  await expect(head.locator('#upload-limits')).toHaveText('G-code, STL ou 3MF, jusqu’à 100 Mo. Seul le G-code peut être imprimé.');
  const [fileCard, sendCard] = await Promise.all(['.upload-file-card', '.upload-send-card'].map(s => page.locator(s).boundingBox()));
  expect(Math.round(fileCard.y)).toBe(Math.round(sendCard.y));
  expect(Math.round(fileCard.height)).toBe(Math.round(sendCard.height));
  expect(fileCard.width).toBeGreaterThan(sendCard.width);
  const form = page.locator('#upload-form');
  await form.locator('input[type=file]').setInputFiles({name: 'Support de téléphone.gcode', mimeType: 'text/plain', buffer: Buffer.from('G28\n')});
  await form.locator('[name=mode]').selectOption('save-print');
  await expect(page.locator('#upload-file-name')).toHaveText('Support de téléphone.gcode');
  const mode = form.locator('[name=mode]');
  expect(await mode.evaluate(select => select.scrollWidth <= select.clientWidth)).toBe(true);
  const submit = form.getByRole('button', {name: 'Envoyer et imprimer'});
  const footer = await page.locator('.upload-send-card .atelier-card-footer').boundingBox();
  const button = await submit.boundingBox();
  expect(button.x).toBeGreaterThan(footer.x + footer.width / 2);
});

test('Lancer l’impression : une fenêtre de 640 qui tient en 1366 × 768, réduite pendant le transfert', async ({page}) => {
  await page.setViewportSize({width: 1366, height: 768});
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/imprimante-api/upload', async route => { await gate; await route.fulfill({json: {ok: true, message: 'Envoi fictif'}}); });
  await login(page, 'upload');
  const form = page.locator('#upload-form');
  const gcode = '; filament_type = PLA;PETG\n; filament_colour = #FF7A00;#2B5CA8\nG28\n';
  await form.locator('input[type=file]').setInputFiles({name: 'Support de téléphone.gcode', mimeType: 'text/plain', buffer: Buffer.from(gcode)});
  await form.locator('[name=mode]').selectOption('save-print');
  await form.getByRole('button', {name: 'Envoyer et imprimer'}).click();
  const dialog = page.getByRole('dialog', {name: 'Lancer l’impression'});
  await expect(dialog).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const box = await dialog.boundingBox();
  expect(Math.round(box.width)).toBe(640);
  expect(box.height).toBeLessThanOrEqual(736);

  const body = dialog.locator('.confirmation-body');
  const desktop = await body.evaluate(element => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    bands: [...element.querySelectorAll('.print-band')].map(band => [
      band.classList[1], band.offsetHeight,
    ]),
  }));
  expect(desktop.scrollHeight, JSON.stringify(desktop)).toBeLessThanOrEqual(desktop.clientHeight);

  // Les deux textes tiennent encore côte à côte quand la fenêtre est un peu moins large.
  await page.setViewportSize({width: 660, height: 768});
  const statusRowGap = await dialog.locator('.print-status-band').evaluate(band => {
    const [question, status] = band.children;
    return Math.abs(question.offsetTop - status.offsetTop);
  });
  expect(statusRowGap).toBeLessThanOrEqual(1);
  await page.setViewportSize({width: 1366, height: 768});
  // Une ligne par filament, l’étiquette à gauche du choix.
  const rows = dialog.locator('#print-ace-rows .print-ace-row');
  await expect(rows).toHaveCount(2);
  const label = await rows.first().locator('span').first().boundingBox();
  const choice = await rows.first().locator('select').boundingBox();
  expect(choice.x).toBeGreaterThan(label.x + label.width);
  expect(Math.abs(label.y + label.height / 2 - choice.y - choice.height / 2)).toBeLessThanOrEqual(4);
  await expect(dialog.locator('.print-ace-tile')).toHaveCount(2);
  await expect(dialog.locator('#print-question')).toHaveText('Vérifiez que le plateau est libre.');
  await expect(dialog.locator('#print-target')).toHaveAttribute('data-state', 'paused');
  // Les options tiennent sur deux rangées.
  const options = await dialog.locator('.print-option-list label').evaluateAll(labels => labels.map(label => Math.round(label.getBoundingClientRect().y)));
  expect(new Set(options).size).toBe(2);
  for (const select of await rows.locator('select').all()) {
    await select.selectOption({index: 1});
  }
  await expect(dialog.locator('#print-target')).toHaveAttribute('data-state', 'ready');
  await dialog.getByRole('button', {name: 'Lancer l’impression'}).click();
  await expect(dialog.locator('#print-result')).toBeVisible();
  for (const band of ['.print-destination-band', '.print-options-band', '.print-status-band']) await expect(dialog.locator(band)).toBeHidden();
  await expect(dialog.locator('.print-job-band')).toBeVisible();
  await expect(dialog.locator('.confirmation-footer')).toBeHidden();
  release();
  await expect(dialog.getByRole('button', {name: 'Fermer'})).toBeVisible();
  await expect(dialog.locator('.confirmation-footer')).toBeVisible();
});

test('Détails, renommage et téléchargements suivent la maquette', async ({page}) => {
  await page.clock.install();
  await page.route('**/imprimante-api/cloud/downloads', route => route.fulfill({json: {
    downloads: JSON.parse(route.request().postData()).handles.map(() => ({url: '/imprimante-api/download/fictif', expires_in: 300})),
  }}));
  await fixtureFiles(page);
  await login(page, 'files');
  const cube = page.locator('#file-rows tr').filter({hasText: 'Cube de calibration'});
  await cube.getByRole('button', {name: /Actions du fichier/}).click();
  await page.locator('.files-action-menu:popover-open').getByRole('button', {name: 'Détails du fichier'}).click();
  const details = page.getByRole('dialog', {name: 'Cube de calibration.gcode'});
  await expect(details.locator('.file-preview-picture')).toBeVisible();
  await expect(details.locator('dt')).toHaveText(['Taille du fichier', 'Durée estimée', 'Matériau', 'Épaisseur de couche', 'Dimensions']);
  const [size, duration] = await details.locator('.file-preview-facts > div').evaluateAll(items => items.slice(0, 2).map(item => item.getBoundingClientRect().toJSON()));
  expect(Math.round(size.y)).toBe(Math.round(duration.y));
  await details.getByRole('button', {name: 'Fermer'}).click();
  await expect(page.locator('.file-preview-dialog')).toHaveCount(0);

  await page.locator('[data-source=cloud]').click();
  const rows = page.locator('#file-rows tr');
  await rows.first().getByRole('button', {name: /Actions du fichier/}).click();
  await page.locator('.files-action-menu:popover-open').getByRole('button', {name: 'Renommer'}).click();
  const rename = page.getByRole('dialog', {name: 'Renommer le fichier'});
  await rename.getByLabel('Nouveau nom').fill('Support de téléphone');
  await expect(rename.locator('#cloud-rename-state')).toHaveText('Ce nom existe déjà dans le dossier.');
  await expect(rename.getByLabel('Nouveau nom')).toHaveAttribute('aria-invalid', 'true');
  const field = await rename.locator('.file-name-field').boundingBox();
  const extension = await rename.locator('#cloud-rename-extension').boundingBox();
  expect(extension.x + extension.width).toBeLessThanOrEqual(field.x + field.width);
  await rename.getByRole('button', {name: 'Annuler'}).click();

  await rows.nth(0).locator('input[type=checkbox]').check();
  await page.locator('#cloud-download-selected').click();
  const downloads = page.getByRole('dialog', {name: 'Téléchargements'});
  await expect(downloads.getByRole('link', {name: 'Télécharger'})).toHaveClass(/atelier-control-primary/);
  await page.clock.fastForward(301000);
  await expect(downloads.locator('.download-expiry')).toHaveText('Lien expiré');
  await expect(downloads.getByRole('button', {name: 'Obtenir le lien'})).toBeVisible();
});

test('Fichiers sur téléphone : la sélection et les lignes tiennent dans la largeur', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await fixtureFiles(page);
  await login(page, 'files');
  await page.locator('[data-source=cloud]').click();
  const rows = page.locator('#file-rows tr');
  await rows.nth(0).locator('input[type=checkbox]').check();
  await expect(page.locator('#cloud-clear-selection')).toBeInViewport();
  const clear = await page.locator('#cloud-clear-selection').boundingBox();
  expect(clear.x + clear.width).toBeLessThanOrEqual(390);
  await expect(rows.first().locator('.file-row-size')).toHaveText('2,6 Mo');
  await expect(rows.first().locator('td.files-size')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('Lancer l’impression sur téléphone : aucun champ ne dépasse de la fenêtre', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await fixtureFiles(page);
  await login(page, 'files');
  await page.locator('#file-rows [data-file-print]').first().click();
  const dialog = page.getByRole('dialog', {name: 'Lancer l’impression'});
  await expect(dialog).toBeVisible();
  // Le choix du séchage garde son option la plus longue sans pousser la fenêtre.
  const overflow = await dialog.evaluate(element => {
    const box = element.getBoundingClientRect();
    return [...element.querySelectorAll('label, select, button, p')]
      .filter(child => child.getClientRects().length)
      .map(child => [child.id || child.className || child.tagName, Math.round(child.getBoundingClientRect().right - box.right)])
      .filter(([, excess]) => excess > 0);
  });
  expect(overflow).toEqual([]);
});
