/** Accueil « poste de pilotage » (#545) : caméra et chronologie au centre, Mesures, ACE et « À surveiller » à droite. */
const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

/** Faux lecteur Agora : une image unie suffit pour vérifier l’affichage, la capture et le partage du lecteur. */
const FAKE_SDK = `window.AgoraRTC = { setLogLevel() {}, createClient() {
  const user = { hasVideo: true, videoTrack: {
    play(id) {
      const canvas = document.createElement('canvas');
      canvas.width = 320; canvas.height = 180;
      const context = canvas.getContext('2d');
      const paint = () => { context.fillStyle = 'teal'; context.fillRect(0, 0, 320, 180); };
      paint(); setInterval(paint, 100);
      const video = document.createElement('video');
      video.muted = true; video.style.cssText = 'width:100%;height:100%;object-fit:cover'; video.srcObject = canvas.captureStream(10);
      document.getElementById(id).append(video); video.play();
    },
    stop() {},
  } };
  return { on() {}, setEncryptionConfig() {}, async setClientRole() {}, async join() {}, remoteUsers: [user],
    async subscribe() {}, async leave() {}, async renewToken() {} };
} };`;

async function fakeCamera(page, closes) {
  await page.route('**/imprimante-api/ui/js/agora-rtc.js', route => route.fulfill({contentType: 'application/javascript', body: FAKE_SDK}));
  await page.route('**/imprimante-api/camera-session', route => route.fulfill({json: {
    appid: 'fixture-app', channel: 'fixture-channel', rtc_token: 'fixture-token', client_uid: 1,
    encryption_mode: 'aes_128_gcm2', encryption_key: 'fixture-key', encryption_kdf_salt: 'AAAA',
  }}));
  await page.route('**/imprimante-api/camera-presence', route => route.fulfill({json: {ok: true}}));
  await page.route('**/imprimante-api/camera-close', route => {
    closes.push(route.request().url());
    return route.fulfill({json: {ok: true}});
  });
}

test('la caméra de l’accueil ne s’ouvre que sur demande et partage le lecteur de l’onglet Caméra', async ({page}) => {
  const sessions = [], closes = [];
  page.on('request', request => {
    if (request.url().includes('/camera-session')) sessions.push(request.url());
  });
  await fakeCamera(page, closes);
  await page.setViewportSize({width: 1366, height: 768});
  await login(page, 'summary');
  await expect(page.locator('#summary-camera-off .summary-camera-placeholder')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(sessions).toEqual([]);
  await expect(page.locator('#summary-camera-off')).toBeVisible();
  await expect(page.locator('#summary-camera-off')).toContainText('Caméra non connectée');
  await expect(page.locator('#summary-camera-off')).toContainText('La caméra ne s’allume que sur votre demande.');
  // Caméra éteinte, la carte ne répète aucune donnée d’impression (déjà dans la barre du haut) : #623.
  for (const id of ['summary-job', 'summary-printer-status', 'summary-progress', 'summary-printer-values', 'summary-printer-image', 'summary-preview', 'summary-finish'])
    await expect(page.locator('#' + id)).toHaveCount(0);
  await expect(page.locator('#taskbar-name')).toBeVisible();
  await expect(page.locator('#summary-camera-slot')).toBeHidden();
  await expect(page.locator('#summary-camera-state')).toHaveText('Caméra éteinte');
  await expect(page.locator('.summary-camera-tools')).toBeHidden();
  // Le lecteur unique est rangé dans l’accueil tant que l’accueil est affiché.
  await expect(page.locator('#summary-camera-slot #camera-wrapper')).toHaveCount(1);

  await page.getByRole('button', {name: 'Allumer la caméra'}).click();
  await expect(page.locator('#summary-camera-state')).toHaveText('Caméra connectée');
  expect(sessions).toHaveLength(1);
  await expect(page.locator('#summary-camera-slot video')).toBeVisible();
  await expect(page.locator('#summary-camera-off')).toBeHidden();
  await expect(page.getByRole('button', {name: 'Éteindre la caméra'})).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', {name: 'Capture'}).click();
  expect((await download).suggestedFilename()).toMatch(/^camera-\d{8}-\d{6}\.jpg$/);

  // Passer à l’onglet Caméra garde la même session ; une autre page la ferme.
  await openSection(page, 'camera');
  await expect(page.locator('#tab-camera .camera-picture #camera-wrapper video')).toBeVisible();
  await expect(page.locator('#camera-state')).toHaveText('Caméra connectée');
  await openSection(page, 'summary');
  await expect(page.locator('#summary-camera-slot video')).toBeVisible();
  expect(sessions).toHaveLength(1);
  expect(closes).toHaveLength(0);
  await openSection(page, 'files');
  await expect.poll(() => closes.length).toBe(1);
  await openSection(page, 'summary');
  await expect(page.locator('#summary-camera-off')).toBeVisible();
  await expect(page.locator('#summary-camera-state')).toHaveText('Caméra éteinte');
});

test('la frise de l’accueil reprend les repères de la carte Impression et un repère ouvre l’onglet Imprimante', async ({page}) => {
  await login(page, 'summary');
  const markers = page.locator('#summary-timeline-markers button');
  await expect(page.locator('#summary-timeline')).toBeVisible();
  await expect(page.locator('#summary-timeline-empty')).toBeHidden();
  const printerKinds = await page.locator('#printer-task-markers button').evaluateAll(items => items.map(item => item.dataset.kind));
  expect(printerKinds.length).toBeGreaterThan(1);
  expect(await markers.evaluateAll(items => items.map(item => item.dataset.kind))).toEqual(printerKinds);
  await markers.nth(1).click();
  await expect(page.locator('#tab-overview')).toBeVisible();
  await expect(page.locator('#printer-task-timeline')).toBeVisible();
});

test('sans chronologie, l’accueil affiche un message neutre à la place de la frise', async ({page}) => {
  await page.route('**/imprimante-api/status*', async route => {
    const response = await route.fetch(), json = await response.json();
    json.printer.print_timeline = [];
    await route.fulfill({response, json});
  });
  await login(page, 'summary');
  await expect(page.locator('#summary-timeline-empty')).toHaveText('Aucun événement récent.');
  await expect(page.locator('#summary-timeline')).toBeHidden();
});

test('Mesures : valeurs inconnues en « — », provenance et âge conservés', async ({page}) => {
  await page.route('**/imprimante-api/status*', async route => {
    const response = await route.fetch(), json = await response.json();
    Object.assign(json.printer, {curr_nozzle_temp: 214, target_nozzle_temp: 215, curr_hotbed_temp: null, aux_fan_speed_pct: null});
    json.printer.measurement_freshness = {
      curr_nozzle_temp: {state: 'fresh', source: 'mqtt', age_s: 2},
      curr_hotbed_temp: {state: 'missing'},
      fan_speed_pct: {state: 'stale', source: 'cloud', age_s: 400},
    };
    await route.fulfill({response, json});
  });
  await login(page, 'summary');
  await expect(page.locator('#summary-nozzle-current')).toHaveText('214 °C');
  await expect(page.locator('#summary-nozzle-current')).toHaveAttribute('title', '214 °C · MQTT · 2 s');
  await expect(page.locator('#summary-nozzle-target')).toHaveText('215 °C');
  await expect(page.locator('#summary-measures-age')).toHaveText('MQTT · 2 s');
  await expect(page.locator('#summary-bed-current')).toHaveText('Non relevé');
  await expect(page.locator('#summary-aux-fan-current')).toHaveText('—');
  await expect(page.locator('#summary-part-fan-current')).toContainText('Périmé');
  await expect(page.locator('#summary-part-fan-current')).toHaveAttribute('data-stale', 'true');
});

/** Relevé de #464 : en impression stable, la machine ne renvoie pas une valeur MQTT qui ne change pas. */
async function serveMesuresAnciennes(page, {connected = true} = {}) {
  await page.route('**/imprimante-api/status*', async route => {
    const response = await route.fetch(), json = await response.json();
    json.mqtt_connected = connected;
    Object.assign(json.printer, {
      printer_online: true, target_nozzle_temp: 205, target_hotbed_temp: 55,
      fan_speed_pct: 0, aux_fan_speed_pct: 60, box_fan_level: 60,
    });
    json.printer.measurement_freshness = {
      // Une valeur que le serveur ne sait pas dater : aucune mention d’âge inconnu dans la vue courante.
      target_nozzle_temp: {state: 'missing'},
      target_hotbed_temp: {state: 'stale', source: 'cloud', age_s: 400},
      fan_speed_pct: {state: 'fresh', source: 'cloud', age_s: 12},
      aux_fan_speed_pct: {state: 'stale', source: 'mqtt', age_s: 4620},
      box_fan_level: {state: 'stale', source: 'mqtt', age_s: 4620},
    };
    // box_fan_level : le serveur ne peut pas dire depuis quand la valeur affichée est inchangée.
    json.printer.measurement_unchanged_s = {target_hotbed_temp: 400, fan_speed_pct: 1620, aux_fan_speed_pct: 4620, box_fan_level: null};
    await route.fulfill({response, json});
  });
}

test('Mesures (#464) : « inchangé depuis » au lieu d’« Âge inconnu », alertes réelles gardées', async ({page}) => {
  await serveMesuresAnciennes(page);
  await login(page, 'summary');
  const cell = id => page.locator(`#summary-${id}`);
  await expect(cell('nozzle-target')).toHaveText('205 °C');
  await expect(cell('nozzle-target')).not.toHaveAttribute('title', /.+/);
  // Le zéro reste un zéro relevé, distinct d’une absence.
  await expect(cell('part-fan-current')).toHaveText('0 %');
  await expect(cell('part-fan-current')).toHaveAttribute('title', '0 % · Cloud · 12 s');
  // Colonne étroite du Résumé : valeur seule, sans couleur d’alerte, durée dans l’infobulle.
  await expect(cell('aux-fan-current')).toHaveText('60 %');
  await expect(cell('aux-fan-current')).toHaveAttribute('title', '60 % · MQTT · inchangé depuis 1 h 17 min');
  await expect(cell('aux-fan-current')).toHaveAttribute('data-stale', 'false');
  // Un Cloud en retard et une durée inconnue restent signalés.
  await expect(cell('bed-target')).toHaveText('55 °C · Périmé');
  await expect(cell('bed-target')).toHaveAttribute('data-stale', 'true');
  await expect(cell('circulation-current')).toContainText('Périmé');
  await expect(page.locator('#summary-measures')).not.toContainText('inconnu');

  await openSection(page, 'overview');
  await expect(page.locator('#printer-nozzle-target')).toHaveText('205 °C');
  await expect(page.locator('#printer-nozzle-target')).toHaveAttribute('title', '205 °C');
  await expect(page.locator('#printer-aux-fan-current')).toHaveText('60 % · MQTT · inchangé depuis 1 h 17 min');
  await expect(page.locator('#printer-bed-target')).toHaveText('55 °C · Périmé');
  await expect(page.locator('#temperatures')).not.toContainText('inconnu');

  await page.locator('#interface-language').selectOption('en');
  await openSection(page, 'summary');
  await expect(cell('aux-fan-current')).toHaveAttribute('title', '60 % · MQTT · unchanged for 1 h 17 min');
});

test('Mesures (#464) : MQTT déconnecté, une valeur ancienne reste signalée', async ({page}) => {
  await serveMesuresAnciennes(page, {connected: false});
  await login(page, 'summary');
  await expect(page.locator('#summary-aux-fan-current')).toHaveText('60 % · Périmé');
  await expect(page.locator('#summary-aux-fan-current')).toHaveAttribute('data-stale', 'true');
});

test('ACE : deux modules, emplacement vide, couleur inconnue et séchage en cours ou non', async ({page}) => {
  await page.route('**/imprimante-api/status*', async route => {
    const response = await route.fetch(), json = await response.json();
    const first = json.printer.boxes[0];
    first.spools[2] = {...first.spools[2], spool_loaded: false};
    first.spools[3] = {...first.spools[3], color: null};
    json.printer.boxes.push({
      ...first, box_id: 1, loaded_slot: null, drying: {is_drying: false},
      spools: first.spools.map(spool => ({...spool, display_slot: spool.display_slot + 4})),
    });
    await route.fulfill({response, json});
  });
  await login(page, 'summary');
  const modules = page.locator('#summary-ace-boxes .summary-ace-device');
  await expect(modules).toHaveCount(2);
  await expect(modules.first()).toContainText('Séchage à 45 °C');
  await expect(modules.nth(1)).toContainText('Séchage inactif');
  const first = modules.first().locator('.summary-spools > li');
  await expect(first.nth(2)).toContainText('3 · Vide');
  await expect(first.nth(2).locator('.summary-spool-color')).toHaveAttribute('data-color', 'empty');
  await expect(first.nth(3).locator('.summary-spool-color')).toHaveAttribute('data-color', 'unknown');
  await expect(first.nth(3)).toContainText('Couleur inconnue');
  await expect(modules.first().locator('li[data-engaged="true"]')).toHaveCount(1);
  await expect(modules.nth(1).locator('li[data-engaged="true"]')).toHaveCount(0);
  await expect(modules.nth(1).locator('.summary-spools > li').last()).toContainText('8 · ');
});

test('« À surveiller » ouvre l’entretien et la file, et reste sobre quand tout va bien', async ({page}) => {
  let calm = false;
  await page.route('**/imprimante-api/status*', async route => {
    const response = await route.fetch(), json = await response.json();
    if (calm) json.printer.maintenance_due = 0;
    await route.fulfill({response, json});
  });
  await page.route('**/imprimante-api/print-queue*', async route => {
    if (!calm || route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({json: {items: []}});
  });
  await login(page, 'summary');
  const list = page.locator('#summary-watch-list');
  await expect(list.locator('li')).toHaveCount(2);
  await expect(page.locator('#summary-watch-count')).toHaveText('2');
  await expect(page.locator('#summary-watch-empty')).toBeHidden();
  await page.locator('#summary-maintenance-due').click();
  await expect(page.locator('#maintenance-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', {name: 'Voir · File d’attente'}).click();
  await expect(page.locator('#queue-dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  calm = true;
  await page.reload();
  await expect(page.locator('#summary-watch-empty')).toHaveText('Rien à signaler.');
  await expect(list).toBeHidden();
  await expect(page.locator('#summary-watch-count')).toBeHidden();
});

test('l’accueil garde la vue mur, l’imprimante et l’ACE à portée, sans débordement en clair et sombre', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await login(page, 'summary');
  await expect(page.getByRole('link', {name: 'Vue mur'})).toHaveAttribute('href', '/imprimante-api/ui/mur');
  for (const [width, height] of [[1366, 768], [1920, 1080], [390, 844]]) {
    await page.setViewportSize({width, height});
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (width > 900) {
        // Rien d’essentiel sous la ligne de flottaison : la caméra, ses boutons et la colonne de droite sont visibles.
        for (const selector of ['#summary-camera-start', '.summary-watch', '.summary-ace', '#summary-measures']) {
          const box = await page.locator(selector).boundingBox();
          expect(box.y + box.height, selector + ' ' + width).toBeLessThanOrEqual(height);
        }
        const camera = await page.locator('.summary-printer').boundingBox();
        const side = await page.locator('.summary-side').boundingBox();
        expect(side.x).toBeGreaterThan(camera.x + camera.width);
      }
    }
  }
  await page.setViewportSize({width: 1366, height: 768});
  // Le panneau des messages, ouvert depuis la colonne, reste devant la zone caméra.
  await page.locator('#notifications-toggle').click();
  await page.locator('#notifications-panel .notification-open').first().click({trial: true, timeout: 5000});
  await page.locator('#notifications-toggle').click();
  await page.getByRole('button', {name: 'Ouvrir l’ACE'}).click();
  await expect(page.locator('#tab-ace')).toBeVisible();
});
