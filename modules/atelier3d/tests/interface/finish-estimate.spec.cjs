const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

const REPORTED_AT = '2026-11-14T03:06:00Z';
const PRINTING = {
  printer_online: true, job_in_progress: true, job_is_paused: false, is_busy: true,
  job_state: 'printing', job_time_elapsed: 20, job_time_remaining: 37,
};

/** Remplace le relevé de la démonstration ; `printer` peut changer entre deux rafraîchissements. */
async function serveStatus(page, state) {
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch();
    const json = await response.json();
    json.updated_at = state.reportedAt ?? REPORTED_AT;
    json.mqtt_updated_at = json.updated_at;
    Object.assign(json.printer, state.printer);
    await route.fulfill({response, json});
  });
}

/** Lit les durées affichées sous forme « libellé → valeur ». */
async function measures(page, selector) {
  return page.locator(`${selector} > div`).evaluateAll(rows => Object.fromEntries(rows.map(row => [
    row.querySelector('dt').textContent, row.querySelector('dd').textContent,
  ])));
}

/**
 * Les trois vues partagent les mêmes durées : barre de l’impression, Imprimante, détail de tâche.
 * Une impression terminée n’affiche plus de « restant » : la barre garde alors sa propre durée (`bar: false`).
 * Le détail nomme une durée absente « Non fourni », comme ses autres absences (#466).
 */
async function expectEverywhere(page, {time, finish, detail = time[1], bar = true}) {
  const [label, value] = time;
  if (bar) await expect.poll(() => measures(page, '#taskbar-measures')).toMatchObject({[label]: value});
  if (finish) await expect(page.locator('#taskbar-finish')).toHaveText(`Fin prévue ${finish}`);
  else await expect(page.locator('#taskbar-finish')).toBeHidden();
  await openSection(page, 'overview');
  await expect.poll(() => measures(page, '#job-stats')).toMatchObject({[label]: value});
  if (finish) await expect(page.locator('#printer-finish')).toHaveText(`Fin prévue ${finish}`);
  else await expect(page.locator('#printer-finish')).toBeHidden();
  await page.locator('#task-details-open').click();
  const progress = page.locator('#task-detail-progress');
  await expect(progress).toContainText(label);
  await expect(progress).toContainText(detail);
  if (finish) await expect(progress.locator('.task-detail-source')).toHaveText(`Fin prévue ${finish}`);
  else await expect(progress).not.toContainText('Fin prévue');
}

test('la fin annoncée se fonde sur le relevé de temps restant', async ({page}) => {
  await serveStatus(page, {printer: {job_state: 'printing', job_in_progress: true, job_time_remaining: 37}});
  await login(page, 'summary');
  await expect(page.locator('#taskbar-finish')).toHaveText('Fin prévue 04:43');
  await openSection(page, 'overview');
  await expect(page.locator('#printer-finish')).toHaveText('Fin prévue 04:43');
});

test('pendant l’impression, restant / total courant et fin prévue figurent partout', async ({page}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await serveStatus(page, {printer: PRINTING});
  await login(page, 'summary');
  // Total courant = écoulé + restant, comme Slicer Next ; l’estimation du fichier reste dans ses informations.
  await expectEverywhere(page, {time: ['Restant / total', '37 min / 57 min'], finish: '04:43'});
  await expect(page.locator('#past-task-data')).toContainText('Temps estimé');
  expect(errors).toEqual([]);
});

test('un rafraîchissement sans nouveau compteur ne décale pas la fin', async ({page}) => {
  await page.clock.install({time: new Date(REPORTED_AT)});
  await serveStatus(page, {printer: PRINTING});
  await login(page, 'summary');
  await expect(page.locator('#taskbar-finish')).toHaveText('Fin prévue 04:43');
  await page.clock.fastForward('10:00');
  await page.reload({waitUntil: 'domcontentloaded'});
  await expect(page.locator('#taskbar-finish')).toHaveText('Fin prévue 04:43');
});

test('en pause, le restant reste affiché mais aucune fin n’est prédite', async ({page}) => {
  await serveStatus(page, {printer: {...PRINTING, job_is_paused: true, job_state: 'paused'}});
  await login(page, 'summary');
  await expectEverywhere(page, {time: ['Restant / total', '37 min / 57 min'], finish: null});
});

for (const [state, flags] of [
  ['terminée', {job_state: 'finished', job_in_progress: false, is_busy: false}],
  ['arrêtée', {job_state: 'failed', job_in_progress: false, is_busy: false}],
]) {
  test(`après une impression ${state}, l’ancien restant disparaît au profit de l’écoulé`, async ({page}) => {
    await serveStatus(page, {printer: {...PRINTING, ...flags, job_time_elapsed: 46, job_time_remaining: 12}});
    await login(page, 'summary');
    await expectEverywhere(page, {time: ['Temps écoulé', '46 min'], finish: null, bar: false});
    for (const selector of ['#taskbar-measures', '#job-stats'])
      expect(Object.keys(await measures(page, selector))).not.toContain('Temps restant');
  });
}

test('hors ligne, aucune nouvelle fin n’est prédite', async ({page}) => {
  await serveStatus(page, {printer: {...PRINTING, printer_online: false}});
  await login(page, 'summary');
  await expect(page.locator('#taskbar-state')).toHaveText('Hors ligne');
  await expect(page.locator('#taskbar-finish')).toBeHidden();
  await openSection(page, 'overview');
  await expect(page.locator('#printer-finish')).toBeHidden();
});

test('un restant nul est une valeur valide : la fin tombe à l’heure du relevé', async ({page}) => {
  await serveStatus(page, {printer: {...PRINTING, job_time_remaining: 0}});
  await login(page, 'summary');
  await expectEverywhere(page, {time: ['Restant / total', '0 min / 20 min'], finish: '04:06'});
});

test('sans compteur écoulé, le total reste inconnu plutôt que remplacé par l’estimation du fichier', async ({page}) => {
  await serveStatus(page, {printer: {...PRINTING, job_time_elapsed: null}});
  await login(page, 'summary');
  await expectEverywhere(page, {time: ['Temps restant', '37 min'], finish: '04:43'});
});

for (const [name, remaining] of [['négatif', -1], ['absent', null], ['aberrant', 1e300]]) {
  test(`un restant ${name} reste inconnu, sans fin ni erreur`, async ({page}) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await serveStatus(page, {printer: {...PRINTING, job_time_remaining: remaining}});
    await login(page, 'summary');
    await expectEverywhere(page, {time: ['Temps restant', '—'], finish: null, detail: 'Temps restantNon fourni'});
    expect(errors).toEqual([]);
  });
}

test('une fin le lendemain indique le jour', async ({page}) => {
  await serveStatus(page, {reportedAt: '2026-11-14T22:30:00Z', printer: {...PRINTING, job_time_remaining: 120}});
  await login(page, 'summary');
  // 22:30 UTC = 23:30 à Paris ; la fin tombe le dimanche 15 à 01:30.
  await expect(page.locator('#taskbar-finish')).toHaveText(/^Fin prévue dim\.? 01:30$/);
});

test('au-delà de six jours, la fin indique la date plutôt qu’un jour de la semaine ambigu', async ({page}) => {
  await serveStatus(page, {printer: {...PRINTING, job_time_remaining: 7 * 24 * 60 + 37}});
  await login(page, 'summary');
  // 04:06 à Paris le samedi 14 + 7 jours et 37 min : samedi 21 à 04:43, à ne pas confondre avec « sam. » du jour même.
  await expect(page.locator('#taskbar-finish')).toHaveText(/^Fin prévue 21 nov\.?\D*04:43$/);
});

test('la barre de l’impression en cours reprend restant / total et fin prévue (#463)', async ({page}) => {
  await serveStatus(page, {printer: PRINTING});
  await login(page, 'files');
  await expect.poll(() => measures(page, '#taskbar-measures')).toMatchObject({'Restant / total': '37 min / 57 min'});
  expect(Object.keys(await measures(page, '#taskbar-measures'))).not.toContain('Temps restant');
  await expect(page.locator('#taskbar-finish')).toHaveText('Fin prévue 04:43');
});

test('en pause, la barre garde restant / total sans prédire de fin', async ({page}) => {
  await serveStatus(page, {printer: {...PRINTING, job_is_paused: true, job_state: 'paused'}});
  await login(page, 'files');
  await expect(page.locator('#taskbar-state')).toHaveText('En pause');
  await expect.poll(() => measures(page, '#taskbar-measures')).toMatchObject({'Restant / total': '37 min / 57 min'});
  await expect(page.locator('#taskbar-finish')).toBeHidden();
});

test('en 1366 px, la durée et la fin laissent le nom du fichier lisible dans la barre', async ({page}) => {
  await page.setViewportSize({width: 1366, height: 768});
  await serveStatus(page, {printer: {...PRINTING, job_name: 'Support de casque'}});
  await login(page, 'files');
  await expect(page.locator('#taskbar-finish')).toBeVisible();
  // Les températures restent dans la carte Imprimante ; ici elles céderaient la place au nom.
  await expect(page.locator('#taskbar-measures > div:visible')).toHaveCount(1);
  const [title, name] = await Promise.all(['#taskbar .taskbar-title', '#taskbar-name'].map(s => page.locator(s).boundingBox()));
  expect(name.x + name.width).toBeLessThanOrEqual(title.x + title.width);
});

test.describe('suivi de l’impression sur téléphone', () => {
  test.use({hasTouch: true, reducedMotion: 'reduce'});

  for (const [width, height] of [[320, 568], [390, 844], [844, 390]]) {
    test(`le Résumé affiche la durée et la fin dès l’arrivée en ${width} × ${height}`, async ({page}) => {
      await page.setViewportSize({width, height});
      const filename = 'Version finale du support pour casque avec renfort et accessoires.gcode';
      await serveStatus(page, {printer: {...PRINTING, job_name: filename}});
      await login(page, 'summary');
      await expect(page.locator('#taskbar-name')).toHaveText(filename);
      const duration = page.locator('#taskbar-measures').getByText('37 min / 57 min', {exact: true});
      const finish = page.locator('#taskbar-finish');
      const details = page.locator('#taskbar-details');
      await expect(duration).toBeInViewport({ratio: 1});
      await expect(finish).toHaveText('Fin prévue 04:43');
      await expect(finish).toBeInViewport({ratio: 1});
      await expect(details).toBeInViewport({ratio: 1});
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await details.tap();
      await expect(page.locator('#past-task-dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(details).toBeFocused();
    });
  }

  for (const [state, flags] of [
    ['durée absente', {job_time_remaining: null}],
    ['imprimante hors ligne', {printer_online: false}],
  ]) {
    test(`le Résumé ne montre aucune fin prévue avec ${state}`, async ({page}) => {
      await page.setViewportSize({width: 320, height: 568});
      await page.clock.install({time: new Date(REPORTED_AT)});
      const state = {printer: {...PRINTING}};
      await serveStatus(page, state);
      await login(page, 'summary');
      const finish = page.locator('#taskbar-finish');
      await expect(finish).toBeVisible();
      Object.assign(state.printer, flags);
      await page.clock.fastForward('00:04');
      await expect(page.locator('#taskbar-state')).toHaveText(flags.printer_online === false ? 'Hors ligne' : 'Impression en cours');
      await expect(finish).toHaveAttribute('hidden', '');
      await expect(finish).toBeHidden();
    });
  }
});
