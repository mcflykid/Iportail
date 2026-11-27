const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

/** La démonstration garde la buse dans un fichier jetable : chaque test repart d'un atelier vierge. */
async function ouvrirEntretien(page) {
  await login(page);
  const reset = await page.request.post('/imprimante-api/demo/reset', {data:{}, headers:{Origin:new URL(page.url()).origin}});
  expect(reset.status()).toBe(200);
  await page.reload();
  await openSection(page, 'overview');
  await page.getByRole('button',{name:'Tout l’entretien'}).click();
  return page.getByRole('dialog',{name:'Entretien'});
}

test('la buse montée se saisit dans la fenêtre Entretien, se retrouve à la réouverture et ne touche pas l’imprimante', async ({page}) => {
  let commands = 0;
  await page.route('**/imprimante-api/command', route => { commands++; return route.abort(); });
  const dialog = await ouvrirEntretien(page);
  // Aucune carte sur la page Imprimante : la buse n'existe que dans cette fenêtre.
  expect(await page.evaluate(() => [...document.querySelectorAll('body *')]
    .filter(element => !element.closest('dialog') && element.textContent.includes('Buse montée')).length)).toBe(0);
  await expect(dialog.getByText('Aucune buse indiquée.')).toBeVisible();
  await dialog.getByRole('button',{name:'Indiquer la buse'}).click();
  const form = dialog.getByRole('form',{name:'Buse montée'});
  await form.getByLabel('Matériau').selectOption({label:'Laiton'});
  await form.getByLabel('Diamètre (mm)').fill('0.4');
  await form.getByLabel('Posée depuis la mise en service').check();
  await expect(form.getByLabel('Date de pose')).toBeDisabled();
  await form.getByRole('button',{name:'Enregistrer la buse'}).click();
  const resume = dialog.locator('#maintenance-nozzle-text');
  await expect(resume).toHaveText('Laiton · 0,4 mm · posée depuis la mise en service');
  await expect(form).toBeHidden();
  // Fermer puis rouvrir la fenêtre, puis recharger la page : la valeur vient du stockage de l'atelier.
  await dialog.getByRole('button',{name:'Fermer'}).click();
  await page.reload();
  await openSection(page, 'overview');
  await page.getByRole('button',{name:'Tout l’entretien'}).click();
  await expect(page.locator('#maintenance-nozzle-text')).toHaveText('Laiton · 0,4 mm · posée depuis la mise en service');
  const stored = await page.request.get('/imprimante-api/nozzle');
  expect(await stored.json()).toEqual({nozzle:{material:'brass', diameter:0.4, installed:'origin'}});
  expect(commands).toBe(0);
});

test('la buse peut être changée, avec sa date de pose, et une saisie invalide est refusée', async ({page}) => {
  const dialog = await ouvrirEntretien(page);
  await dialog.getByRole('button',{name:'Indiquer la buse'}).click();
  const form = dialog.getByRole('form',{name:'Buse montée'});
  await form.getByLabel('Matériau').selectOption({label:'Acier trempé'});
  await form.getByLabel('Diamètre (mm)').fill('0.6');
  await form.getByLabel('Date de pose').fill('2026-11-19');
  await form.getByRole('button',{name:'Enregistrer la buse'}).click();
  await expect(dialog.locator('#maintenance-nozzle-text')).toHaveText(/^Acier trempé · 0,6 mm · posée le .*2026/);
  // Le formulaire reprend la fiche enregistrée avant modification.
  await dialog.getByRole('button',{name:'Modifier la buse'}).click();
  await expect(form.getByLabel('Matériau')).toHaveValue('hardened-steel');
  await expect(form.getByLabel('Date de pose')).toHaveValue('2026-11-19');
  await form.getByRole('button',{name:'Annuler'}).click();
  await expect(form).toBeHidden();
  // Le serveur refuse un diamètre hors limites sans toucher à la fiche.
  const refus = await page.request.post('/imprimante-api/nozzle', {
    data:{material:'brass', diameter:9, installed:'origin'}, headers:{Origin:new URL(page.url()).origin}});
  expect(refus.status()).toBe(400);
  const stored = await page.request.get('/imprimante-api/nozzle');
  expect((await stored.json()).nozzle).toMatchObject({material:'hardened-steel', diameter:0.6});
});
