const {test,expect}=require('./fixtures.cjs');
const {login}=require('./helpers.cjs');

/** Simule une impression en cours avec les minimums annoncés par une Kobra S1. */
async function printing(page){
  await page.route('**/imprimante-api/status',async route=>{
    const data=await (await route.fetch()).json();
    Object.assign(data.printer,{job_in_progress:true,job_state:'printing',command_project:'projet-essai',
      print_limits:{target_nozzle_temp:[185,320],target_hotbed_temp:[45,120]}});
    await route.fulfill({json:data});
  });
}

/** Ouvre les commandes courantes et rend la fenêtre. */
async function openControls(page){
  await login(page);
  await page.locator('#controls-open').click();
  return page.locator('#controls-dialog');
}

test('pendant l’impression, chaque réglage part dans sa propre demande',async({page})=>{
  const sent=[];
  await page.route('**/imprimante-api/command',route=>{sent.push(route.request().postDataJSON());return route.fulfill({json:{ok:true,message:'Réglage fictif reçu'}});});
  await printing(page);
  const panel=await openControls(page);
  await panel.getByLabel('Buse',{exact:true}).fill('210');
  await panel.getByLabel('Plateau',{exact:true}).fill('60');
  await panel.getByLabel('Pièce',{exact:true}).fill('40');
  await panel.getByRole('button',{name:'Appliquer les réglages'}).click();
  await page.locator('#confirm-yes').click();
  await expect.poll(()=>sent.length).toBe(3);
  const settings=sent.map(({action,...rest})=>[action,Object.keys(rest).filter(key=>!['printer','request_id','confirmed'].includes(key))]);
  expect(settings).toEqual([
    ['settings',['target_nozzle_temp']],
    ['settings',['target_hotbed_temp']],
    ['settings',['fan_speed_pct']],
  ]);
});

test('pendant l’impression, 0 °C est refusé avant tout envoi avec les limites en clair',async({page})=>{
  const sent=[];
  await page.route('**/imprimante-api/command',route=>{sent.push(route.request().postDataJSON());return route.fulfill({json:{ok:true}});});
  await printing(page);
  const panel=await openControls(page);
  await panel.getByLabel('Plateau',{exact:true}).fill('0');
  await panel.getByRole('button',{name:'Appliquer les réglages'}).click();
  await expect(page.locator('#control-feedback')).toHaveText('Plateau : choisissez entre 45 et 120 °C.');
  await expect(page.locator('#confirm-dialog')).toBeHidden();
  expect(sent).toHaveLength(0);
});

test('un refus du serveur s’affiche avec le nom du réglage et arrête la suite',async({page})=>{
  const sent=[];
  await page.route('**/imprimante-api/command',route=>{sent.push(route.request().postDataJSON());return route.fulfill({status:400,json:{ok:false,message:'Un seul réglage par commande'}});});
  await printing(page);
  const panel=await openControls(page);
  await panel.getByLabel('Buse',{exact:true}).fill('210');
  await panel.getByLabel('Pièce',{exact:true}).fill('40');
  await panel.getByRole('button',{name:'Appliquer les réglages'}).click();
  await page.locator('#confirm-yes').click();
  await expect(page.locator('#control-feedback')).toContainText('Buse · Un seul réglage par commande');
  expect(sent).toHaveLength(1);
  await expect(panel.getByLabel('Pièce',{exact:true})).toHaveValue('40');
});
