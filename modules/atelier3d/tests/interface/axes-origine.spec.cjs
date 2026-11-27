const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

/** Vidéo fictive : les déplacements exigent une caméra ouverte. */
async function fakeCamera(page) {
  await page.route('**/js/agora-rtc.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.AgoraRTC={setLogLevel(){},createClient(){return {
      remoteUsers:[{hasVideo:true,videoTrack:{play(){},stop(){}}}],
      on(){},setEncryptionConfig(){},async setClientRole(){},async join(){},async leave(){},
      async subscribe(){}, async unsubscribe(){}
    };}};`,
  }));
  await page.route('**/imprimante-api/camera-session', route => route.fulfill({json: {
    appid: 'fixture-app', channel: 'fixture-channel', rtc_token: 'fixture-token',
    encryption_mode: 'aes-128-gcm2', encryption_key: 'fixture-key', encryption_kdf_salt: 'Zml4dHVyZQ==',
  }}));
  await page.route('**/imprimante-api/camera-close', route => route.fulfill({json: {ok: true}}));
  await page.route('**/imprimante-api/camera-presence', route => route.fulfill({json: {ok: true}}));
}

test('les flèches restent grises jusqu’à l’origine et se grisent après la libération des moteurs', async ({page}) => {
  const sent = [];
  await fakeCamera(page);
  await page.route('**/imprimante-api/command', route => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({json: {ok: true, message: 'Ordre fictif reçu'}});
  });
  await login(page);
  await openSection(page, 'camera');
  await page.locator('#camera-start').click();
  await expect(page.locator('#camera-state')).toHaveText('Caméra connectée');
  const xy = page.locator('.camera-axis-xy'), z = page.locator('.camera-axis-z');
  const arrows = page.locator('[data-axis]:not([data-direction="2"])');
  const hint = page.locator('#axis-homing');
  await expect(page.locator('#axis-state')).toHaveText('Commandes disponibles');
  await expect(arrows).toHaveCount(6);
  for (const arrow of await arrows.all()) await expect(arrow).toBeDisabled();
  await expect(xy.getByRole('button', {name: 'Origine XY'})).toBeEnabled();
  await expect(z.getByRole('button', {name: 'Origine Z'})).toBeEnabled();
  await expect(page.getByRole('button', {name: 'Origine de tous les axes'})).toBeEnabled();
  await expect(page.locator('#axis-release')).toBeEnabled();
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText('Faites l’origine pour activer les flèches : sans elle, la machine ignore les déplacements.');

  const confirm = async () => {
    await expect(page.locator('#confirm-dialog')).toBeVisible();
    await page.locator('#confirm-yes').click();
  };
  // Origine XY : seules les flèches X et Y se réactivent.
  await xy.getByRole('button', {name: 'Origine XY'}).click();
  await confirm();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual(expect.objectContaining({action: 'axis', axis: 4, direction: 2}));
  await expect(xy.getByRole('button', {name: 'X +'})).toBeEnabled();
  await expect(z.getByRole('button', {name: 'Z +'})).toBeDisabled();
  await expect(hint).toHaveText('Faites l’origine Z pour activer Z + et Z −.');

  // Libérer les moteurs fait tout oublier.
  await page.locator('#axis-release').click();
  await confirm();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toEqual(expect.objectContaining({action: 'axis-off'}));
  for (const arrow of await arrows.all()) await expect(arrow).toBeDisabled();

  // Origine de tous les axes : toutes les flèches, avec la réserve affichée.
  await page.getByRole('button', {name: 'Origine de tous les axes'}).click();
  await confirm();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2]).toEqual(expect.objectContaining({action: 'axis', axis: 5, direction: 2}));
  for (const arrow of await arrows.all()) await expect(arrow).toBeEnabled();
  await expect(hint).toHaveText('Origine demandée depuis l’atelier, non confirmée par la machine.');

  await z.getByRole('button', {name: 'Z +'}).click();
  await confirm();
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3]).toEqual(expect.objectContaining({action: 'axis', axis: 3, direction: 1}));
});

test('une origine refusée ne réactive pas les flèches et une déconnexion les regrise', async ({page}) => {
  let refuse = true, online = true;
  await fakeCamera(page);
  await page.route('**/imprimante-api/command', route => route.fulfill(refuse
    ? {status: 409, json: {ok: false, message: 'Ordre fictif refusé'}}
    : {json: {ok: true, message: 'Ordre fictif reçu'}}));
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), data = await response.json();
    if (!online) Object.assign(data.printer, {printer_online: false, is_available: false});
    await route.fulfill({response, json: data});
  });
  await login(page);
  await openSection(page, 'camera');
  await page.locator('#camera-start').click();
  await expect(page.locator('#camera-state')).toHaveText('Caméra connectée');
  const allHome = page.getByRole('button', {name: 'Origine de tous les axes'});
  const xPlus = page.locator('.camera-axis-xy').getByRole('button', {name: 'X +'});
  await allHome.click();
  await page.locator('#confirm-yes').click();
  await expect(page.locator('#message-text')).toContainText('Ordre fictif refusé');
  await expect(xPlus).toBeDisabled();

  refuse = false;
  await allHome.click();
  await page.locator('#confirm-yes').click();
  await expect(xPlus).toBeEnabled();

  // Un redémarrage passe par une perte de connexion : l’origine est à refaire.
  online = false;
  await expect(page.locator('#axis-state')).toHaveText('Imprimante occupée ou hors ligne', {timeout: 20000});
  online = true;
  await expect(page.locator('#axis-state')).toHaveText('Commandes disponibles', {timeout: 20000});
  await expect(xPlus).toBeDisabled();
  await expect(page.locator('#axis-homing')).toHaveText('Faites l’origine pour activer les flèches : sans elle, la machine ignore les déplacements.');
});

test('l’origine passe à « confirmée » quand la machine l’a rapportée, et revient à l’ancien texte sans rapport', async ({page}) => {
  let reported = {xy: false, z: false};
  await fakeCamera(page);
  await page.route('**/imprimante-api/command', route => route.fulfill({json: {ok: true, message: 'Ordre fictif reçu'}}));
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), data = await response.json();
    data.axes_origin_confirmed = reported;
    await route.fulfill({response, json: data});
  });
  await login(page);
  await openSection(page, 'camera');
  await page.locator('#camera-start').click();
  await expect(page.locator('#camera-state')).toHaveText('Caméra connectée');
  const hint = page.locator('#axis-homing');
  await page.getByRole('button', {name: 'Origine de tous les axes'}).click();
  await page.locator('#confirm-yes').click();
  // Ordre accepté par le cloud, aucun rapport de la machine : l’ancien texte reste.
  await expect(hint).toHaveText('Origine demandée depuis l’atelier, non confirmée par la machine.');

  // Un seul groupe d’axes rapporté ne suffit pas.
  reported = {xy: true, z: false};
  await expect(hint).toHaveText('Origine demandée depuis l’atelier, non confirmée par la machine.', {timeout: 20000});

  reported = {xy: true, z: true};
  await expect(hint).toHaveText('Origine confirmée par la machine.', {timeout: 20000});
});

test('les commandes des axes et les deux boutons du dessous partagent les mêmes centres, en clair et en sombre', async ({page}) => {
  await login(page);
  await openSection(page, 'camera');
  const centers = () => page.evaluate(() => {
    const middle = selector => {
      const box = document.querySelector(selector).getBoundingClientRect();
      return {left: box.left, right: box.right, center: (box.left + box.right) / 2};
    };
    const buttons = [...document.querySelectorAll('.camera-axis-home button')].map(button => {
      const box = button.getBoundingClientRect();
      return {left: box.left, right: box.right, center: (box.left + box.right) / 2};
    });
    return {xy: middle('.camera-axis-xy'), z: middle('.camera-axis-z'), grid: middle('.camera-axis-grid'), buttons};
  });
  for (const width of [1920, 1366, 768]) for (const scheme of ['light', 'dark']) {
    await page.setViewportSize({width, height: 900});
    await page.emulateMedia({colorScheme: scheme});
    const where = `${width} px, ${scheme}`;
    const {xy, z, grid, buttons} = await centers();
    expect(buttons, where).toHaveLength(2);
    // La croix X/Y est centrée sur « Origine de tous les axes », la colonne Z sur « Désactiver les moteurs ».
    expect(Math.abs(xy.center - buttons[0].center), where).toBeLessThanOrEqual(1);
    expect(Math.abs(z.center - buttons[1].center), where).toBeLessThanOrEqual(1);
    // Les deux boutons occupent toute la largeur de l'ensemble, à parts égales.
    expect(Math.abs(buttons[0].left - grid.left), where).toBeLessThanOrEqual(1);
    expect(Math.abs(buttons[1].right - grid.right), where).toBeLessThanOrEqual(1);
    expect(Math.abs((buttons[0].right - buttons[0].left) - (buttons[1].right - buttons[1].left)), where).toBeLessThanOrEqual(1);
  }
});
