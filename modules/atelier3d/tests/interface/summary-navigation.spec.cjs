/** Vérifie l’accueil Résumé, l’ordre des appareils et la navigation par usage. */
const {test,expect}=require('./fixtures.cjs');

test('l’atelier ouvre Résumé et termine par Statistiques puis Réglages',async({page})=>{
  await page.goto('/login');
  await page.getByLabel('Identifiant').fill('admin');
  await page.getByLabel('Mot de passe',{exact:true}).fill('ui-fixture-password');
  await page.getByRole('button',{name:'Se connecter',exact:true}).click();
  await expect(page.locator('#tab-summary')).toBeVisible();
  await expect(page.locator('#taskbar-name')).toHaveText('Cube de calibration · PLA');
  await expect(page.locator('#summary-ace-boxes')).toContainText('ACE 2 Pro');
  await expect(page.locator('.nav-actions .quick-open')).toBeVisible();
  const tabs=await page.locator('#atelier-tabs [data-tab]:not([hidden])').evaluateAll(buttons=>buttons.map(button=>button.dataset.tab));
  expect(tabs).toEqual(['summary','overview','ace','files','upload','camera','history','fleet','statistics','settings']);
  await page.getByRole('button',{name:'Ouvrir l’imprimante'}).click();
  await expect(page.locator('#tab-overview')).toBeVisible();
  await expect(page.locator('#atelier-tabs [data-tab=overview]')).toHaveAttribute('aria-current','page');
  await page.locator('#atelier-tabs [data-tab=settings]').click();
  await expect(page.locator('#settings-container')).toBeVisible();
});

test('les groupes restent lisibles en clair, sombre et sur téléphone',async({page})=>{
  const {login}=require('./helpers.cjs');
  await page.emulateMedia({reducedMotion:'reduce'});
  await login(page,'summary');
  for (const width of [1366,900,390]) {
    await page.setViewportSize({width,height:844});
    for (const style of ['standard']) {
      for (const theme of ['light','dark']) {
        await page.evaluate(({style,theme})=>Object.assign(document.documentElement.dataset,{style,theme}),{style,theme});
        const toggle=page.locator('#section-menu-toggle');
        if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded')!=='true') await toggle.click();
        const nav=page.locator('#atelier-tabs');
        await expect(nav.getByRole('group',{name:'Appareils'})).toBeVisible();
        await expect(nav.locator('[aria-current="page"]')).toHaveAttribute('data-tab','summary');
        expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
    }
  }
});

test.describe('raccourcis tactiles du Résumé',()=>{
  test.use({viewport:{width:320,height:568},hasTouch:true,reducedMotion:'reduce'});
  for (const [section,button,label] of [
    ['overview','Ouvrir l’imprimante','Imprimante'],
    ['ace','Ouvrir l’ACE','ACE'],
  ]) {
    test(`Sections indique immédiatement la destination ${section}`,async({page})=>{
      await require('./helpers.cjs').login(page,'summary');
      const current=page.locator('#section-menu-current');
      await expect(current).toHaveText('Résumé');
      await page.getByRole('button',{name:button,exact:true}).tap();
      await expect(page.locator(`#tab-${section}`)).toBeVisible();
      await expect(page.locator(`#atelier-tabs [data-tab="${section}"]`)).toHaveAttribute('aria-current','page');
      await expect(current).toHaveText(label);
      await expect(page.locator('#section-menu-toggle')).toHaveAttribute('aria-expanded','false');
    });
  }
});
