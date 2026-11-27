const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

// #466 : phases distinctes, fin conservée, absences nommées et identité précise des bobines.
// Données fictives uniquement (serveur de démonstration) ; aucune commande n’est envoyée.

const start = Date.parse('2026-11-14T13:00:00Z') / 1000;
const timeline = kinds => kinds.map(([kind, minutes]) => ({kind, time:start + minutes * 60}));

/** Remplace l’impression de démonstration par l’état demandé. */
async function printerState(page, patch) {
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), json = await response.json();
    json.updated_at = json.mqtt_updated_at = '2026-11-14T14:00:00Z';
    const values = typeof patch === 'function' ? patch(json) : patch;
    const {task_details: details, ...printer} = values;
    Object.assign(json.printer, printer);
    if (details) Object.assign(json.printer.task_details, details);
    await route.fulfill({response, json});
  });
}

test('le nivellement garde sa phase après le préchauffage', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await printerState(page, {
    job_name:'Boîte · PLA', job_state:'printing', job_in_progress:true, is_busy:true,
    print_timeline:timeline([['preheating', 0], ['leveling', 6], ['printing', 12], ['paused', 30], ['resumed', 35]]),
  });
  await login(page);
  const band = page.locator('#printer-task-timeline');
  await expect(band).toBeVisible();
  await expect(band.locator('.timeline-legend span')).toHaveText(['Préchauffage', 'Mise à niveau du plateau', 'Impression', 'Pause']);
  await expect(page.locator('#printer-task-markers button')).toHaveCount(5);
  const heat = band.locator('.timeline-phases [data-phase="preheating"]');
  const level = band.locator('.timeline-phases [data-phase="leveling"]');
  await expect(level).toHaveCount(1);
  const colors = await Promise.all([heat, level].map(bar => bar.evaluate(el => getComputedStyle(el).backgroundColor)));
  expect(colors[0]).not.toBe(colors[1]);
});

test('après une fin ou un arrêt, la frise reste lisible', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  let events = timeline([['preheating', 0], ['leveling', 5], ['printing', 10], ['failed', 50]]);
  await printerState(page, () => ({
    job_name:'', job_state:'idle', job_in_progress:false, job_is_paused:false, is_busy:false, print_timeline:events,
  }));
  await login(page);
  const band = page.locator('#printer-task-timeline');
  await expect(band).toBeVisible();
  await expect(page.locator('#printer-task-markers button').last()).toHaveAttribute('data-kind', 'failed');
  await expect(band.locator('.timeline-phases span')).toHaveCount(3);
  await expect(page.locator('#printer-task-markers button').last()).toHaveAttribute('title', /Impression arrêtée/);
  // Une fin reçue seule : pas de frise vide.
  events = timeline([['finished', 0]]);
  await page.reload();
  await openSection(page, 'overview');
  await expect(band).toBeHidden();
});

test('le détail nomme chaque état de l’impression', async ({page}) => {
  let state = 'preheating';
  await printerState(page, () => ({job_name:'Boîte · PLA', job_state:state, job_is_paused:state === 'paused'}));
  await login(page);
  const dialog = page.locator('#past-task-dialog');
  for (const [kind, label, tone] of [
    ['downloading', 'Téléchargement en cours', 'active'],
    ['checking', 'Vérification…', 'active'],
    ['preheating', 'Préchauffage', 'active'],
    ['leveling', 'Mise à niveau du plateau', 'active'],
    ['printing', 'Impression en cours', 'active'],
    ['paused', 'Impression en pause', 'paused'],
    ['finished', 'Impression terminée', 'active'],
    ['failed', 'Impression arrêtée', 'stopped'],
  ]) {
    state = kind;
    await page.reload();
    await openSection(page, 'overview');
    await page.locator('#task-details-open').click();
    await expect(dialog.locator('#past-task-state')).toHaveText(label);
    await expect(dialog.locator('#past-task-state')).toHaveAttribute('data-state', tone);
  }
});

test('une donnée absente est nommée, un zéro valide reste affiché', async ({page}) => {
  let name = 'Support sans suffixe.gcode';
  let parameters = {};
  await printerState(page, () => ({
    job_name:name, job_state:'printing', job_in_progress:true, job_progress:0,
    job_current_layer:40, job_total_layers:120, job_time_remaining:null,
    task_details:{layers:null, dimensions:null, estimated_time:null, material_grams:0, parameters},
  }));
  await login(page);
  const dialog = page.locator('#past-task-dialog');
  const value = (host, label) => dialog.locator(`#${host} .task-detail-metric`).filter({has:page.locator('dt', {hasText:label})});
  await page.locator('#task-details-open').click();
  // Couches reçues de l’imprimante même sans métadonnées du fichier ; 0 % est une vraie progression.
  await expect(value('task-detail-progress', 'Couches').locator('dd')).toHaveText('40 / 120');
  await expect(value('task-detail-progress', 'Progression').locator('dd')).toHaveText('0 %');
  await expect(value('task-detail-progress', 'Temps restant').locator('dd')).toHaveText('Non fourni');
  await expect(value('past-task-data', 'Dimensions').locator('dd')).toHaveText('Non fourni');
  // Le Cloud envoie 0 g quand il ne sait pas : ce n’est pas une mesure.
  await expect(value('past-task-data', 'Filament estimé').locator('dd')).toHaveText('Non fourni');
  // Sans suffixe exploitable, aucune origine « nom du fichier » n’est attribuée à l’absence.
  await expect(value('past-task-data', 'Temps estimé')).toHaveText('Temps estiméNon fourni');
  await expect(dialog.locator('#past-task-partial')).toBeVisible();
  await expect(dialog.locator('#past-task-parameters')).toHaveText('Réglages non fournis pour ce fichier.');
  await dialog.locator('.dialog-close').click();

  name = 'Support_PLA_0.2_41m58s.gcode';
  parameters = {fill_density:0, perimeters:0, temperature:215};
  await page.reload();
  await openSection(page, 'overview');
  await page.locator('#task-details-open').click();
  await expect(value('past-task-data', 'Temps estimé')).toHaveText('Temps estimé41 min 58 sd’après le nom du fichier');
  await expect(value('past-task-parameters', 'Hauteur de couche')).toHaveText('Hauteur de couche0,2 mmd’après le nom du fichier');
  await expect(value('past-task-parameters', 'Remplissage').locator('dd')).toHaveText('0 %');
  await expect(value('past-task-parameters', 'Parois').locator('dd')).toHaveText('Non fourni');
  await expect(value('past-task-parameters', 'Buse').locator('dd')).toHaveText('215 °C');
});

for (const name of ['Boite_3h8m1s.gcode', 'Boite_0s.gcode']) {
  test(`le détail de l’impression en cours ignore la durée dans « ${name} »`, async ({page}) => {
    await printerState(page, {
      job_name:name, job_state:'printing', job_in_progress:true,
      task_details:{estimated_time:null, parameters:{}},
    });
    await login(page);
    await page.locator('#task-details-open').click();
    const dialog = page.locator('#past-task-dialog');
    await expect(dialog).toContainText(name);
    const estimate = dialog.locator('#past-task-data .task-detail-metric')
      .filter({has:page.getByText('Temps estimé', {exact:true})});
    await expect(estimate).toHaveText('Temps estiméNon fourni');
  });
}

test('la bobine affiche le nom de sa fiche, RFID, manuelle et second ACE', async ({page}) => {
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), json = await response.json();
    const first = json.printer.boxes[0];
    Object.assign(first.spools[0], {material_type:'PLA', rfid:false, spool_loaded:true});
    Object.assign(first.spools[1], {material_type:'PLA', rfid:true, spool_loaded:true, filament_profile:'PLA Basic'});
    json.printer.boxes = [first, {...first, box_id:1, index:1, model:'ACE Pro',
      spools:first.spools.map(spool => ({...spool, material_type:'PLA', rfid:true, filament_profile:'PLA+'}))}];
    await route.fulfill({response, json});
  });
  const commands = [];
  page.on('request', request => { if (request.url().endsWith('/imprimante-api/command')) commands.push(request); });
  await login(page, 'ace');
  const rows = page.locator('#spools .ace-profile-open');
  await expect(rows.nth(0)).toHaveAccessibleName('Emplacement 1 · PLA');
  await expect(rows.nth(1)).toHaveAccessibleName('Emplacement 2 · PLA Basic');
  await rows.nth(0).click();
  const create = page.getByRole('dialog', {name:'Créer sa fiche filament'});
  await expect(create).toBeVisible();
  await create.getByLabel('Importer une fiche JSON').setInputFiles({name:'pla.json', mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({name:'Mon PLA fictif', url:'https://example.com/pla'}))});
  await expect(page.getByRole('dialog', {name:'Fiche filament', exact:true})).toBeVisible();
  await page.reload();
  await openSection(page, 'ace');
  await expect(rows.nth(0)).toHaveAccessibleName('Emplacement 1 · Mon PLA fictif');
  await page.locator('#ace-selector [data-box="1"]').click();
  await expect(rows.nth(0)).toHaveAccessibleName('Emplacement 1 · PLA+');
  expect(commands).toHaveLength(0);
});
