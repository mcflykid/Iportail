const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

const LIGNE = /^Marquer « Vérifier l’état du plateau » comme fait/;

/** Repart d'un atelier vierge : le carnet de démonstration est un carnet « ancien », sans la ligne plateau. */
async function ouvrirEntretien(page) {
  await login(page);
  const reset = await page.request.post('/imprimante-api/demo/reset', {data:{}, headers:{Origin:new URL(page.url()).origin}});
  expect(reset.status()).toBe(200);
  await page.reload();
  await openSection(page, 'overview');
  await page.getByRole('button',{name:'Tout l’entretien'}).click();
  return page.getByRole('dialog',{name:'Entretien'});
}

/** Déclare la dernière vérification à ce compteur (le compteur de la démonstration est à 124 h). */
async function verifieeA(page, lastHours) {
  const reponse = await page.request.post('/imprimante-api/maintenance', {
    data:{action:'done', id:'plate-check', note:'', last_hours:lastHours}, headers:{Origin:new URL(page.url()).origin}});
  expect(reponse.status()).toBe(200);
  await page.reload();
  await openSection(page, 'overview');
  await page.getByRole('button',{name:'Tout l’entretien'}).click();
}

test('le carnet existant reçoit la ligne « Vérifier l’état du plateau » sans toucher à « Nettoyer la plaque en acier »', async ({page}) => {
  const dialog = await ouvrirEntretien(page);
  await expect(dialog.getByRole('button',{name:LIGNE})).toBeVisible();
  await expect(dialog.locator('#maintenance-list strong').filter({hasText:'Nettoyer la plaque en acier'})).toBeVisible();
  const items = (await (await page.request.get('/imprimante-api/maintenance')).json()).items;
  expect(items.find(item => item.id === 'plate-check')).toMatchObject({interval:100, unit:'hours', enabled:true});
  expect(items.find(item => item.id === 'bed')).toMatchObject({interval:50, unit:'hours'});
  // Sans intervention connue, l'échéance est inconnue : le carnet n'invente aucun compteur.
  await expect(dialog.getByRole('button',{name:LIGNE})).not.toHaveAttribute('data-level', /.+/);
  // La fiche d'aide de la ligne dit quoi regarder.
  await dialog.getByRole('button',{name:'Fiche du carnet : État du plateau'}).click();
  await expect(page.getByText('Rayures ou creux visibles sur la surface.')).toBeVisible();
});

test('la ligne passe « à jour », « bientôt » à 80 h, « en retard » à 100 h ; « Fait » remet à zéro sans toucher la fiche plateau', async ({page}) => {
  let commands = 0;
  await page.route('**/imprimante-api/command', route => { commands++; return route.abort(); });
  let dialog = await ouvrirEntretien(page);
  await dialog.getByRole('button',{name:'Indiquer le plateau'}).click();
  const form = dialog.getByRole('form',{name:'Plateau monté'});
  await form.getByLabel('Plaque d’origine, posée depuis la mise en service').check();
  await form.getByRole('button',{name:'Enregistrer le plateau'}).click();
  await expect(dialog.locator('#maintenance-plate-text')).toHaveText('PEI texturée · d’origine, depuis la mise en service');
  await dialog.getByRole('button',{name:'Fermer'}).click();
  for (const [lastHours, niveau, mot] of [[65, 'ok', 'à jour'], [44, 'soon', 'bientôt à faire'], [24, 'late', 'en retard']]) {
    await verifieeA(page, lastHours);
    dialog = page.getByRole('dialog',{name:'Entretien'});
    const ligne = dialog.getByRole('button',{name:new RegExp(LIGNE.source + ' \\(' + mot + '\\)')});
    await expect(ligne).toHaveAttribute('data-level', niveau);
  }
  await page.reload();
  await openSection(page, 'overview');
  await page.getByRole('button',{name:'Tout l’entretien'}).click();
  dialog = page.getByRole('dialog',{name:'Entretien'});
  await dialog.getByRole('button',{name:LIGNE}).click();
  await dialog.getByRole('form',{name:'Opération faite'}).getByRole('button',{name:'Enregistrer l’intervention'}).click();
  await expect(dialog.getByRole('button',{name:LIGNE})).toHaveAttribute('data-level','ok');
  const items = (await (await page.request.get('/imprimante-api/maintenance')).json()).items;
  expect(items.find(item => item.id === 'plate-check').elapsed).toBe(0);
  // « Fait » est une vérification : la fiche du plateau monté ne change pas.
  expect((await (await page.request.get('/imprimante-api/plate')).json()).plate).toEqual({type:'textured-pei', installed:'origin'});
  expect(commands).toBe(0);
});
