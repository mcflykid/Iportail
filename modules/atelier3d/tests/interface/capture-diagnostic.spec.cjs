const {readFile} = require('node:fs/promises');
const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

/**
 * Capture de diagnostic par imprimante (#491) : le serveur est remplacé par une doublure, aucun ordre ne part
 * vers une imprimante ni vers le cloud. Le rapport est un exemple fictif : des noms et des types, pas de valeurs.
 */
const URL = '**/imprimante-api/diagnostic/capture';
const report = recording => ({
  version: '2.4.0',
  notice: 'Noms et types des champs reçus, sans leurs valeurs. Relisez ce fichier avant de le partager.',
  capture: {schema_version: 1, recording, window_seconds: 300, elapsed_seconds: recording ? 120 : 300, received: {}, samples: {}},
});
const row = page => page.locator('#capture-row');

/** Ouvre les réglages avec une doublure du serveur ; `state` décrit ce que le serveur répond. */
async function open(page, state) {
  const seen = [];
  await page.route(URL, async route => {
    const request = route.request();
    seen.push({method: request.method(), key: request.headers()['x-printer-key']});
    if (request.method() === 'POST') {
      if (state.postError) return route.fulfill({status: 503, contentType: 'text/plain', body: 'Connexion au cloud indisponible : la capture ne peut pas démarrer.'});
      state.recorded = true;
      return route.fulfill({json: {recording: true, window_seconds: state.window ?? 2, download_seconds: state.download ?? 6}});
    }
    if (state.get === 404 || (!state.recorded && !state.existing)) return route.fulfill({status: 404, contentType: 'text/plain', body: 'Aucune capture récente pour cette imprimante.'});
    return route.fulfill({
      json: report(state.existing === 'recording'),
      headers: {'Content-Disposition': 'attachment; filename="capture-imprimante.json"'},
    });
  });
  await login(page, 'summary');
  await expect(page.locator('#taskbar-state')).not.toHaveText('Connexion…');
  await openSection(page, 'settings');
  await expect(row(page)).toBeVisible();
  return seen;
}

test('sans capture : « Lancer une capture » seul, rien n’est envoyé avant le clic', async ({page}) => {
  const seen = await open(page, {});
  await expect(row(page).getByRole('heading', {name: 'Capture des champs reçus'}).or(row(page).getByText('Capture des champs reçus', {exact: true}))).toBeVisible();
  await expect(page.locator('#capture-state')).toContainText('Cinq minutes d’écoute');
  await expect(row(page).getByRole('button', {name: 'Lancer une capture'})).toBeEnabled();
  await expect(row(page).getByRole('button', {name: 'Télécharger la capture'})).toBeHidden();
  expect(seen.every(request => request.method === 'GET')).toBe(true);
});

test('lancer, attendre la fin, puis télécharger avec l’en-tête de l’imprimante', async ({page}) => {
  const state = {};
  const seen = await open(page, state);
  await row(page).getByRole('button', {name: 'Lancer une capture'}).click();
  await expect(page.locator('#capture-state')).toContainText('Capture en cours, encore 1 min');
  await expect(row(page).getByRole('button', {name: 'Capture en cours'})).toBeDisabled();
  await expect(row(page).getByRole('button', {name: 'Télécharger la capture'})).toBeHidden();
  await expect(row(page).getByRole('button', {name: 'Télécharger la capture'})).toBeVisible({timeout: 8000});
  await expect(page.locator('#capture-state')).toContainText('Capture prête');
  await expect(row(page).getByRole('button', {name: 'Nouvelle capture'})).toBeEnabled();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    row(page).getByRole('button', {name: 'Télécharger la capture'}).click(),
  ]);
  expect(download.suggestedFilename()).toBe('capture-imprimante.json');
  const body = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(body.capture.schema_version).toBe(1);
  // La demande de lancement et le téléchargement portent l’imprimante choisie dans l’en-tête, pas dans un lien.
  const post = seen.find(request => request.method === 'POST');
  const download2 = seen.filter(request => request.method === 'GET').at(-1);
  expect(post.key).toBeTruthy();
  expect(download2.key).toBe(post.key);
  expect(seen.filter(request => request.method === 'POST')).toHaveLength(1);
});

test('la capture expire après la durée annoncée : le téléchargement disparaît', async ({page}) => {
  await open(page, {window: 1, download: 3});
  await row(page).getByRole('button', {name: 'Lancer une capture'}).click();
  await expect(row(page).getByRole('button', {name: 'Télécharger la capture'})).toBeVisible({timeout: 5000});
  await expect(page.locator('#capture-state')).toContainText('n’est plus disponible', {timeout: 8000});
  await expect(row(page).getByRole('button', {name: 'Télécharger la capture'})).toBeHidden();
  await expect(row(page).getByRole('button', {name: 'Lancer une capture'})).toBeEnabled();
});

test('un refus du serveur est dit en clair et le bouton reste disponible', async ({page}) => {
  await open(page, {postError: true});
  await row(page).getByRole('button', {name: 'Lancer une capture'}).click();
  await expect(page.locator('#message-text')).toContainText('Connexion au cloud indisponible : la capture ne peut pas démarrer.');
  await expect(row(page).getByRole('button', {name: 'Lancer une capture'})).toBeEnabled();
  await expect(page.locator('#capture-state')).toContainText('Cinq minutes d’écoute');
});

test('une capture déjà faite est retrouvée à l’ouverture des réglages, puis un 404 au téléchargement la retire', async ({page}) => {
  const state = {existing: 'done'};
  await open(page, state);
  await expect(row(page).getByRole('button', {name: 'Télécharger la capture'})).toBeVisible();
  await expect(page.locator('#capture-state')).toContainText('Capture prête');
  state.get = 404;
  await row(page).getByRole('button', {name: 'Télécharger la capture'}).click();
  await expect(page.locator('#message-text')).toContainText('n’est plus disponible');
  await expect(row(page).getByRole('button', {name: 'Télécharger la capture'})).toBeHidden();
});

test('une capture encore en cours est retrouvée avec son bouton bloqué', async ({page}) => {
  await open(page, {existing: 'recording'});
  await expect(page.locator('#capture-state')).toContainText('Capture en cours, encore 3 min');
  await expect(row(page).getByRole('button', {name: 'Capture en cours'})).toBeDisabled();
});

test('à 390 px, la ligne de capture ne déborde pas de sa carte', async ({page}) => {
  await page.setViewportSize({width: 390, height: 800});
  await open(page, {existing: 'done'});
  const card = page.getByRole('region', {name: 'Connexion et suivi'});
  expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const [rowBox, cardBox] = await Promise.all([row(page).boundingBox(), card.boundingBox()]);
  expect(rowBox.x + rowBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1);
});
