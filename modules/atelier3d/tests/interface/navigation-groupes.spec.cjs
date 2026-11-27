const {test,expect}=require('./fixtures.cjs');
const {login}=require('./helpers.cjs');

/** Les dix sections restent regroupées en cinq familles et chaque parcours s’ouvre sans débordement. */
test('la navigation regroupe dix sections en cinq groupes et chaque section s’ouvre',async({page})=>{
 await login(page);
 await expect(page.locator('.atelier-nav-group')).toHaveCount(5);
 await expect(page.locator('#atelier-tabs [data-tab]:not([hidden])')).toHaveCount(10);
 for(const key of ['summary','overview','ace','files','upload','camera','history','fleet','statistics','settings']){
  await page.locator(`#atelier-tabs [data-tab=${key}]`).click();
  await expect(page.locator(`#tab-${key}`)).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),key).toBe(true);
 }
});

/** Sur téléphone, le menu Sections ouvre les groupes et une fenêtre garde ses marges. */
test('le menu mobile ouvre les sections et reste sans débordement',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.emulateMedia({reducedMotion:'reduce'});
 await login(page);
 for(const key of ['files','fleet','settings']){
  await page.locator('#section-menu-toggle').click();
  await page.locator(`#atelier-tabs [data-tab=${key}]`).click();
  await expect(page.locator(`#tab-${key}`)).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),key).toBe(true);
 }
 await page.locator('#section-menu-toggle').click();
 await page.locator('#atelier-tabs [data-tab=ace]').click();
 await page.locator('#go-drying').click();
 const form=page.locator('#dry-dialog');
 await expect(form).toBeVisible();
 const [outer,button]=await Promise.all([form.boundingBox(),form.locator('#dry-start').boundingBox()]);
 expect(button.x-outer.x).toBeGreaterThan(8);
 expect(outer.x+outer.width-button.x-button.width).toBeGreaterThan(8);
});

/** Les titres de section (#USIN-35) se distinguent des liens : petits, en capitales, séparés par un trait, inertes. */
test('les titres de section de la colonne ne se confondent pas avec les liens',async({page})=>{
 await page.setViewportSize({width:1366,height:768});
 await login(page,'summary');
 const titres=page.locator('#atelier-tabs .atelier-nav-group:not(:first-child) .atelier-nav-label');
 await expect(titres).toHaveText(['Appareils','Impressions','Suivi','Configuration']);
 // Aucun titre n’est un bouton ou un lien : seuls les dix liens existent pour l’accessibilité.
 await expect(page.locator('#atelier-tabs [data-tab]:not([hidden])')).toHaveCount(10);
 await expect(page.getByRole('button',{name:/^(Appareils|Impressions|Suivi|Configuration)$/})).toHaveCount(0);
 await expect(page.locator('html')).toHaveAttribute('data-style','standard');
 const mesures=await page.evaluate(()=>{
  const lien=getComputedStyle(document.querySelector('#atelier-tabs [data-tab=overview]'));
  return [...document.querySelectorAll('#atelier-tabs .atelier-nav-group:not(:first-child) .atelier-nav-label')].map(titre=>{
   const style=getComputedStyle(titre);
   return {transform:style.textTransform,cursor:style.cursor,trait:style.borderTopWidth,
    plusPetit:parseFloat(style.fontSize)<parseFloat(lien.fontSize),couleurDifferente:style.color!==lien.color};
  });
 });
 for(const m of mesures) expect(m).toEqual({transform:'uppercase',cursor:'default',trait:'1px',plusPetit:true,couleurDifferente:true});
 // Un clic sur un titre ne change pas de section et n’a aucun effet de survol.
 const avant=await page.locator('#atelier-tabs [aria-current=page]').getAttribute('data-tab');
 const fond=()=>titres.first().evaluate(el=>getComputedStyle(el).backgroundColor);
 const fondAvant=await fond();
 await titres.first().hover();
 expect(await fond()).toBe(fondAvant);
 await titres.first().click({force:true});
 await expect(page.locator('#atelier-tabs [aria-current=page]')).toHaveAttribute('data-tab',avant);
 // La colonne tient entièrement dans la fenêtre sans défilement (1366 × 768).
 const depassement=await page.locator('#atelier-tabs').evaluate(nav=>nav.scrollHeight-nav.clientHeight);
 expect(depassement).toBeLessThanOrEqual(1);
 const dernier=await page.locator('#atelier-tabs [data-tab=settings]').boundingBox();
 expect(dernier.y+dernier.height).toBeLessThanOrEqual(768);
});
