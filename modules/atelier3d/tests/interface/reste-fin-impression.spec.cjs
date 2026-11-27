const {test,expect}=require('./fixtures.cjs');
const {login,openSection}=require('./helpers.cjs');

// #502 : le Cloud ne met le reste des bobines à jour qu’en fin d’impression ; le serveur le signale
// par remaining_percent_frozen, et chaque vue qui montre ce reste doit le dire.
const NOTE='Reste mis à jour en fin d’impression';

/** Marque (ou non) le reste des bobines chargées du premier ACE comme figé. */
async function frozenRemaining(page,frozen){
  await page.route(/\/imprimante-api\/status(\?|$)/,async route=>{
    const data=await (await route.fetch()).json();
    const spools=data.printer?.boxes?.[0]?.spools||[];
    for(const spool of spools)
      spool.remaining_percent_frozen=frozen&&Number.isFinite(spool.remaining_percent);
    // Une fiche du catalogue, pour que le nom du filament ouvre sa fiche et non la création d’une fiche.
    if(spools[0])Object.assign(spools[0],{material_type:'PLA Glow',rfid:true,filament_profile:'PLA Glow'});
    await route.fulfill({json:data});
  });
}

test('pendant une impression, chaque vue dit que le reste est mis à jour en fin d’impression',async({page})=>{
  await frozenRemaining(page,true);
  await login(page,'summary');
  await expect(page.locator('#summary-ace-boxes').getByText(NOTE)).toBeVisible();

  await openSection(page,'ace');
  const note=page.locator('#spools').getByText(NOTE);
  await expect(note).toBeVisible();
  await expect(page.locator('#spools .ace-spool-remaining strong').first()).toHaveAttribute('title',NOTE);

  await page.locator('#spools .ace-profile-open').first().click();
  await expect(page.locator('#filament-profile-dialog .filament-remaining-note')).toHaveText(NOTE);
  await page.keyboard.press('Escape');
  await expect(page.locator('#filament-profile-dialog')).toBeHidden();

  await page.locator('#spools .ace-spool-row .atelier-control').first().click();
  await expect(page.locator('#spool-dialog')).toBeVisible();
  await expect(page.locator('#spool-remaining-note')).toBeVisible();
  await expect(page.locator('#spool-remaining-note')).toHaveText(NOTE);
  await page.keyboard.press('Escape');

  await page.goto('/mur');
  await expect(page.locator('#wall-ace').getByText(NOTE)).toBeVisible();
});

test('hors impression, aucune vue n’annonce un reste figé',async({page})=>{
  await frozenRemaining(page,false);
  await login(page,'summary');
  await expect(page.locator('#summary-ace-boxes .summary-spools')).toBeVisible();
  await expect(page.locator('#summary-ace-boxes').getByText(NOTE)).toHaveCount(0);

  await openSection(page,'ace');
  await expect(page.locator('#spools .ace-spool-row').first()).toBeVisible();
  await expect(page.locator('#spools').getByText(NOTE)).toHaveCount(0);
  await expect(page.locator('#spools .ace-spool-remaining strong').first()).not.toHaveAttribute('title',/./);

  await page.locator('#spools .ace-spool-row .atelier-control').first().click();
  await expect(page.locator('#spool-dialog')).toBeVisible();
  await expect(page.locator('#spool-remaining-note')).toBeHidden();
  await page.keyboard.press('Escape');

  await page.goto('/mur');
  await expect(page.locator('#wall-ace .wall-spool').first()).toBeVisible();
  await expect(page.locator('#wall-ace').getByText(NOTE)).toHaveCount(0);
});

test('la mention se traduit',async({page})=>{
  await frozenRemaining(page,true);
  await login(page,'summary');
  await page.locator('#interface-language').selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang','en');
  await openSection(page,'ace');
  await expect(page.locator('#spools').getByText('Remaining updated at end of print')).toBeVisible();
});
