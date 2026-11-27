const {test, expect} = require('./fixtures.cjs');
const {login} = require('./helpers.cjs');

/** Remplace l’état de l’imprimante de la démo par l’état voulu, sans autre requête vers le cloud. */
async function withPrinter(page, patch, top = {}) {
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), data = await response.json();
    Object.assign(data.printer, typeof patch === 'function' ? patch() : patch);
    Object.assign(data, typeof top === 'function' ? top() : top);
    await route.fulfill({json: data});
  });
}

const running = {
  printer_online: true, job_in_progress: true, is_busy: true, job_is_paused: false,
  job_state: 'printing', job_name: 'Support de casque', command_project: 'projet-demo',
  job_progress: 47, job_current_layer: 84, job_total_layers: 180, job_time_remaining: 72,
};
const bar = page => page.locator('#taskbar');
const visibleButtons = page => bar(page).locator('.taskbar-actions button:visible');

test('la barre et la colonne restent présentes sur chaque section (#544)', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 900});
  await withPrinter(page, running);
  await login(page, 'summary');
  const sections = ['summary', 'overview', 'ace', 'files', 'upload', 'camera', 'history', 'fleet', 'statistics', 'settings'];
  for (const section of sections) {
    await page.locator(`#atelier-tabs [data-tab="${section}"]`).click();
    await expect(bar(page)).toBeVisible();
    await expect(page.locator('.atelier-rail #atelier-tabs')).toBeVisible();
    const [rail, content] = await Promise.all([
      page.locator('.atelier-rail').boundingBox(), page.locator('#atelier').boundingBox(),
    ]);
    expect(rail.x + rail.width, section).toBeLessThanOrEqual(content.x);
  }
  await page.locator('#atelier-tabs [data-tab="history"]').click();
  await page.mouse.wheel(0, 2000);
  await expect.poll(async () => (await bar(page).boundingBox()).y).toBe(0);
});

test('pendant l’impression : Détails, Pause et Arrêter, avec la même confirmation', async ({page}) => {
  await withPrinter(page, running);
  let sent;
  await page.route('**/imprimante-api/command', async route => {
    sent = route.request().postDataJSON();
    await route.fulfill({json: {ok: true, message: 'Commande acceptée par Anycubic ; confirmation machine en attente'}});
  });
  await login(page, 'files');
  await expect(bar(page).locator('#taskbar-name')).toHaveText('Support de casque');
  await expect(bar(page).locator('#taskbar-percent')).toHaveText('47 %');
  await expect(visibleButtons(page)).toHaveText(['Détails', 'Pause', 'Arrêter']);
  await expect(bar(page).getByRole('button', {name: 'Mettre l’impression en pause'})).toBeEnabled();
  await bar(page).getByRole('button', {name: 'Mettre l’impression en pause'}).click();
  // La fenêtre de confirmation est celle de la carte Imprimante : rien ne part sans « Confirmer ».
  await expect(page.locator('#confirm-yes')).toBeVisible();
  expect(sent).toBeUndefined();
  await page.locator('#confirm-yes').click();
  await expect.poll(() => sent).toMatchObject({action: 'pause', project_key: 'projet-demo'});
});

test('en pause : Reprendre remplace Pause ; terminée : Détails seul', async ({page}) => {
  let state = {...running, job_is_paused: true, job_state: 'paused'};
  await withPrinter(page, () => state);
  await login(page, 'summary');
  await expect(bar(page)).toHaveAttribute('data-state', 'paused');
  await expect(visibleButtons(page)).toHaveText(['Détails', 'Reprendre', 'Arrêter']);
  state = {...running, job_in_progress: false, is_busy: false, job_state: 'finished', job_progress: 100};
  await page.evaluate(async () => (await import(document.querySelector('#workshop-script').src)).refresh());
  await expect(bar(page)).toHaveAttribute('data-state', 'finished');
  await expect(visibleButtons(page)).toHaveText(['Détails']);
  await expect(bar(page).locator('#taskbar-state')).toHaveText('Impression terminée');
});

test('sans impression : « Envoyer un fichier » ouvre la section ; hors ligne : aucun bouton', async ({page}) => {
  let state = {printer_online: true, job_in_progress: false, is_busy: false, job_is_paused: false, job_name: '', job_state: 'free'};
  await withPrinter(page, () => state);
  await login(page, 'summary');
  await expect(bar(page)).toHaveAttribute('data-state', 'idle');
  await expect(bar(page).locator('#taskbar-name')).toHaveText('Aucune impression en cours');
  await expect(visibleButtons(page)).toHaveText(['Envoyer un fichier']);
  await bar(page).getByRole('button', {name: 'Envoyer un fichier'}).click();
  await expect(page.locator('#tab-upload')).toBeVisible();
  state = {...state, printer_online: false};
  await page.evaluate(async () => (await import(document.querySelector('#workshop-script').src)).refresh());
  await expect(bar(page)).toHaveAttribute('data-state', 'offline');
  await expect(visibleButtons(page)).toHaveCount(0);
  await expect(bar(page).locator('.taskbar-measures dd')).toHaveText(['—', '—']);
});

const refresh = page => page.evaluate(async () => (await import(document.querySelector('#workshop-script').src)).refresh());
const terms = page => bar(page).locator('.taskbar-measures dt');
const values = page => bar(page).locator('.taskbar-measures dd');
const seconds = () => Math.floor(Date.now() / 1000);

test('en pause : « En pause depuis » vient de la chronologie, sinon le temps restant reste (#572)', async ({page}) => {
  const pausedAt = seconds() - 300;
  let state = {...running, job_is_paused: true, job_state: 'paused', print_timeline: [
    {kind: 'printing', time: pausedAt - 3600}, {kind: 'paused', time: pausedAt},
  ]};
  await withPrinter(page, () => state);
  await login(page, 'summary');
  await expect(bar(page)).toHaveAttribute('data-state', 'paused');
  await expect(terms(page)).toHaveText(['En pause depuis', 'Buse', 'Plateau']);
  const expected = await page.evaluate(async stamp => {
    const ui = await import(new URL('workshop-ui.mjs', document.querySelector('#workshop-script').src));
    return ui.dayClock(stamp, Date.now());
  }, pausedAt * 1000);
  await expect(values(page).first()).toHaveText(expected);
  // Sans pause vue par l’atelier (chronologie vide ou reprise), aucune heure n’est inventée.
  state = {...state, print_timeline: []};
  await refresh(page);
  await expect(terms(page).first()).toHaveText(/Temps restant|Restant \/ total/);
});

test('terminée : « Terminée à » et « Durée » ; arrêtée : « Arrêtée à » (#572)', async ({page}) => {
  const endedAt = seconds() - 600;
  const finished = {...running, job_in_progress: false, is_busy: false, job_state: 'finished', job_progress: 100,
    job_time_elapsed: 157, job_finished_at: null,
    print_timeline: [{kind: 'printing', time: endedAt - 9420}, {kind: 'finished', time: endedAt}]};
  let state = finished;
  await withPrinter(page, () => state);
  await login(page, 'summary');
  await expect(bar(page)).toHaveAttribute('data-state', 'finished');
  await expect(terms(page)).toHaveText(['Terminée à', 'Durée', 'Buse', 'Plateau']);
  await expect(values(page).nth(1)).toHaveText('2 h 37 min');
  state = {...finished, job_state: 'failed',
    print_timeline: [{kind: 'printing', time: endedAt - 600}, {kind: 'failed', time: endedAt}]};
  await refresh(page);
  await expect(terms(page)).toHaveText(['Arrêtée à', 'Durée', 'Buse', 'Plateau']);
  // Sans chronologie, l’heure du Cloud sert ; une heure encore à venir est une estimation, pas une fin.
  state = {...finished, print_timeline: [], job_finished_at: endedAt, job_time_elapsed: -1};
  await refresh(page);
  await expect(terms(page)).toHaveText(['Terminée à', 'Buse', 'Plateau']);
  state = {...finished, print_timeline: [], job_finished_at: seconds() + 3600, job_time_elapsed: 0};
  await refresh(page);
  await expect(terms(page)).toHaveText(['Buse', 'Plateau']);
});

test('hors ligne : âge de la dernière donnée reçue de l’imprimante, rien sans elle (#572)', async ({page}) => {
  let top = {mqtt_updated_at: new Date(Date.now() - 3 * 60_000 - 5_000).toISOString()};
  await withPrinter(page, {printer_online: false, job_in_progress: false, job_name: ''}, () => top);
  await login(page, 'summary');
  await expect(bar(page)).toHaveAttribute('data-state', 'offline');
  await expect(bar(page).locator('#taskbar-detail')).toHaveText(' · dernière donnée il y a 3 min');
  await expect(values(page)).toHaveText(['—', '—']);
  top = {mqtt_updated_at: null};
  await refresh(page);
  await expect(bar(page).locator('#taskbar-detail')).toHaveText('');
});

for (const [width, height] of [[1366, 768], [1920, 1080]]) {
  test(`la colonne tient sans défilement en ${width} × ${height}`, async ({page}) => {
    await page.setViewportSize({width, height});
    await withPrinter(page, running);
    await login(page, 'overview');
    const rail = await page.locator('.atelier-rail').evaluate(element => ({
      overflow: element.scrollHeight - element.clientHeight,
      bottom: element.querySelector('#interface-language').getBoundingClientRect().bottom,
    }));
    expect(rail.overflow).toBeLessThanOrEqual(0);
    expect(rail.bottom).toBeLessThanOrEqual(height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({path: `test-results/barre-impression-${width}.png`});
  });
}

test('sous 1100 px, la colonne se replie dans le menu Sections et la barre reste', async ({page}) => {
  await page.setViewportSize({width: 1024, height: 768});
  await withPrinter(page, running);
  await login(page, 'summary');
  await expect(page.locator('#section-menu-toggle')).toBeVisible();
  await expect(page.locator('#atelier-tabs')).toBeHidden();
  await expect(visibleButtons(page)).toHaveText(['Détails', 'Pause', 'Arrêter']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1024);
});
