const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

/** La démonstration garde le plateau dans un fichier jetable : chaque test repart d'un atelier vierge. */
async function ouvrirEntretien(page) {
  await login(page);
  const reset = await page.request.post('/imprimante-api/demo/reset', {data:{}, headers:{Origin:new URL(page.url()).origin}});
  expect(reset.status()).toBe(200);
  await page.reload();
  await openSection(page, 'overview');
  await page.getByRole('button',{name:'Tout l’entretien'}).click();
  return page.getByRole('dialog',{name:'Entretien'});
}

test('le plateau monté se saisit dans la fenêtre Entretien, se retrouve à la réouverture et ne touche pas l’imprimante', async ({page}) => {
  let commands = 0;
  await page.route('**/imprimante-api/command', route => { commands++; return route.abort(); });
  const dialog = await ouvrirEntretien(page);
  // Aucune carte sur la page Imprimante : le plateau n'existe que dans cette fenêtre.
  expect(await page.evaluate(() => [...document.querySelectorAll('body *')]
    .filter(element => !element.closest('dialog') && element.textContent.includes('Plateau monté')).length)).toBe(0);
  await expect(dialog.getByText('Aucun plateau indiqué.')).toBeVisible();
  await dialog.getByRole('button',{name:'Indiquer le plateau'}).click();
  const form = dialog.getByRole('form',{name:'Plateau monté'});
  await form.getByLabel('Type de plaque').selectOption({label:'PEI texturée'});
  await form.getByLabel('Plaque d’origine, posée depuis la mise en service').check();
  await expect(form.getByLabel('Date de pose')).toBeDisabled();
  await form.getByRole('button',{name:'Enregistrer le plateau'}).click();
  const resume = dialog.locator('#maintenance-plate-text');
  await expect(resume).toHaveText('PEI texturée · d’origine, depuis la mise en service');
  await expect(form).toBeHidden();
  // Fermer puis rouvrir la fenêtre, puis recharger la page : la valeur vient du stockage de l'atelier.
  await dialog.getByRole('button',{name:'Fermer'}).click();
  await page.reload();
  await openSection(page, 'overview');
  await page.getByRole('button',{name:'Tout l’entretien'}).click();
  await expect(page.locator('#maintenance-plate-text')).toHaveText('PEI texturée · d’origine, depuis la mise en service');
  const stored = await page.request.get('/imprimante-api/plate');
  expect(await stored.json()).toEqual({plate:{type:'textured-pei', installed:'origin'}});
  expect(commands).toBe(0);
});

test('la plaque peut être changée, avec sa nouvelle date de pose, et une saisie invalide est refusée', async ({page}) => {
  const dialog = await ouvrirEntretien(page);
  await dialog.getByRole('button',{name:'Indiquer le plateau'}).click();
  const form = dialog.getByRole('form',{name:'Plateau monté'});
  await form.getByLabel('Type de plaque').selectOption({label:'PEI lisse'});
  await form.getByLabel('Date de pose').fill('2026-11-19');
  await form.getByRole('button',{name:'Enregistrer le plateau'}).click();
  await expect(dialog.locator('#maintenance-plate-text')).toHaveText(/^PEI lisse · posée le .*2026/);
  // Le formulaire reprend la fiche enregistrée avant modification.
  await dialog.getByRole('button',{name:'Modifier le plateau'}).click();
  await expect(form.getByLabel('Type de plaque')).toHaveValue('smooth-pei');
  await expect(form.getByLabel('Date de pose')).toHaveValue('2026-11-19');
  await form.getByLabel('Date de pose').fill('2026-11-20');
  await form.getByRole('button',{name:'Enregistrer le plateau'}).click();
  await expect(dialog.locator('#maintenance-plate-text')).toHaveText(/^PEI lisse · posée le .*2026/);
  expect((await (await page.request.get('/imprimante-api/plate')).json()).plate).toEqual({type:'smooth-pei', installed:'2026-11-20'});
  // Le serveur refuse un type inconnu sans toucher à la fiche.
  const refus = await page.request.post('/imprimante-api/plate', {
    data:{type:'verre', installed:'origin'}, headers:{Origin:new URL(page.url()).origin}});
  expect(refus.status()).toBe(400);
  expect((await (await page.request.get('/imprimante-api/plate')).json()).plate).toMatchObject({type:'smooth-pei'});
});
