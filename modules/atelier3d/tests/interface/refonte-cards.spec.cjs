const {test,expect}=require('./fixtures.cjs');
const {login,openSection}=require('./helpers.cjs');

test('les Réglages s’alignent sur l’accueil ; commandes du suivi et liens du conteneur alignés', async ({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await login(page,'summary');
  await expect(page.locator('#summary-ace-boxes .summary-ace-device')).toBeVisible();
  const summary = await page.locator('#tab-summary .atelier-summary-grid').boundingBox();
  // L’accueil n’a plus de paire de cartes depuis #545 : caméra au centre, colonne de droite à part.
  // Les Réglages n’ont plus de paires de cartes : deux colonnes classées par sujet (voir refonte-548-reglages.spec.cjs).
  await openSection(page,'settings');
  const settings = await page.locator('#tab-settings .settings-columns').boundingBox();
  expect([settings.x, settings.width]).toEqual([summary.x, summary.width]);
  await expect(page.locator('#settings-totp-state')).toHaveAttribute('data-state', 'disabled');
  const buttons=await page.locator('.settings-follow-actions button').evaluateAll(items=>items.map(item=>{
    const {width,height,y}=item.getBoundingClientRect();
    return {width,height,y};
  }));
  expect(buttons.every(button=>button.height===36&&Math.abs(button.width-buttons[0].width)<1&&button.y===buttons[0].y)).toBe(true);
  const linkCenters = await page.locator('.settings-container-links > :is(a, button)').evaluateAll(
    links => links.map(link => {
      const bounds = link.getBoundingClientRect();
      return bounds.top + bounds.height / 2;
    }),
  );
  // Guide d’installation, Journaux du conteneur et Mode développeur restent sur une même ligne.
  expect(linkCenters).toHaveLength(3);
  expect(linkCenters.every(center => Math.abs(center - linkCenters[0]) < 1)).toBe(true);
});

test('le résumé garde le nom long et les huit bobines dans les limites de la page', async ({page})=>{
  await page.route('**/imprimante-api/status', async route=>{
    const response=await route.fetch(), json=await response.json();
    json.printer.job_name='fichier_'+('exempleTrèsLong'.repeat(14))+'.gcode';
    const first = json.printer.boxes[0];
    json.printer.boxes.push({
      ...first,
      box_id: 1,
      spools: first.spools.map((spool) => ({ ...spool, display_slot: spool.display_slot + 4 })),
    });
    await route.fulfill({response,json});
  });
  await login(page,'summary');
  await expect(page.locator('.summary-spools > li')).toHaveCount(8);
  await expect(page.locator('.summary-spools > li').last()).toContainText('8 · PLA');
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});
