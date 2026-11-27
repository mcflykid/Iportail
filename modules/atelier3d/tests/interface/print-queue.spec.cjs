const {test, expect} = require('./fixtures.cjs');
const {login, openSection,chooseFileAction}=require('./helpers.cjs');

test('la file prépare la confirmation sans émettre d’ordre', async ({page}) => {
  let items = [], orders = 0;
  await page.route('**/imprimante-api/print-queue', route => {
    if (route.request().method() === 'POST') {
      const {handle} = route.request().postDataJSON();
      items = [
        {handle:'missing', name:'Fichier indisponible.gcode', available:false},
        {handle, name:'Cube de calibration.gcode', available:true},
      ];
    }
    return route.fulfill({json:{items}});
  });
  await page.route('**/imprimante-api/command', route => { orders++; return route.abort(); });
  await login(page, 'files');
  await page.locator('[data-source=cloud]').click();
  await chooseFileAction(page.locator('#file-rows tr').first(), 'Ajouter à la file');
  await expect(page.locator('#message-text')).toContainText('Fichier ajouté à la file d’attente.');
  await openSection(page, 'overview');
  await page.locator('#queue-open').click();
  await expect(page.locator('#queue-list')).toContainText('Fichier indisponible.gcode');
  await page.locator('#queue-next').click();
  const dialog = page.getByRole('dialog',{name:'Lancer l’impression'});
  await expect(dialog).toContainText('Cube de calibration.gcode');
  await page.keyboard.press('Escape');
  expect(orders).toBe(0);
  expect(items).toHaveLength(2);
});

test('une impression terminée propose la suivante sans lancer de commande', async ({page}) => {
  let complete = false, orders = 0;
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch();
    const json = await response.json();
    Object.assign(json.printer, {
      command_project:'fixture', job_complete:complete, job_in_progress:!complete,
    });
    await route.fulfill({response, json});
  });
  await page.route('**/imprimante-api/print-queue', route => route.fulfill({json:{
    items:[{handle:'demo-file', name:'Boîte de rangement.gcode', available:true}],
  }}));
  await page.route('**/imprimante-api/command', route => { orders++; return route.abort(); });
  await login(page, 'overview');
  complete = true;
  await expect(page.locator('#message-text')).toContainText(
    'Vérifiez que le plateau est libre avant d’imprimer « Boîte de rangement.gcode ».'
  );
  expect(orders).toBe(0);
});

test('la confirmation mémorise les emplacements sans envoyer d’ordre', async ({page}) => {
  let added, orders = 0;
  await page.route('**/imprimante-api/print-queue', route => {
    added = route.request().postDataJSON();
    return route.fulfill({json:{items:[]}});
  });
  await page.route('**/imprimante-api/command', route => { orders++; return route.abort(); });
  await login(page, 'files');
  await page.locator('[data-source=cloud]').click();
  await chooseFileAction(page.locator('#file-rows tr').first(), 'Imprimer');
  await page.locator('#print-ace-rows select').first().selectOption('1');
  await page.locator('#print-add-slot').click();
  await page.locator('#print-ace-rows select').nth(1).selectOption('3');
  await page.locator('#print-queue-add').click();
  await expect(page.locator('#print-dialog')).toBeHidden();
  expect(added).toMatchObject({action:'add', slots:[1,3]});
  expect(orders).toBe(0);
});

test('une file vide explique comment la remplir et masque le plateau libéré', async ({page}) => {
  await page.route('**/imprimante-api/print-queue', route => route.fulfill({json:{items:[]}}));
  await login(page, 'overview');
  await page.locator('#queue-open').click();
  const dialog = page.getByRole('dialog', {name:'File d’attente'});
  await expect(dialog.getByText('La file d’attente est vide')).toBeVisible();
  await expect(dialog.locator('#queue-next')).toBeHidden();
  await dialog.getByRole('button', {name:'Ajouter un fichier'}).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#tab-files')).toBeVisible();
});

for (const [scenario, loadState, material, warns, slotCount = 4] of [
  ['tous les emplacements vides', false, 'PLA', true],
  ['du PLA chargé', true, 'PLA', true],
  ['de l’ASA chargé', true, 'ASA', false],
  ['un emplacement d’état inconnu', undefined, 'PLA', false],
  ['un emplacement absent du relevé', false, 'PLA', false, 3],
  ['aucun emplacement renseigné', false, 'PLA', false, 0],
]) {
  test(`alerte filament dans la file avec ${scenario}`, async ({page}) => {
    await page.route('**/imprimante-api/status', async route => {
      const response = await route.fetch();
      const json = await response.json();
      for (const box of json.printer.boxes) {
        box.spools = box.spools.slice(0, slotCount).map((spool, index) => ({
          ...spool, spool_loaded:index === 0 ? loadState : false, material_type:material,
        }));
      }
      await route.fulfill({response, json});
    });
    await page.route('**/imprimante-api/print-queue', route => route.fulfill({json:{
      items:[{handle:'asa', name:'Boîte ASA.gcode', available:true, details:{filaments:[{material:'ASA'}]}}],
    }}));
    await login(page, 'overview');
    await page.locator('#queue-open').click();
    const row = page.getByRole('dialog', {name:'File d’attente'}).getByRole('listitem')
      .filter({hasText:'Boîte ASA.gcode'});
    await expect(row).toBeVisible();
    const warning = row.getByText('Aucune bobine ASA chargée : chargez-la avant le lancement.');
    if (warns) await expect(warning).toBeVisible();
    else await expect(warning).toHaveCount(0);
  });
}

test('la fin enchaînée suit le temps restant de la tâche active', async ({page}) => {
  const now = new Date('2026-11-14T10:00:00Z');
  await page.clock.setFixedTime(now);
  let remaining = 30;
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch();
    const json = await response.json();
    Object.assign(json.printer, {job_in_progress:true, job_time_remaining:remaining});
    await route.fulfill({response,json});
  });
  await page.route('**/imprimante-api/print-queue', route => route.fulfill({json:{
    items:[{handle:'demo', name:'Cube.gcode', available:true, details:{seconds:600}}],
  }}));
  await login(page, 'overview');
  await page.locator('#queue-open').click();
  const totals = page.locator('#queue-totals');
  await expect(totals).toContainText('Fin si enchaînée 11:40');
  remaining = null;
  await expect(totals).not.toContainText('Fin si enchaînée');
  remaining = 15;
  await expect(totals).toContainText('Fin si enchaînée 11:25');
});
