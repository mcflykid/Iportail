const {test,expect}=require('./fixtures.cjs');
const {login,openSection}=require('./helpers.cjs');

test('la frise de la carte Impression suit le travail ; il n’y a plus de carte Chronologie', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:1440,height:900});
  const start = Date.parse('2026-11-14T13:42:00Z') / 1000;
  const events = ['leveling', 'printing', 'spool', 'paused', 'resumed', 'filament_low'].map((kind, i) => ({
    kind, time:start + [0, 7, 23, 33, 39, 46][i] * 60, slots:[[0, 4]], shortages:[4],
  }));
  let active = false;
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), json = await response.json();
    json.updated_at = json.mqtt_updated_at = '2026-11-14T14:42:00Z';
    Object.assign(json.printer, {
      job_name:active ? 'Boîte de rangement · PLA' : '',
      job_state:active ? 'printing' : 'idle', job_in_progress:active, is_busy:active,
      job_current_layer:active ? 112 : null, job_total_layers:active ? 176 : null,
      job_progress:active ? 64 : null, job_time_remaining:active ? 84 : null,
      job_time_elapsed:active ? 60 : null, print_timeline:active ? events : [],
      curr_nozzle_temp:active ? 219 : 28, target_nozzle_temp:active ? 220 : 0,
      curr_hotbed_temp:active ? 60 : 26, target_hotbed_temp:active ? 60 : 0,
      fan_speed_pct:active ? 100 : 0, aux_fan_speed_pct:active ? 25 : 0,
      command_project:active ? 'demo-current-print' : null,
    });
    await route.fulfill({response, json});
  });
  await login(page);
  await expect(page.locator('#job-name')).toHaveText('Prête pour la prochaine création.');
  await expect(page.locator('.printer-chronology, #printer-chronology-events')).toHaveCount(0);
  // Page Imprimante : la carte Matériel et micrologiciel prend la place de l’ancienne Chronologie, à droite de l’impression.
  const [job, hardware] = await Promise.all([page.locator('.printer-job').boundingBox(), page.locator('.printer-hardware').boundingBox()]);
  expect(hardware.y).toBeCloseTo(job.y);
  expect(hardware.width).toBeCloseTo(job.width);
  expect(job.x + job.width).toBeLessThan(hardware.x);
  active = true;
  await page.reload();
  await openSection(page, 'overview');
  await expect(page.locator('#printer-finish')).toHaveText('Fin prévue 17:06');
  const measurements = page.locator('#temperatures');
  await expect(measurements.getByRole('columnheader')).toHaveText(['Mesure', 'Cible', 'Actuelle', 'Nouvelle consigne']);
  const rows = measurements.locator('tbody tr');
  await expect(rows.getByRole('rowheader')).toHaveText([/^Buse/, /^Plateau/, /^Pièce/, /^Auxiliaire/, /^Circulation/, 'Éclairage']);
  const values = row => rows.nth(row).getByRole('cell').evaluateAll(cells => cells.slice(0, 2).map(cell => cell.textContent));
  await expect.poll(() => values(0)).toEqual(['220 °C', '219 °C']);
  await expect.poll(() => values(2)).toEqual(['', '100 %']);
  await expect.poll(() => values(3)).toEqual(['', '25 %']);
  await expect.poll(() => values(4)).toEqual(['', '0 %']);
  const markers = page.locator('#printer-task-markers button');
  await expect(markers).toHaveCount(events.length);
  await markers.nth(2).focus();
  await page.keyboard.press('ArrowRight');
  await expect(markers.nth(3)).toBeFocused();
  // Chaque repère se lit dans son infobulle : l’heure, l’étape et son détail.
  await expect(markers.nth(3)).toHaveAttribute('aria-label', /En pause/);
  const band = page.locator('#printer-task-timeline');
  await expect(band.locator('.timeline-axis time')).toHaveCount(5);
  await expect(band.locator('.timeline-legend')).toHaveText('Mise à niveau du plateauImpressionPause');
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('les étapes à quelques secondes d’écart gardent chacune un repère visible (#503)', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:1440,height:900});
  // Relevé du 15 novembre : 5 étapes côté serveur, 5 phases (le nivellement a la sienne, #466), 13:22 → 17:07.
  const time = clock => Date.parse(`2026-11-15T${clock}+01:00`) / 1000;
  const events = [['downloading', '13:22:17'], ['preheating', '13:22:26'], ['leveling', '13:23:24'],
    ['preheating', '13:29:13'], ['printing', '13:31:55']].map(([kind, clock]) => ({kind, time:time(clock)}));
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), json = await response.json();
    json.updated_at = json.mqtt_updated_at = '2026-11-15T16:07:00Z';
    Object.assign(json.printer, {
      job_name:'Boîte de rangement · PLA', job_state:'printing', job_in_progress:true, is_busy:true,
      job_current_layer:300, job_total_layers:400, job_progress:75, job_time_remaining:60,
      job_time_elapsed:215, print_timeline:events, command_project:'demo-current-print',
    });
    await route.fulfill({response, json});
  });
  await login(page);
  const band = page.locator('#printer-task-timeline');
  const markers = band.locator('#printer-task-markers button');
  await expect(markers).toHaveCount(5);
  await expect(band.locator('.timeline-legend')).toHaveText('PréparationPréchauffageMise à niveau du plateauImpression');
  // Le recalcul suit la mise en page : on laisse au navigateur le temps de mesurer.
  const expectApart = () => expect(async () => {
    const [track, ...boxes] = await Promise.all([band.locator('#printer-task-markers').boundingBox(),
      ...[0, 1, 2, 3, 4].map(index => markers.nth(index).boundingBox())]);
    boxes.forEach((box, index) => {
      expect(box.x).toBeGreaterThanOrEqual(track.x - 0.5);
      expect(box.x + box.width).toBeLessThanOrEqual(track.x + track.width + 0.5);
      if (index) expect(box.x).toBeGreaterThanOrEqual(boxes[index - 1].x + boxes[index - 1].width);
    });
  }).toPass({timeout:5000});
  await expectApart();
  await expect(markers.nth(0)).toHaveAttribute('title', /13:22 · Téléchargement en cours/);
  await expect(markers.nth(2)).toHaveAttribute('title', /13:23 · Mise à niveau du plateau/);
  await page.setViewportSize({width:390,height:844});
  await expect(markers.first()).toBeVisible();
  await expectApart();
});
