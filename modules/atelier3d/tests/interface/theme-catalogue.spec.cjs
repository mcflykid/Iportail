const {test,expect}=require('./fixtures.cjs');
const {login}=require('./helpers.cjs');

test('le contraste élevé reste indépendant du thème', async ({page}) => {
  await login(page, 'settings');
  await page.locator('#interface-theme').selectOption('dark');
  await page.locator('#interface-contrast').selectOption('high');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-contrast', 'high');
  await expect(root).toHaveAttribute('data-style', 'standard');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#tab-settings .atelier-card').first()).toHaveCSS('border-top-width', '2px');
  await page.reload();
  await expect(root).toHaveAttribute('data-contrast', 'high');
});
async function openSettings(page){
  const settings=page.locator('[data-tab=settings]');
  if(await settings.getAttribute('aria-current')==='page')return;
  if(!(await settings.isVisible())){
    await page.getByRole('button',{name:'Sections'}).click();
    await expect(page.locator('#atelier-tabs')).toHaveAttribute('data-open','true');
    await expect(settings).toBeVisible();
  }
  await settings.click();
}
async function openSection(page,name){
  const target=page.locator(`[data-tab=${name}]`);
  if(!(await target.isVisible())){
    await page.getByRole('button',{name:'Sections'}).click();
    await expect(page.locator('#atelier-tabs')).toHaveAttribute('data-open','true');
    await expect(target).toBeVisible();
  }
  await target.click();
}

test('un seul style : aucun choix de style, le mode sombre se mémorise',async({page})=>{
  await login(page);await openSettings(page);
  await expect(page.locator('#interface-style')).toHaveCount(0);
  await page.locator('#interface-theme').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-style','standard');
  await page.reload();await openSettings(page);
  await expect(page.locator('#interface-theme')).toHaveValue('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
});

for (const previous of ['aurora', 'lab', 'minimal', 'terminal', 'ocean']) {
  test(`un ancien style ${previous} est oublié et le mode sombre est gardé`, async ({page}) => {
    await page.addInitScript(value => {
      if (!sessionStorage.getItem('style-seeded')) {
        localStorage.setItem('cloud-page-style', value);
        sessionStorage.setItem('style-seeded', '1');
      }
      localStorage.setItem('cloud-page-theme', 'dark');
    }, previous);
    await login(page);
    await expect(page.locator('html')).toHaveAttribute('data-style', 'standard');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => localStorage.getItem('cloud-page-style'))).toBeNull();
  });
}
test('le changement de mode conserve le focus et respecte le mouvement réduit',async({page})=>{
  await page.addInitScript(()=>{
    const start=document.startViewTransition?.bind(document);
    window.themeTransitions=0;
    if(start)document.startViewTransition=callback=>{
      window.themeTransitions+=1;
      return start(callback);
    };
  });
  await login(page);await openSettings(page);
  const theme=page.locator('#interface-theme');
  await theme.focus();
  await theme.selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  expect(await page.evaluate(()=>window.themeTransitions)).toBe(1);
  await expect(theme).toBeFocused();
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect.poll(()=>page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
  await theme.selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  expect(await page.evaluate(()=>window.themeTransitions)).toBe(1);
  await expect(theme).toBeFocused();
});

test('le style unique reste utilisable en clair, sombre et sur mobile avec animations réduites',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});await login(page);
  for(const mode of ['light','dark']){
    await openSettings(page);await page.locator('#interface-theme').selectOption(mode);
    await openSection(page,'overview');
    const background=await page.locator('body').evaluate(el=>getComputedStyle(el).backgroundColor);
    expect(background).not.toBe('rgba(0, 0, 0, 0)');
    await expect(page.locator('#printer-model')).toBeVisible();
  }
  await page.setViewportSize({width:360,height:800});
  await openSection(page,'overview');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await openSettings(page);
  await expect(page.locator('#interface-theme')).toBeVisible();
});

test('le mode choisi accompagne aussi la connexion et les pages d’information',async({page})=>{
  await login(page);await openSettings(page);
  await page.locator('#interface-theme').selectOption('dark');
  await page.getByRole('button',{name:'Se déconnecter',exact:true}).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator('html')).toHaveAttribute('data-style','standard');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await expect(page.getByLabel('Identifiant')).toBeVisible();
  await page.goto('/imprimante-api/ui/privacy');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
});

test('les crédits renvoient aux attributions actuelles et suivent la langue choisie',async({page})=>{
  await login(page,'summary');
  await page.evaluate(()=>localStorage.setItem('cloud-page-language','en'));
  await page.goto('/credits');
  await expect(page.getByRole('heading',{name:'Workshop interactions'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Third-party notices'})).toHaveAttribute('href',/\/imprimante-api\/documentation\/notices$/);
  await expect(page.getByRole('link',{name:'Sources and adaptations'})).toHaveAttribute('href',/\/imprimante-api\/documentation\/sources$/);
  await expect(page.getByRole('link',{name:'Module license'})).toHaveAttribute('href',/\/imprimante-api\/documentation\/licence$/);
  await expect(page.getByRole('link',{name:'Parrilla'})).toHaveCount(0);
});
