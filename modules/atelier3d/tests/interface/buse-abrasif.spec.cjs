const {test, expect} = require('./fixtures.cjs');
const {login, openSection} = require('./helpers.cjs');

const AVERTISSEMENT = 'ce filament est abrasif et la buse indiquée est en laiton';

/** Pose un PLA-CF (abrasif) ou un PLA Basic dans l'emplacement 1 et simule la buse indiquée. */
async function preparer(page, {profil, buse}) {
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), json = await response.json();
    Object.assign(json.printer.boxes[0].spools[0], {material_type:profil, rfid:true, filament_profile:profil, spool_loaded:true});
    await route.fulfill({response, json});
  });
  await page.route('**/imprimante-api/nozzle*', route => route.request().method() === 'GET'
    ? route.fulfill({json:{nozzle:buse}}) : route.continue());
  await login(page, 'ace');
  await page.locator('#spools .ace-spool-row').first().getByRole('button', {name:/^(Voir|Modifier)$/}).click();
}

async function charger(page) {
  await page.getByRole('button', {name:'Charger', exact:true}).click();
  return page.locator('#confirm-dialog');
}

for (const [titre, profil, buse, attendu] of [
  ['PLA-CF avec une buse laiton : avertissement non bloquant', 'PLA-CF', {material:'brass', diameter:0.4, installed:'origin'}, true],
  ['PLA-CF avec une buse acier trempé : rien', 'PLA-CF', {material:'hardened-steel', diameter:0.4, installed:'origin'}, false],
  ['PLA-CF sans buse indiquée : rien', 'PLA-CF', null, false],
  ['PLA Basic avec une buse laiton : rien', 'PLA Basic', {material:'brass', diameter:0.4, installed:'origin'}, false],
]) {
  test(titre, async ({page}) => {
    await preparer(page, {profil, buse});
    const confirmation = await charger(page);
    await expect(confirmation).toBeVisible();
    await expect(confirmation).toContainText('Charger le filament sélectionné ?');
    if (attendu) {
      await expect(confirmation).toContainText(AVERTISSEMENT);
      await expect(confirmation.getByRole('button', {name:'Confirmer', exact:true})).toBeEnabled();
    } else await expect(confirmation).not.toContainText('abrasif');
  });
}

test('la fiche dit que le matériau de buse est conseillé et rappelle la buse indiquée', async ({page}) => {
  await preparer(page, {profil:'PLA-CF', buse:{material:'brass', diameter:0.4, installed:'origin'}});
  await page.locator('#spool-profile-open').click();
  const ligne = page.locator('#filament-profile-facts > div').filter({hasText:'Matériau de la buse'});
  await expect(ligne).toContainText('Acier trempé (conseillé par le fabricant)');
  await expect(ligne).toContainText('buse indiquée : Laiton');
});

for (const [titre, profil, attendu] of [['PLA-CF chargé : le rappel de buse passe à 250 h', 'PLA-CF', '250 h'], ['PLA Basic chargé : le rappel reste à 500 h', 'PLA Basic', '500 h']]) {
  test(titre, async ({page}) => {
    await page.route('**/imprimante-api/status', async route => {
      const response = await route.fetch(), json = await response.json();
      for (const spool of json.printer.boxes[0].spools)
        Object.assign(spool, {material_type:profil, rfid:true, filament_profile:profil, spool_loaded:true});
      await route.fulfill({response, json});
    });
    await login(page, 'ace');
    const reset = await page.request.post('/imprimante-api/demo/reset', {data:{}, headers:{Origin:new URL(page.url()).origin}});
    expect(reset.status()).toBe(200);
    await page.reload();
    await openSection(page, 'overview');
    await page.getByRole('button', {name:'Tout l’entretien'}).click();
    const ligne = page.locator('#maintenance-list li').filter({hasText:'Vérifier ou changer la buse'});
    await expect(ligne).toContainText(attendu);
    await expect(ligne).not.toContainText(attendu === '250 h' ? '500 h' : '250 h');
  });
}
