const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

/** Repart d'un atelier vierge : le carnet de démonstration est un carnet « ancien », sans la ligne buse. */
async function ouvrirEntretien(page) {
  await login(page);
  const reset = await page.request.post('/imprimante-api/demo/reset', {data:{}, headers:{Origin:new URL(page.url()).origin}});
  expect(reset.status()).toBe(200);
  await page.reload();
  await openSection(page, 'overview');
  await page.getByRole('button',{name:'Tout l’entretien'}).click();
  return page.getByRole('dialog',{name:'Entretien'});
}

test('le carnet existant reçoit la ligne « Vérifier ou changer la buse » sans perdre la ligne de nettoyage', async ({page}) => {
  const dialog = await ouvrirEntretien(page);
  await expect(dialog.getByRole('button',{name:/^Marquer « Vérifier ou changer la buse » comme fait/})).toBeVisible();
  // La ligne de nettoyage à 50 h reste telle quelle.
  await expect(dialog.locator('#maintenance-list strong').filter({hasText:'Nettoyer la buse et contrôler la chaussette silicone'})).toBeVisible();
  const items = (await (await page.request.get('/imprimante-api/maintenance')).json()).items;
  expect(items.find(item => item.id === 'nozzle-swap')).toMatchObject({interval:500, unit:'hours', enabled:true});
  expect(items.find(item => item.id === 'nozzle')).toMatchObject({interval:50, unit:'hours'});
  // Sans intervention connue, l'échéance est inconnue : le carnet n'invente aucun compteur.
  await expect(dialog.getByRole('button',{name:/^Marquer « Vérifier ou changer la buse » comme fait/}))
    .not.toHaveAttribute('data-level', /.+/);
});

test('« Fait » sur la ligne buse remet le compteur à zéro et met la date de pose à jour', async ({page}) => {
  let commands = 0;
  await page.route('**/imprimante-api/command', route => { commands++; return route.abort(); });
  const dialog = await ouvrirEntretien(page);
  await dialog.getByRole('button',{name:'Indiquer la buse'}).click();
  const form = dialog.getByRole('form',{name:'Buse montée'});
  await form.getByLabel('Matériau').selectOption({label:'Acier trempé'});
  await form.getByLabel('Diamètre (mm)').fill('0.6');
  await form.getByLabel('Date de pose').fill('2025-01-01');
  await form.getByRole('button',{name:'Enregistrer la buse'}).click();
  await expect(dialog.locator('#maintenance-nozzle-text')).toHaveText(/posée le .*2025/);
  await dialog.getByRole('button',{name:/^Marquer « Vérifier ou changer la buse » comme fait/}).click();
  const panel = dialog.getByRole('form',{name:'Opération faite'});
  await panel.getByRole('button',{name:'Enregistrer l’intervention'}).click();
  await expect(dialog.getByRole('button',{name:/^Marquer « Vérifier ou changer la buse » comme fait/})).toHaveAttribute('data-level','ok');
  // La fiche affichée a repris la date du jour ; matériau et diamètre sont gardés.
  await expect(dialog.locator('#maintenance-nozzle-text')).toHaveText(/^Acier trempé · 0,6 mm · posée le (?!.*2025)/);
  const nozzle = (await (await page.request.get('/imprimante-api/nozzle')).json()).nozzle;
  expect(nozzle).toMatchObject({material:'hardened-steel', diameter:0.6});
  expect(nozzle.installed).toBe(new Date().toLocaleDateString('sv-SE'));
  const items = (await (await page.request.get('/imprimante-api/maintenance')).json()).items;
  expect(items.find(item => item.id === 'nozzle-swap').elapsed).toBe(0);
  expect(commands).toBe(0);
});
