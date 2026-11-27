const {test,expect}=require('./fixtures.cjs');
const {login}=require('./helpers.cjs');

/** Remplace les compteurs de l’imprimante par des données fictives. */
async function counters(page,statistics){
  await page.route('**/imprimante-api/status',async route=>{
    const data=await (await route.fetch()).json();
    data.printer.statistics=statistics;
    await route.fulfill({json:data});
  });
  await login(page);
  return page.locator('#details');
}

/** Renvoie la valeur affichée en face d’un intitulé. */
const value=(details,label)=>details.locator('div').filter({has:details.page().locator('dt',{hasText:label})}).locator('dd');

test('une valeur inconnue s’affiche « Inconnu », pas 0',async({page})=>{
  const details=await counters(page,{hours:null,material:null,material_kg:null,print_count:null,print_count_source:null});
  for(const label of ['Temps total','Filament utilisé','Impressions'])
    await expect(value(details,label)).toHaveText('Inconnu');
  await expect(value(details,'Impressions')).not.toHaveAttribute('title',/./);
});

test('des valeurs connues s’affichent avec la source du nombre d’impressions',async({page})=>{
  const details=await counters(page,{hours:0,material:'1250 g',material_kg:1.25,print_count:0,print_count_source:'cloud_summary'});
  await expect(value(details,'Temps total')).toHaveText('0 h');
  await expect(value(details,'Filament utilisé')).toHaveText('1,25 kg');
  await expect(value(details,'Impressions')).toHaveText('0');
  await expect(value(details,'Impressions')).toHaveAttribute('title','D’après le résumé du Cloud');
});

test('le nombre d’impressions lu sur l’imprimante le dit en infobulle',async({page})=>{
  const details=await counters(page,{hours:12.5,material:'2.4 kg',print_count:36,print_count_source:'device_detail'});
  await expect(value(details,'Filament utilisé')).toHaveText('2,4 kg');
  await expect(value(details,'Impressions')).toHaveAttribute('title','D’après le détail de l’imprimante');
});
