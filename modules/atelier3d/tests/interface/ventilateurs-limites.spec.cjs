const {test,expect}=require('./fixtures.cjs');
const {login}=require('./helpers.cjs');

/** Simule une impression en cours, avec ou sans limites de ventilateur annoncées (données fictives). */
async function printing(page,fans){
  await page.route('**/imprimante-api/status',async route=>{
    const data=await (await route.fetch()).json();
    Object.assign(data.printer,{job_in_progress:true,job_state:'printing',command_project:'projet-essai',
      print_limits:{target_nozzle_temp:[185,320],target_hotbed_temp:[45,120],...fans}});
    await route.fulfill({json:data});
  });
}

/** Ouvre les réglages et renvoie la fenêtre. */
async function openControls(page){
  await login(page);
  await page.locator('#controls-open').click();
  return page.locator('#controls-dialog');
}

test('avec limites annoncées, les ventilateurs sont bornés et une valeur hors limites ne part pas',async({page})=>{
  const sent=[];
  await page.route('**/imprimante-api/command',route=>{sent.push(route.request().postDataJSON());return route.fulfill({json:{ok:true,message:'Réglage fictif reçu'}});});
  await printing(page,{fan_speed_pct:[20,80],aux_fan_speed_pct:[0,60],box_fan_level:[10,90]});
  const panel=await openControls(page);
  for(const [label,min,max] of [['Pièce','20','80'],['Auxiliaire','0','60'],['Circulation','10','90']]){
    const input=panel.getByLabel(label,{exact:true});
    await expect(input).toHaveAttribute('min',min);
    await expect(input).toHaveAttribute('max',max);
  }
  await expect(page.locator('#current-part-reading')).toContainText('max 80 %');
  const part=panel.getByLabel('Pièce',{exact:true});
  for(const value of ['90','10']){
    await part.fill(value);
    await panel.getByRole('button',{name:'Appliquer les réglages'}).click();
    expect(await part.evaluate(input=>input.validity.valid)).toBe(false);
    await expect(page.locator('#confirm-dialog')).toBeHidden();
  }
  expect(sent).toHaveLength(0);
  await part.fill('50');
  await panel.getByRole('button',{name:'Appliquer les réglages'}).click();
  await page.locator('#confirm-yes').click();
  await expect.poll(()=>sent.length).toBe(1);
  expect(sent[0]).toMatchObject({action:'settings',fan_speed_pct:'50'});
});

test('sans limite annoncée, les ventilateurs restent entre 0 et 100 %',async({page})=>{
  const sent=[];
  await page.route('**/imprimante-api/command',route=>{sent.push(route.request().postDataJSON());return route.fulfill({json:{ok:true,message:'Réglage fictif reçu'}});});
  await printing(page,{});
  const panel=await openControls(page);
  for(const label of ['Pièce','Auxiliaire','Circulation']){
    const input=panel.getByLabel(label,{exact:true});
    await expect(input).toHaveAttribute('min','0');
    await expect(input).toHaveAttribute('max','100');
  }
  await expect(page.locator('#current-part-reading')).not.toContainText('max');
  const part=panel.getByLabel('Pièce',{exact:true});
  await part.fill('101');
  await panel.getByRole('button',{name:'Appliquer les réglages'}).click();
  expect(await part.evaluate(input=>input.validity.valid)).toBe(false);
  expect(sent).toHaveLength(0);
  await part.fill('100');
  await panel.getByRole('button',{name:'Appliquer les réglages'}).click();
  await page.locator('#confirm-yes').click();
  await expect.poll(()=>sent.length).toBe(1);
  expect(sent[0]).toMatchObject({action:'settings',fan_speed_pct:'100'});
});
