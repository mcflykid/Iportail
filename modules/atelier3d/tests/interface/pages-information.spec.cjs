const {test,expect}=require('./fixtures.cjs');
const {login}=require('./helpers.cjs');

// Refonte B, lot 5 (#548) : les quatre pages d’information sont reliées entre elles.
const PAGES=[
  ['about','Confidentialité','Confidentialité'],
  ['conditions','Conditions','Conditions d’utilisation'],
  ['cookies','Cookies','Cookies et stockage local'],
  ['credits','Crédits','Crédits'],
];

test('la barre relie les quatre pages d’information et marque la page ouverte',async({page})=>{
  await login(page,'summary');
  await page.goto('/imprimante-api/ui/about');
  const bar=page.getByRole('navigation',{name:'Informations sur le site'});
  for(const [route,label,heading] of PAGES){
    await bar.getByRole('link',{name:label,exact:true}).click();
    await expect(page).toHaveURL(new RegExp('/imprimante-api/ui/'+route+'$'));
    await expect(page.getByRole('heading',{level:1})).toHaveText(heading);
    await expect(bar.getByRole('link')).toHaveText(PAGES.map(([,name])=>name));
    await expect(bar.locator('[aria-current="page"]')).toHaveText(label);
    await expect(bar.locator('[aria-current]')).toHaveCount(1);
  }
  await page.getByRole('link',{name:'Retour à l’atelier'}).click();
  await expect(page).toHaveURL(/imprimante\.html$/);
});

test('les crédits ouvrent les attributions par des boutons « Ouvrir » nommés',async({page})=>{
  await login(page,'summary');
  await page.goto('/imprimante-api/ui/credits');
  for(const [name,target] of [
    ['Mentions des composants tiers',/\/imprimante-api\/documentation\/notices$/],
    ['Sources et adaptations',/\/imprimante-api\/documentation\/sources$/],
    ['Licence du module',/\/imprimante-api\/documentation\/licence$/],
  ]){
    const open=page.getByRole('link',{name:'Ouvrir '+name,exact:true});
    await expect(open).toHaveAttribute('href',target);
    await expect(open).toHaveText('Ouvrir');
    await expect(open).toHaveClass(/atelier-control/);
    const href = await open.getAttribute('href');
    const response = await page.request.get(new URL(href, page.url()).toString());
    expect(response.ok()).toBe(true);
    expect((await response.text()).length).toBeGreaterThan(100);
  }
  await expect(page.getByRole('link',{name:'Inter',exact:true})).toHaveAttribute('href',/rsms\/inter/);
  await expect(page.getByRole('link',{name:'Segno',exact:true})).toHaveAttribute('href',/segno/);
});

for(const theme of ['light','dark']){
  test(`les pages d’information tiennent sur téléphone en mode ${theme==='dark'?'sombre':'clair'}`,async({page})=>{
    await login(page,'summary');
    await page.evaluate(value=>localStorage.setItem('cloud-page-theme',value),theme);
    await page.setViewportSize({width:375,height:740});
    for(const [route] of PAGES){
      await page.goto('/imprimante-api/ui/'+route);
      await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
      const columns=await page.locator('.information-sections > section, .information-list > li').first()
        .evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
      expect(columns).toBe(1);
    }
  });
}
