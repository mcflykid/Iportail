const {test,expect}=require('./fixtures.cjs');
const {login,openSection}=require('./helpers.cjs');

test('sur téléphone, l’âge des mesures du parc reste visible',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await login(page,'fleet');
  const machine=page.locator('#tab-fleet .fleet-summary').first();
  await expect(machine.locator('.fleet-age-short')).toBeVisible();
  await expect(machine.locator('.fleet-age-short')).not.toHaveText('');
});

test('sur téléphone, la liste de l’historique suit la page sans être coupée dans sa carte',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await login(page,'history');
  await expect(page.getByRole('button',{name:'Voir le détail',exact:true})).toHaveCount(3);
  const region=page.locator('#tab-history .history-table-region');
  expect(await region.evaluate(el=>el.scrollHeight-el.clientHeight)).toBeLessThanOrEqual(1);
});

test('le menu des langues montre le nom complet sur téléphone',async({page})=>{
  await page.setViewportSize({width:360,height:800});
  for(const language of ['fr','de','it']){
    await page.addInitScript(value=>{try{localStorage.setItem('cloud-page-language',value);}catch{}},language);
    await page.goto('/login');
    await page.locator('#username').fill('admin');
    await page.locator('#password').fill('ui-fixture-password');
    await page.locator('button[type=submit]').click();
    await expect(page).toHaveURL(/imprimante\.html$/);
    const select=page.locator('#interface-language');
    await expect(select).toHaveValue(language);
    // Un menu sans limite de largeur prend celle de son nom le plus long : le vrai menu doit l’égaler.
    const room=await select.evaluate(el=>{
      const free=el.cloneNode(true);
      free.style.maxWidth='none';
      free.style.width='auto';
      el.after(free);
      const missing=free.getBoundingClientRect().width-el.getBoundingClientRect().width;
      free.remove();
      return -missing;
    });
    expect(room).toBeGreaterThanOrEqual(-1);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  }
});

test('Détail et Réimprimer restent séparés dans l’historique',async({page})=>{
  await login(page,'history');
  const actions=page.locator('#tab-history .files-row-actions').first().locator('button');
  await expect(actions).toHaveCount(2);
  const [first,second]=await Promise.all([actions.nth(0).boundingBox(),actions.nth(1).boundingBox()]);
  expect(Math.round(second.x-(first.x+first.width))).toBe(8);
});
