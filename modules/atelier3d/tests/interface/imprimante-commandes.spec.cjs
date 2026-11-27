const {test, expect} = require('./fixtures.cjs');
const {login} = require('./helpers.cjs');

/** Page Imprimante de la refonte B (#546) : commandes et consignes directement dans la page. */

/** Remplace l’état de l’imprimante sur chaque relevé. */
async function status(page, printer) {
  await page.route('**/imprimante-api/status', async route => {
    const data = await (await route.fetch()).json();
    Object.assign(data.printer, typeof printer === 'function' ? printer() : printer);
    await route.fulfill({json: data});
  });
}

const printing = {job_in_progress:true, job_state:'printing', is_busy:true, is_available:false, job_name:'Support.gcode',
  command_project:'projet-essai', print_limits:{target_nozzle_temp:[185, 320], target_hotbed_temp:[45, 120], fan_speed_pct:[20, 100]}};

/** Enregistre les ordres envoyés sans rien transmettre. */
async function commands(page) {
  const sent = [];
  await page.route('**/imprimante-api/command', route => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({json:{ok:true, message:'Réglage fictif reçu'}});
  });
  return sent;
}

test('Appliquer envoie une seule consigne après la confirmation habituelle', async ({page}) => {
  const sent = await commands(page);
  await status(page, printing);
  await login(page);
  const card = page.locator('.printer-setpoints-card');
  await expect(card.locator('#printer-nozzle-row th')).toContainText('185 à 320 °C');
  await card.getByLabel('Nouvelle consigne : Buse').fill('210');
  await card.getByLabel('Nouvelle consigne : Plateau').fill('60');
  // Entrée dans le champ Plateau applique le plateau, pas la première ligne du tableau.
  await card.getByLabel('Nouvelle consigne : Plateau').press('Enter');
  await expect(page.locator('#confirm-dialog')).toBeVisible();
  // La confirmation nomme la ligne et la valeur : une erreur de ligne se voit avant l’envoi.
  await expect(page.locator('#confirm-text')).toHaveText('Plateau : 60 °C. Appliquer ce réglage à l’impression active ?');
  expect(sent).toHaveLength(0);
  await page.locator('#confirm-yes').click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({action:'settings', target_hotbed_temp:'60'});
  expect(sent[0]).not.toHaveProperty('target_nozzle_temp');
  await expect(card.getByLabel('Nouvelle consigne : Plateau')).toHaveValue('');
  await expect(card.getByLabel('Nouvelle consigne : Buse')).toHaveValue('210');
  await card.getByRole('button', {name:'Appliquer : Buse'}).click();
  await expect(page.locator('#confirm-text')).toHaveText('Buse : 210 °C. Appliquer ce réglage à l’impression active ?');
  await page.locator('#confirm-yes').click();
  await expect.poll(() => sent.length).toBe(2);
  expect(Object.keys(sent[1]).filter(key => key.startsWith('target_'))).toEqual(['target_nozzle_temp']);
});

test('les bornes refusent la consigne avant tout envoi', async ({page}) => {
  const sent = await commands(page);
  await status(page, printing);
  await login(page);
  const card = page.locator('.printer-setpoints-card');
  await card.getByLabel('Nouvelle consigne : Plateau').fill('0');
  await card.getByRole('button', {name:'Appliquer : Plateau'}).click();
  await expect(page.locator('#printer-setpoints-feedback')).toHaveText('Plateau : choisissez entre 45 et 120 °C.');
  await expect(page.locator('#confirm-dialog')).toBeHidden();
  // Ventilateur : le minimum annoncé pendant l’impression est natif (#532).
  const part = card.getByLabel('Nouvelle consigne : Pièce');
  await expect(part).toHaveAttribute('min', '20');
  await expect(card.locator('th', {hasText:'Pièce'})).toContainText('20 à 100 %');
  await part.fill('10');
  await card.getByRole('button', {name:'Appliquer : Pièce'}).click();
  await expect(page.locator('#confirm-dialog')).toBeHidden();
  expect(sent).toHaveLength(0);
});

test('au repos, la vitesse dit quand elle est possible et les commandes de l’impression sont grisées', async ({page}) => {
  await login(page);
  const jobCard = page.locator('.printer-job');
  await expect(jobCard.locator('#printer-speed')).toBeDisabled();
  await expect(jobCard).toContainText('pendant une impression');
  for (const action of ['pause', 'resume', 'cancel'])
    await expect(jobCard.locator(`[data-command="${action}"]`)).toBeDisabled();
  // Consignes disponibles même imprimante libre, avec les bornes de repos.
  await expect(page.getByLabel('Nouvelle consigne : Plateau')).toBeEnabled();
  await expect(page.getByLabel('Nouvelle consigne : Plateau')).toHaveAttribute('max', '120');
  // La carte Matériel et micrologiciel ne garde que le résumé : ni ligne des axes, ni ligne du micrologiciel.
  const hardware = page.locator('.printer-hardware');
  await expect(hardware.locator('#details')).toContainText('Micrologiciel');
  await expect(hardware.locator('#details')).toContainText('2.7.2.7');
  await expect(hardware.getByRole('button')).toHaveCount(0);
  await expect(hardware).not.toContainText('Axes, origine et moteurs');
});

test('pendant l’impression, la vitesse est disponible', async ({page}) => {
  await status(page, printing);
  await login(page);
  await expect(page.locator('#printer-speed')).toBeEnabled();
  await expect(page.locator('#printer-speed-apply')).toBeEnabled();
});

test('les commandes de l’impression sont sur une seule rangée, avec Détails, dans la carte Impression', async ({page}) => {
  await page.setViewportSize({width:1600, height:900});
  await status(page, printing);
  await login(page);
  const jobCard = page.locator('.printer-job');
  const labels = ['Pause', 'Arrêter', 'Reprendre'];
  const boxes = [];
  for (const name of labels) boxes.push(await jobCard.getByRole('button', {name, exact:true}).boundingBox());
  boxes.push(await jobCard.locator('#printer-speed').boundingBox());
  boxes.push(await jobCard.locator('#printer-speed-apply').boundingBox());
  boxes.push(await jobCard.getByRole('button', {name:'Détails', exact:true}).boundingBox());
  // Ordre voulu par le propriétaire, tous centrés sur la même ligne.
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].x).toBeGreaterThan(boxes[i - 1].x);
  const centres = boxes.map(box => box.y + box.height / 2);
  for (const centre of centres) expect(centre).toBeCloseTo(centres[0], 0);
  // Les trois boutons de commande ont la même taille.
  expect(boxes[1].height).toBeCloseTo(boxes[0].height, 0);
  expect(boxes[2].height).toBeCloseTo(boxes[0].height, 0);
  await expect(page.locator('.printer-commands')).toHaveCount(0);
});

test('pause, arrêt, reprise et vitesse envoient les mêmes ordres qu’avant, avec leur confirmation', async ({page}) => {
  const sent = await commands(page);
  let paused = false;
  await status(page, () => ({...printing, job_is_paused:paused}));
  await login(page);
  const jobCard = page.locator('.printer-job');
  // Reprendre n’est possible qu’en pause.
  await expect(jobCard.getByRole('button', {name:'Reprendre', exact:true})).toBeDisabled();
  await expect(jobCard.getByRole('button', {name:'Pause', exact:true})).toBeEnabled();
  await jobCard.getByRole('button', {name:'Pause', exact:true}).click();
  await expect(page.locator('#confirm-text')).toHaveText('Mettre l’impression en pause ?');
  await page.locator('#confirm-yes').click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({action:'pause', project_key:'projet-essai'});
  // L’interface reste « occupée » (sélecteur de langue grisé) jusqu’à la fin du rafraîchissement : un clic avant est ignoré.
  await expect(page.locator('#interface-language')).toBeEnabled();
  // Arrêter demande sa confirmation ; refuser n’envoie rien.
  await jobCard.getByRole('button', {name:'Arrêter', exact:true}).click();
  await expect(page.locator('#confirm-text')).toContainText('Arrêter l’impression en cours ?');
  await page.locator('#confirm-no').click();
  expect(sent).toHaveLength(1);
  await jobCard.getByRole('button', {name:'Arrêter', exact:true}).click();
  await page.locator('#confirm-yes').click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({action:'cancel', project_key:'projet-essai'});
  await expect(page.locator('#interface-language')).toBeEnabled();
  // La vitesse passe par « Appliquer » et la même confirmation que les consignes.
  const speed = jobCard.locator('#printer-speed');
  await expect(speed.locator('option')).not.toHaveCount(1);
  const modes = await speed.locator('option').evaluateAll(options => options.map(option => option.textContent));
  expect(modes[0]).toBe('Inchangé');
  expect(modes).toContain('Silencieux');
  await speed.selectOption({label:'Silencieux'});
  await jobCard.getByRole('button', {name:'Appliquer la vitesse'}).click();
  await expect(page.locator('#confirm-text')).toHaveText('Vitesse : Silencieux. Appliquer ce réglage à l’impression active ?');
  await page.locator('#confirm-yes').click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2]).toMatchObject({action:'settings', print_speed_mode:expect.any(String)});
  await expect(page.locator('#interface-language')).toBeEnabled();
  // En pause, Reprendre devient possible et Pause se grise.
  paused = true;
  await page.evaluate(async () => (await import(document.querySelector('#workshop-script').src)).refresh());
  await expect(jobCard.getByRole('button', {name:'Reprendre', exact:true})).toBeEnabled();
  await expect(jobCard.getByRole('button', {name:'Pause', exact:true})).toBeDisabled();
  await jobCard.getByRole('button', {name:'Reprendre', exact:true}).click();
  await expect(page.locator('#confirm-text')).toHaveText('Reprendre l’impression ?');
  await page.locator('#confirm-yes').click();
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3]).toMatchObject({action:'resume', project_key:'projet-essai'});
});

test('sans mode de vitesse annoncé, la ligne est grisée avec la raison', async ({page}) => {
  await status(page, {...printing, speed_modes:[]});
  await login(page);
  await expect(page.locator('#printer-speed')).toBeDisabled();
  await expect(page.locator('#printer-speed-note')).toHaveText('non proposée par cette imprimante');
});

test('hors ligne, consignes et éclairage sont indisponibles', async ({page}) => {
  await status(page, {printer_online:false});
  await login(page);
  await expect(page.locator('#printer-status')).toHaveText('Hors ligne');
  await expect(page.getByLabel('Nouvelle consigne : Buse')).toBeDisabled();
  await expect(page.getByRole('button', {name:'Appliquer : Buse'})).toBeDisabled();
  await expect(page.locator('#printer-light-on')).toBeDisabled();
  for (const action of ['pause', 'resume', 'cancel'])
    await expect(page.locator(`.printer-job [data-command="${action}"]`)).toBeDisabled();
});

test('file d’attente et entretien se lisent dans la page et ouvrent leurs fenêtres', async ({page}) => {
  let commandsSent = 0;
  await page.route('**/imprimante-api/command', route => { commandsSent++; return route.abort(); });
  await login(page);
  const queue = page.locator('.printer-queue');
  await expect(queue.locator('#printer-queue-list li')).not.toHaveCount(0);
  await expect(queue.locator('#printer-queue-list li').first()).toContainText('Suivante');
  await queue.getByRole('button', {name:'Gérer la file'}).click();
  await expect(page.getByRole('dialog', {name:'File d’attente'})).toBeVisible();
  await page.getByRole('dialog', {name:'File d’attente'}).getByRole('button', {name:'Fermer'}).click();

  const care = page.locator('.printer-maintenance');
  const first = care.locator('#printer-maintenance-list li').first();
  await expect(first).toBeVisible();
  const name = (await first.locator('.printer-row-title').textContent()).trim();
  await first.getByRole('button', {name:'Fait'}).click();
  const dialog = page.getByRole('dialog', {name:'Entretien'});
  await expect(dialog.getByRole('form', {name:'Opération faite'})).toBeVisible();
  await expect(dialog.locator('#maintenance-done-text')).toContainText(name);
  expect(commandsSent).toBe(0);
});
