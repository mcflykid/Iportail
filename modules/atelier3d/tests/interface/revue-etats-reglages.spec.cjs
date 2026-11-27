const {test,expect}=require('./fixtures.cjs');
const {login,openSection}=require('./helpers.cjs');

/** Rend vrai si le mot d’état est lisible à l’écran, pas seulement par un lecteur d’écran. */
const shown=locator=>locator.evaluate(el=>{const box=el.getBoundingClientRect();return box.width>2&&box.height>2&&getComputedStyle(el).clipPath==='none';});

test('chaque point d’état des réglages porte son mot visible',async({page})=>{
  await login(page,'settings');
  const words=[
    page.locator('#firmware-printer-status .firmware-status-label'),
    page.locator('#settings-totp-state > span'),
    ...await page.locator('.settings-discord .settings-status-dot > span').all(),
  ];
  expect(words.length).toBe(4);
  await expect(words[0]).toHaveText('À jour');
  await expect(words[1]).toHaveText('Désactivée');
  for(const word of words)expect(await shown(word)).toBe(true);
});

for (const theme of ['light', 'dark']) {
  test(`les états des mises à jour ont le même repère dans les deux cartes (${theme})`, async ({page}) => {
    let available = false;
    let updating = false;
    await page.route('**/imprimante-api/status', async route => {
      const response = await route.fetch();
      const json = await response.json();
      Object.assign(json.printer, {
        firmware_update_available: available,
        firmware_available: '2.8.0',
        firmware_updating: updating,
        ace_updates: [{current: '1.1.36', target: '1.1.37', available, updating}],
      });
      await route.fulfill({response, json});
    });
    await login(page, 'settings');
    await page.locator('#interface-theme').selectOption(theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    for (const [state, label, token] of [
      ['normal', 'À jour', '--atelier-normal'],
      ['available', 'Mise à jour disponible', '--atelier-warning'],
      ['running', 'Mise à jour en cours', '--atelier-accent'],
      ['unknown', 'À vérifier', '--atelier-muted'],
    ]) {
      available = state === 'unknown' ? null : state !== 'normal';
      updating = state === 'running';
      await openSection(page, 'settings');
      const printer = page.locator('#firmware-printer-status');
      const ace = page.locator('#firmware-ace-status');
      const overview = page.locator('#printer-firmware-state');
      for (const status of [printer, ace, overview]) {
        if (status === overview) await openSection(page, 'overview');
        await expect(status).toHaveAttribute('data-state', state);
        await expect(status).toHaveText(label);
        await expect(status).toBeVisible();
        const word = status === overview ? status : status.locator('.firmware-status-label');
        expect(await shown(word)).toBe(true);
        const color = await status.evaluate((el, variable) => {
          const probe = document.createElement('span');
          probe.style.color = `var(${variable})`;
          el.append(probe);
          const color = getComputedStyle(probe).color;
          probe.remove();
          return color;
        }, token);
        if (state === 'unknown') {
          await expect(status).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)', {pseudo: 'before'});
          await expect(status).toHaveCSS('border-top-color', color, {pseudo: 'before'});
        } else {
          await expect(status).toHaveCSS('background-color', color, {pseudo: 'before'});
        }
      }
      if (state === 'unknown') {
        await expect(page.locator('[data-command="firmware"]')).toHaveAttribute('title', 'À vérifier');
        await expect(page.locator('[data-command="ace-firmware"]')).toHaveAttribute('title', 'À vérifier');
      }
    }
  });
}

test('les versions de l’imprimante et de l’ACE retrouvent leur état après une nouvelle lecture Cloud', async ({page}) => {
  const now = new Date('2026-11-20T11:38:00Z');
  await page.clock.setFixedTime(now);
  let cloud = {ok: true, updated_at: '2026-11-20T11:37:00Z'};
  let updateAvailable = false;
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch();
    const json = await response.json();
    Object.assign(json, cloud, {demo: false, mqtt_connected: true, mqtt_updated_at: now.toISOString()});
    Object.assign(json.printer, {
      firmware_update_available: updateAvailable,
      firmware_available: '2.8.0',
      ace_updates: [{current: '1.1.36', target: '1.1.37', available: updateAvailable}],
    });
    await route.fulfill({response, json});
  });
  await login(page, 'settings');
  const card = page.getByRole('region', {name: 'Mises à jour', exact: true});
  const printer = page.locator('#firmware-printer-status');
  const ace = page.locator('#firmware-ace-status');
  await expect(printer).toHaveText('À jour');
  await expect(ace).toHaveText('À jour');

  cloud = {ok: true, updated_at: '2026-11-20T11:36:29Z'};
  const stale = 'Information non actualisée depuis 12:36';
  const notice = card.getByText(stale, {exact: true});
  await expect(notice).toBeVisible();
  await expect(notice).toHaveAttribute('data-state', 'warning');
  await expect(printer).toHaveText('À vérifier');
  await expect(ace).toHaveText('À vérifier');
  const buttons = card.getByRole('button', {name: /^Mettre à jour/});
  await expect(buttons).toHaveCount(2);
  for (const button of await buttons.all()) {
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute('title', stale);
  }
  await openSection(page, 'overview');
  const overviewNotice = page.locator('#printer-firmware-state');
  await expect(overviewNotice).toHaveText(stale);
  await expect(overviewNotice).toHaveAttribute('data-state', 'warning');
  await openSection(page, 'settings');

  // Un échec explicite doit aussi être visible pendant la marge du cycle.
  cloud = {ok: false, updated_at: '2026-11-20T11:37:00Z'};
  const failed = card.getByText('Information non actualisée depuis 12:37', {exact: true});
  await expect(failed).toBeVisible();
  await expect(printer).toHaveText('À vérifier');
  await expect(ace).toHaveText('À vérifier');

  updateAvailable = true;
  cloud = {ok: true, updated_at: now.toISOString()};
  await expect(printer).toHaveText('Mise à jour disponible');
  await expect(ace).toHaveText('Mise à jour disponible');
  await expect(failed).toBeHidden();
  await expect(page.locator('#firmware-printer-version-target')).toHaveText('→ 2.8.0');
  await expect(page.locator('#firmware-ace-version-target')).toHaveText('→ 1.1.37');
});

test('les boutons de mise à jour attendent une nouvelle lecture si des versions étaient proposées', async ({page}) => {
  const now = new Date('2026-11-20T11:38:00Z');
  await page.clock.setFixedTime(now);
  let cloud = {ok: true, updated_at: '2026-11-20T11:37:00Z'};
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch();
    const json = await response.json();
    Object.assign(json.printer, {
      printer_online: true, is_available: true, job_in_progress: false, firmware_updating: false,
      firmware_update_available: true, firmware_available: '2.8.0',
      ace_updates: [{current: '1.1.36', target: '1.1.37', available: true, updating: false}],
    });
    Object.assign(json, cloud, {demo: false});
    await route.fulfill({response, json});
  });
  await login(page, 'settings');
  const printerButton = page.getByRole('button', {name: 'Mettre à jour l’imprimante', exact: true});
  const aceButton = page.getByRole('button', {name: 'Mettre à jour le module ACE', exact: true});
  await expect(printerButton).toBeEnabled();
  await expect(aceButton).toBeEnabled();

  cloud = {ok: false, updated_at: '2026-11-20T11:37:00Z'};
  for (const button of [printerButton, aceButton]) {
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute('title', 'Information non actualisée depuis 12:37');
  }

  cloud = {ok: true, updated_at: now.toISOString()};
  await expect(printerButton).toBeEnabled();
  await expect(aceButton).toBeEnabled();
  await expect(printerButton).toHaveAttribute('title', 'Installer la version 2.8.0');
  await expect(aceButton).toHaveAttribute('title', 'Installer la version 1.1.37 sur le module ACE.');

  cloud = {ok: false, updated_at: null, printer: null};
  for (const button of [printerButton, aceButton]) {
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute('title', 'Information non actualisée');
  }
});

test('les mises à jour restent non vérifiées sans heure de lecture Cloud connue', async ({page}) => {
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch();
    const json = await response.json();
    Object.assign(json, {ok: false, updated_at: null, printer: null});
    await route.fulfill({response, json});
  });
  await login(page, 'settings');
  const card = page.getByRole('region', {name: 'Mises à jour', exact: true});
  await expect(card.getByText('Information non actualisée', {exact: true})).toBeVisible();
  for (const device of ['printer', 'ace']) {
    await expect(page.locator(`#firmware-${device}-status`)).toHaveText('À vérifier');
  }
});

test('la carte expire sans nouvelle réponse puis affiche les versions du prochain relevé valide', async ({page}) => {
  await page.clock.install({time: new Date('2026-11-20T11:38:00Z')});
  let responding = true;
  let updateAvailable = false;
  let updatedAt = '2026-11-20T11:37:00Z';
  await page.route('**/imprimante-api/status', async route => {
    if (!responding) return route.abort();
    const response = await route.fetch();
    const json = await response.json();
    Object.assign(json, {ok: true, demo: false, updated_at: updatedAt});
    Object.assign(json.printer, {
      firmware_update_available: updateAvailable,
      firmware_available: '2.8.0',
      ace_updates: [{current: '1.1.36', target: '1.1.37', available: updateAvailable}],
    });
    await route.fulfill({response, json});
  });
  await login(page, 'settings');
  const card = page.getByRole('region', {name: 'Mises à jour', exact: true});
  const printer = page.locator('#firmware-printer-status');
  const ace = page.locator('#firmware-ace-status');
  await expect(printer).toHaveText('À jour');
  await expect(ace).toHaveText('À jour');

  responding = false;
  await expect(page.locator('#connection')).toHaveText('Connexion indisponible');
  await expect(printer).toHaveText('À jour');
  await page.clock.fastForward(31_000);
  const warning = card.getByText('Information non actualisée depuis 12:37', {exact: true});
  await expect(warning).toBeVisible();
  await expect(warning).toHaveAttribute('data-state', 'warning');
  await expect(printer).toHaveText('À vérifier');
  await expect(ace).toHaveText('À vérifier');

  updatedAt = await page.evaluate(() => new Date().toISOString());
  updateAvailable = true;
  responding = true;
  await expect(warning).toBeHidden();
  await expect(printer).toHaveText('Mise à jour disponible');
  await expect(ace).toHaveText('Mise à jour disponible');
  await expect(page.locator('#firmware-printer-version-target')).toHaveText('→ 2.8.0');
  await expect(page.locator('#firmware-ace-version-target')).toHaveText('→ 1.1.37');
});

/** Prépare deux versions fictives et relève toute demande d’installation. */
async function firmwareConfirmationFixture(page) {
  const now = new Date('2026-11-20T11:38:00Z');
  await page.clock.setFixedTime(now);
  const cloud = {ok: true, updated_at: '2026-11-20T11:37:00Z'};
  const requests = [];
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch();
    const json = await response.json();
    Object.assign(json.printer, {
      printer_online: true, is_available: true, job_in_progress: false, firmware_updating: false,
      firmware_update_available: true, firmware_available: '2.8.0',
      ace_updates: [{current: '1.1.36', target: '1.1.37', available: true, updating: false}],
    });
    Object.assign(json, cloud, {demo: false});
    await route.fulfill({response, json});
  });
  await page.route('**/imprimante-api/command', route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({json: {ok: true, message: 'Commande fictive'}});
  });
  await login(page, 'settings');
  return {now, cloud, requests, dialog: page.locator('#reauth-dialog')};
}

for (const [action, device] of [['firmware', 'l’imprimante'], ['ace-firmware', 'l’ACE']]) {
  test(`la perte Cloud annule la confirmation de mise à jour de ${device}`, async ({page}) => {
    const {now, cloud, requests, dialog} = await firmwareConfirmationFixture(page);
    const update = page.locator(`[data-command="${action}"]`);
    await update.click();
    await expect(dialog).toBeVisible();
    cloud.ok = false;
    await expect(update).toBeDisabled();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#message-text')).toContainText('Information non actualisée depuis 12:37');
    expect(requests).toHaveLength(0);

    Object.assign(cloud, {ok: true, updated_at: now.toISOString()});
    await update.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('input[name=password]')).toBeEmpty();
    expect(requests).toHaveLength(0);
  });
}

test('la confirmation de mise à jour expire même sans nouvelle réponse du serveur', async ({page}) => {
  const {requests, dialog} = await firmwareConfirmationFixture(page);
  await page.locator('[data-command="firmware"]').click();
  await expect(dialog).toBeVisible();
  await page.route('**/imprimante-api/status', route => route.abort());
  await page.clock.setFixedTime(new Date('2026-11-20T11:38:31Z'));
  await expect(dialog).toBeHidden();
  expect(requests).toHaveLength(0);
});

test('la mise à jour est encore bloquée si le relevé expire entre la confirmation et l’envoi', async ({page}) => {
  const {requests, dialog} = await firmwareConfirmationFixture(page);
  // Le temps franchit le seuil au moment où le dialogue rend la main à la commande.
  await dialog.evaluate(el => el.addEventListener('close', () => {
    Date.now = () => Date.parse('2026-11-20T11:38:31Z');
  }, {once: true}));
  await page.locator('[data-command="ace-firmware"]').click();
  await dialog.getByLabel('Mot de passe web', {exact: true}).fill('ui-fixture-password');
  await dialog.getByRole('button', {name: 'Mettre à jour', exact: true}).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#message-text')).toContainText('Information non actualisée depuis 12:37');
  expect(requests).toHaveLength(0);
});

test('sur téléphone, les deux canaux Discord ne se chevauchent pas',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await login(page,'settings');
  const [alerts,reports]=await page.locator('.settings-discord .settings-channel-controls').all();
  for(const control of [alerts,reports])
    expect(await control.evaluate(el=>[...el.children].every(child=>child.getBoundingClientRect().right<=el.getBoundingClientRect().right+1))).toBe(true);
  const [upper,lower]=await Promise.all([alerts.boundingBox(),reports.boundingBox()]);
  expect(upper.y+upper.height).toBeLessThanOrEqual(lower.y+1);
});
