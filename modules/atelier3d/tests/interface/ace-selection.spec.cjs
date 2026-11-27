const {test, expect}=require('./fixtures.cjs');
const {login,openSection}=require('./helpers.cjs');

test('le second ACE garde ses bobines et sa cible, puis se replie s’il disparaît', async({page})=>{
  let second=true;
  const orders=[];
  await page.route('**/imprimante-api/status', async route=>{
    const response=await route.fetch(), data=await response.json();
    const first=data.printer.boxes[0];
    data.printer.boxes=second?[first,{...first,box_id:1,index:1,model:'ACE Pro',spools:first.spools.map(s=>({...s,material_type:'PETG',color:[12,34,56,78,90,12]}))}]:[first];
    await route.fulfill({json:data});
  });
  await page.route('**/imprimante-api/command',async route=>{orders.push(route.request().postDataJSON());await route.fulfill({json:{ok:true,message:'Commande fictive acceptée'}});});
  await login(page);
  await page.getByRole('button',{name:'ACE et filaments',exact:true}).click();
  await expect(page.locator('#ace-selector')).toBeVisible();
  await page.locator('#go-spool').click();
  await expect(page.locator('#spool-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  // Un onglet par module (#547) ; les flèches passent d’un onglet à l’autre.
  await expect(page.locator('#ace-selector [role=tab]')).toHaveCount(2);
  await page.locator('#ace-selector [role=tab]').first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#ace-selector [data-box="1"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#ace-selector [data-box="1"]')).toBeFocused();
  await expect(page.locator('#spools .ace-spool-copy .ace-profile-open').first()).toContainText('PETG');
  await expect(page.locator('#spools .ace-spool-row')).toHaveCount(4);

  await page.locator('#go-drying').click();
  await page.locator('#dry-stop').click();
  await page.locator('#confirm-yes').click();
  await expect.poll(()=>orders.length).toBe(1);
  expect(orders[0].box).toBe(1);
  second=false;
  await page.reload();
  await page.getByRole('button',{name:'ACE et filaments',exact:true}).click();
  await expect(page.locator('#ace-selector')).toBeHidden();
  await expect(page.locator('#spools .ace-spool-copy .ace-profile-open').first()).toContainText('PLA');
});

test('les bobines et les commandes ACE restent alignées en mode sombre', async ({page}) => {
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), data = await response.json();
    data.printer.boxes[0].spools[3].spool_loaded = false;
    await route.fulfill({json: data});
  });
  await page.emulateMedia({reducedMotion: 'reduce'});
  await login(page, 'ace');
  await page.locator('html').evaluate(el => el.dataset.theme = 'dark');
  const spools = page.locator('#spools .spool-illustration');
  await expect(spools).toHaveCount(3);
  await expect(spools.first()).toHaveAttribute('aria-hidden', 'true');
  expect((await spools.first().boundingBox()).width).toBeLessThanOrEqual(32);
  await expect(page.locator('#spools .ace-spool-empty')).toHaveCount(1);
  const drying = page.locator('#go-drying'), spool = page.locator('#go-spool');
  const relay = page.locator('.ace-relay-row > div'), relayButton = page.locator('#ace-relay-open');
  for (const width of [1920, 390]) {
    await page.setViewportSize({width, height: 900});
    // Lignes « libellé · valeur · action » (#547) : les actions s’alignent sur le même bord droit.
    const [dryingBox, spoolBox, relayActionBox] = await Promise.all([drying.boundingBox(), spool.boundingBox(), relayButton.boundingBox()]);
    expect(dryingBox.x + dryingBox.width).toBeCloseTo(spoolBox.x + spoolBox.width, 0);
    expect(relayActionBox.x + relayActionBox.width).toBeCloseTo(spoolBox.x + spoolBox.width, 0);
    const relayBox = await relay.boundingBox(), relayAction = await relayButton.boundingBox();
    expect(relayAction.x).toBeGreaterThanOrEqual(relayBox.x + relayBox.width);
    expect(Math.abs(relayBox.y + relayBox.height / 2 - (relayAction.y + relayAction.height / 2))).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await drying.click();
  await expect(page.locator('#drying-state')).toHaveText('Séchage en cours');
  await expect(page.locator('#dry-progress')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drying).toBeFocused();
  await expect(relayButton).toHaveText(/Activer|Désactiver/);
  await openSection(page, 'camera');
  const help = page.locator('[data-context-help="camera"]');
  const header = await help.locator('..').boundingBox();
  const button = await help.boundingBox();
  expect(Math.abs(button.x + button.width / 2 - (header.x + header.width / 2))).toBeLessThanOrEqual(1);
});

test('un emplacement ACE ouvre une fiche de filament sans commande', async ({page}) => {
 await page.route('**/imprimante-api/status', async route => {
  const response = await route.fetch(), json = await response.json();
  Object.assign(json.printer.boxes[0].spools[0], {material_type: 'PLA Glow', rfid: true, filament_profile: 'PLA Glow'});
  await route.fulfill({response, json});
 });
 const commands = [];
 page.on('request', request => {
  if (request.url().endsWith('/imprimante-api/command')) commands.push(request);
 });
 await login(page, 'ace');
 const row = page.locator('#spools .ace-spool-row').first();
 const trigger = row.getByRole('button', {name: /Emplacement 1/});
 await trigger.click();
 const dialog = page.getByRole('dialog', {name: 'Fiche filament', exact: true});
 await expect(dialog).toBeVisible();
 await expect(dialog.locator('#filament-slot-title')).toContainText('Emplacement 1');
 await expect(dialog.locator('#filament-profile-reference')).toHaveText('Valeurs du fabricant pour PLA Glow');
 await expect(dialog.getByRole('link', {name: 'Fiche technique du fabricant (PDF)'}))
  .toHaveAttribute('href', 'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PLA_Glow_V3.0.pdf?v=1758527363');
 await page.keyboard.press('Escape');
 await expect(trigger).toBeFocused();
 expect(commands).toHaveLength(0);
});

test('les trois premières fiches ACE ouvrent leurs variantes communautaires', async ({page}) => {
 await page.route('**/imprimante-api/status', async route => {
  const response = await route.fetch(), json = await response.json();
  const profiles = ['PLA Basic', 'PLA Basic', 'PLA Marble'];
  const colors = [[33, 39, 33], [146, 121, 104], [239, 240, 241]];
  profiles.forEach((profile, index) => Object.assign(json.printer.boxes[0].spools[index], {
   material_type: profile, rfid: true, filament_profile: profile, color: colors[index],
  }));
  await route.fulfill({response, json});
 });
 await login(page, 'ace');
 const dialog = page.getByRole('dialog', {name: 'Fiche filament', exact: true});
 for (let slot = 1; slot <= 3; slot++) {
  await page.locator('#spools').getByRole('button', {name: new RegExp('Emplacement ' + slot)}).click();
  await expect(dialog.getByRole('link', {name: '3D Filament Profiles', exact: true}))
   .toHaveAttribute('href', 'https://3dfilamentprofiles.com/filament/details/' + [560, 2830, 15191][slot - 1]);
  await expect(dialog.locator('#filament-profile-facts')).toContainText(slot === 3 ? 'Marble' : 'Basic');
  await page.keyboard.press('Escape');
 }
});

test('toutes les fiches filament ont les mêmes lignes, une valeur inconnue le dit (#624)', async ({page}) => {
 await login(page, 'ace');
 const profile = page.getByRole('dialog', {name: 'Fiche filament', exact: true});
 const labels = async () => profile.locator('#filament-profile-facts dt, #filament-profile-drying dt, #filament-profile-properties dt').allTextContents();
 const catalogue = page.getByRole('dialog', {name: 'Catalogue Anycubic'});
 const open = async (search, name) => {
  if (!await catalogue.isVisible()) await page.getByRole('button', {name: 'Catalogue Anycubic'}).click();
  await catalogue.getByLabel('Rechercher un filament').fill(search);
  await catalogue.getByRole('button', {name}).click();
 };
 await open('AHPLBW-107', /PLA Basic · White · AHPLBW-107/);
 const basic = await labels();
 expect(basic).not.toContain('Masse de la bobine vide');
 // La PLA Basic est complète, sauf le matériau de la buse que le fabricant ne précise pas.
 await expect(profile.locator('[data-missing] dt')).toHaveText(['Matériau de la buse']);
 await page.keyboard.press('Escape');
 await open('AHLSMW-101', /PLA Marble · Marble White · AHLSMW-101/);
 const marble = await labels();
 expect(marble).not.toContain('Masse de la bobine vide');
 // La PLA Marble garde les huit lignes de propriétés, comme la PLA Basic.
 for (const label of ['Matériau de la buse', 'Température de transition vitreuse', 'Résistance au choc Izod'])
  expect(marble).toContain(label);
 expect(basic.filter(label => !['SKU fabricant', 'Masse nominale', 'Couleur du filament', 'Matériau'].includes(label)))
  .toEqual(marble.filter(label => !['SKU fabricant', 'Masse nominale', 'Couleur du filament', 'Matériau'].includes(label)));
 await expect(profile.locator('#filament-profile-properties > div')).toHaveCount(8);
 // Valeurs de la fiche technique PLA Marble v3.0.
 // Vitesse d'impression : « Printing Speed 50-250 » (fiche technique v3.0, page 2), et non 40–250 (#657).
 await expect(profile.locator('#filament-profile-facts > div').filter({hasText: 'Vitesse d’impression'})).toContainText('50–250 mm/s');
 await expect(profile.locator('#filament-profile-properties')).toContainText('58,2 °C');
 await expect(profile.locator('#filament-profile-properties')).toContainText('45 ± 3 MPa');
 await expect(profile.locator('#filament-profile-properties')).toContainText('25 ± 3 kJ/m²');
 await expect(profile.locator('[data-missing] dt')).toHaveText(['Matériau de la buse']);
 await expect(profile.locator('#filament-profile-facts > div').filter({hasText: 'Matériau de la buse'}))
  .toContainText('Non publié par le fabricant');
 await expect(profile.locator('#filament-profile-facts')).not.toContainText('NaN');
});

// Valeurs « typiques » des fiches techniques Anycubic v3.0, orientation X-Y.
const unpublishedProperty = 'Non publié par le fabricant';
const datasheetCases = {
 'PLA Glow, PETG, ABS et TPU 95A': [
  ['PLA Glow', {'transition vitreuse': '56 °C', 'fusion': '162 °C', 'Vicat': '55,1 °C', 'sous charge': '53 °C',
   'traction': '49 ± 3 MPa', 'Allongement': '8,9 ± 1,3 %', 'flexion': '79 ± 3 MPa', 'Izod': '18,77 ± 1,23 kJ/m²'}],
  ['PETG', {'transition vitreuse': '74,1 °C', 'fusion': 'Non publié par le fabricant', 'Vicat': '72 °C', 'traction': '52 ± 1 MPa', 'Izod': '45 ± 2 kJ/m²'}],
  ['ABS', {'transition vitreuse': '105 °C', 'sous charge': '85 °C', 'traction': '34 MPa', 'Allongement': '11 %', 'flexion': '63 MPa', 'Izod': '40 kJ/m²'}],
  ['TPU 95A', {'fusion': '145,1 °C', 'transition vitreuse': 'Non publié par le fabricant', 'Allongement': '697 %', 'flexion': '4,26 MPa', 'Izod': 'Non publié par le fabricant'}],
 ],
 'PLA+, PLA High Speed et PLA Matte': [
  ['PLA+', {'transition vitreuse': '54,2 °C', 'fusion': '162 °C', 'Vicat': '52 °C', 'sous charge (0,45 MPa)': '50 °C',
   'traction': '45 ± 5 MPa', 'Allongement': '12 ± 1 %', 'flexion': '82 ± 8 MPa', 'Izod': '28 ± 1 kJ/m²'},
   'https://cdn.shopify.com/s/files/1/0698/1235/5357/files/ANYCUBIC_TDS_PLA__V3.0.pdf?v=1757589534'],
  ['PLA High Speed', {'transition vitreuse': '55,1 °C', 'fusion': '157 °C', 'Vicat': '54,1 °C', 'sous charge (0,45 MPa)': '52 °C',
   'traction': '45 ± 5 MPa', 'Allongement': '9 ± 1 %', 'flexion': '82 ± 8 MPa', 'Izod': '21 ± 1 kJ/m²'},
   'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PLA_HS_V3.0_f6a755c1-ca60-48f9-8707-c805ceaf62d8.pdf?v=1795144677'],
  ['PLA Matte', {'transition vitreuse': '64 °C', 'fusion': '162,6 °C', 'Vicat': '62,7 °C', 'sous charge (0,45 MPa)': '57,4 °C',
   'traction': '23 ± 2 MPa', 'Allongement': '28 ± 3 %', 'flexion': '40 ± 1 MPa', 'Izod': '24 ± 0,18 kJ/m²'},
   'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PLA_Matte_V3.0.pdf?v=1758527075'],
 ],
 'Autres gammes PLA': [
  ['PLA Silk', {'transition vitreuse': '55,6 °C', 'fusion': '164 °C', 'Vicat': '54 °C', 'sous charge (0,45 MPa)': '53 °C',
   'traction': '37 ± 4 MPa', 'Allongement': '28 ± 5 %', 'flexion': '66 ± 4 MPa', 'Izod': '20 ± 2 kJ/m²'},
   'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PLA_silk_V3.0.pdf?v=1758526566'],
  ['PLA Silk Dual/Tri-Color', {'transition vitreuse': unpublishedProperty, 'fusion': '164 °C', 'Vicat': '54 °C', 'sous charge (0,45 MPa)': '53 °C',
   'traction': '37 ± 4 MPa', 'Allongement': '28 ± 5 %', 'flexion': '66 ± 4 MPa', 'Izod': '20 ± 2 kJ/m²'},
   'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PLA_silk_V3.0.pdf?v=1758526566'],
  ['PLA Galaxy', {'transition vitreuse': '58 °C', 'fusion': '156 °C', 'Vicat': '56 °C', 'sous charge (0,45 MPa)': '53 °C',
   'traction': '55 ± 4 MPa', 'Allongement': '12 ± 4 %', 'flexion': '95 ± 2 MPa', 'Izod': '25 ± 3 kJ/m²'},
   'https://cdn.shopify.com/s/files/1/0983/5354/5535/files/ANYCUBIC_TDS_PLA_Galaxy__V3.0.pdf?v=1794389581'],
  ['PLA Metal', {'transition vitreuse': unpublishedProperty, 'fusion': '160 °C', 'Vicat': '67 °C', 'sous charge (0,45 MPa)': '58 °C',
   'traction': '46 ± 1,5 MPa', 'Allongement': '15,5 ± 1,4 %', 'flexion': '75 ± 2 MPa', 'Izod': '25 ± 2 kJ/m²'},
   'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PLA_Metal_V3.0_3.pdf?v=1795144968'],
 ],
 'PLA-CF, PLA Translucent, PETG-CF et TPU 68D': [
  ['PLA-CF', {'transition vitreuse': unpublishedProperty, 'fusion': '165 °C', 'Vicat': '69 °C', 'sous charge (0,45 MPa)': '60 °C',
   'traction': '44 ± 3 MPa', 'Allongement': '10,5 ± 1,5 %', 'flexion': '74 ± 5 MPa', 'Izod': '25 ± 2 kJ/m²'},
   'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PLA-CF_V3.0.pdf?v=1773826087'],
  ['PLA Translucent', {'transition vitreuse': unpublishedProperty, 'fusion': '165 °C', 'Vicat': '63 °C', 'sous charge (0,45 MPa)': '54 °C',
   'traction': '49 ± 2 MPa', 'Allongement': '9 ± 1,5 %', 'flexion': '83 ± 3 MPa', 'Izod': '25 ± 1 kJ/m²'},
   'https://cdn.shopify.com/s/files/1/0983/5354/5535/files/ANYCUBIC_TDS_PLA_Translucent_V3.0.pdf?v=1787795748'],
  ['PETG-CF', {'transition vitreuse': unpublishedProperty, 'fusion': '221 °C', 'Vicat': '74 °C', 'sous charge (0,45 MPa)': '67 °C',
   'traction': '54 ± 2 MPa', 'Allongement': '12 ± 1 %', 'flexion': '88 ± 2 MPa', 'Izod': '60 ± 4 kJ/m²'},
   'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PETG-CF_V3.0.pdf?v=1773715720'],
  ['TPU 68D', {'transition vitreuse': unpublishedProperty, 'fusion': '183 °C', 'Vicat': unpublishedProperty, 'sous charge (0,45 MPa)': unpublishedProperty,
   'traction': '23,5 ± 0,5 MPa', 'Allongement': '650 ± 20 %', 'flexion': unpublishedProperty, 'Izod': '132 ± 4 kJ/m²'},
   'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_TPU_for_ACE_V3.0_2.pdf?v=1780294462'],
 ],
 'PA6-CF, PET-CF, PVA et PC': [
  ['PA6-CF', {'transition vitreuse': unpublishedProperty, 'fusion': unpublishedProperty, 'Vicat': '220 °C', 'sous charge (0,45 MPa)': '215 °C',
   'traction': '112 ± 5 MPa', 'Allongement': '3 ± 0,5 %', 'flexion': '165 ± 5 MPa', 'Izod': '26 ± 1,5 kJ/m²'},
   'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PA6-CF_V3.0.pdf?v=1785920630',
   'Éprouvettes recuites à 100 °C pendant 16 h. Les valeurs mécaniques sont mesurées à l’état sec.'],
  ['PET-CF', {'transition vitreuse': unpublishedProperty, 'fusion': unpublishedProperty, 'Vicat': '231 °C', 'sous charge (0,45 MPa)': '188 °C',
   'traction': '115 ± 3 MPa', 'Allongement': '5 ± 2 %', 'flexion': '188 ± 5 MPa', 'Izod': '35 ± 3 kJ/m²'},
   'https://cdn.shopify.com/s/files/1/0983/5354/5535/files/TDS.pdf?v=1785402913',
   'Éprouvettes recuites à 100 °C pendant 8 h.'],
  ['PVA', {},
   'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PVA_V3.0.pdf?v=1795144399'],
  ['PC', {'transition vitreuse': unpublishedProperty, 'fusion': '230 °C', 'Vicat': '122 °C', 'sous charge (0,45 MPa)': '110 °C',
   'traction': '65 ± 6 MPa', 'Allongement': '9 ± 4 %', 'flexion': '105 ± 10 MPa', 'Izod': '30 ± 12 kJ/m²'},
   'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PC__V3.0.pdf?v=1762426947'],
 ],
};

async function loadFilamentProfiles(page, profiles) {
 await page.route('**/imprimante-api/status', async route => {
  const response = await route.fetch(), json = await response.json();
  profiles.forEach((profile, index) => Object.assign(json.printer.boxes[0].spools[index], {
   material_type: profile, rfid: true, filament_profile: profile, color: [200, 200, 200],
  }));
  await route.fulfill({response, json});
 });
}

for (const [group, expected] of Object.entries(datasheetCases)) {
 test(`les propriétés des fiches techniques v3.0 indiquent les valeurs publiées et l’orientation X-Y pour ${group} (#657)`, async ({page}) => {
  await loadFilamentProfiles(page, expected.map(([profile]) => profile));
  await login(page, 'ace');
  const dialog = page.getByRole('dialog', {name: 'Fiche filament', exact: true});
  const properties = dialog.locator('#filament-profile-properties');
  const line = label => properties.locator('> div').filter({hasText: label});
  for (const [index, [name, values, datasheet, condition]] of expected.entries()) {
   await page.locator('#spools').getByRole('button', {name: new RegExp('Emplacement ' + (index + 1))}).click();
   await expect(dialog.locator('#filament-profile-reference')).toHaveText('Valeurs du fabricant pour ' + name);
   await expect(properties.locator('> div')).toHaveCount(8);
   for (const [label, text] of Object.entries(values)) await expect(line(label).locator('dd')).toHaveText(text);
   if (name === 'PVA') await expect(properties.locator('dd')).toHaveText(Array(8).fill(unpublishedProperty));
   if (datasheet) {
    const link = dialog.getByRole('link', {name: 'Fiche technique du fabricant (PDF)'});
    await expect(link).toHaveAttribute('href', datasheet);
   }
   await expect(properties).not.toContainText('NaN');
   const orientation = dialog.locator('.filament-band-note');
   await expect(orientation).toBeVisible();
   const orientationText = 'Résistances mesurées sur des pièces imprimées à plat (orientation X-Y).';
   await expect(orientation).toHaveText(condition ? orientationText + ' ' + condition : orientationText);
   await page.keyboard.press('Escape');
  }
 });
}

const translatedConditions = {
 en: {
  'PA6-CF': 'Test specimens annealed at 100 °C for 16 h. Mechanical properties were measured in the dry state.',
  'PET-CF': 'Test specimens annealed at 100 °C for 8 h.',
 },
 es: {
  'PA6-CF': 'Probetas recocidas a 100 °C durante 16 h. Las propiedades mecánicas se midieron en estado seco.',
  'PET-CF': 'Probetas recocidas a 100 °C durante 8 h.',
 },
 de: {
  'PA6-CF': 'Probekörper 16 h lang bei 100 °C getempert. Die mechanischen Eigenschaften wurden im trockenen Zustand gemessen.',
  'PET-CF': 'Probekörper 8 h lang bei 100 °C getempert.',
 },
 it: {
  'PA6-CF': 'Provini ricotti a 100 °C per 16 h. Le proprietà meccaniche sono state misurate allo stato secco.',
  'PET-CF': 'Provini ricotti a 100 °C per 8 h.',
 },
};

for (const [language, conditions] of Object.entries(translatedConditions)) {
 test(`les fiches PA6-CF et PET-CF affichent les conditions de mesure (${language}, #657)`, async ({page}) => {
  await page.addInitScript(language => {
   if (location.pathname === '/imprimante.html') localStorage.setItem('cloud-page-language', language);
  }, language);
  await loadFilamentProfiles(page, Object.keys(conditions));
  await login(page, 'ace');
  await expect(page.locator('html')).toHaveAttribute('lang', language);

  const dialog = page.locator('#filament-profile-dialog');
  const note = dialog.locator('.filament-band-note');
  for (const [profile, condition] of Object.entries(conditions)) {
   await page.locator('#spools').getByRole('button', {name: profile}).click();
   await expect(dialog.locator('#filament-profile-reference')).toContainText(profile);
   await expect(note).toBeVisible();
   await expect(note).toContainText(condition);
   await page.keyboard.press('Escape');
  }
 });
}

test('le catalogue retrouve une fiche par SKU sans sélectionner de bobine', async ({page}) => {
 await login(page, 'ace');
 await page.getByRole('button', {name:'Catalogue Anycubic'}).click();
 const catalogue = page.getByRole('dialog', {name:'Catalogue Anycubic'});
 await catalogue.getByLabel('Rechercher un filament').fill('HASBK-103');
 await expect(catalogue.locator('#filament-catalogue-list button')).toHaveCount(0);
 await catalogue.getByLabel('Rechercher un filament').fill('AHLSMW-101');
 await catalogue.getByRole('button', {name:/PLA Marble · Marble White · AHLSMW-101/}).click();
 const profile = page.getByRole('dialog', {name:'Fiche filament', exact:true});
 await expect(profile.locator('#filament-profile-facts')).toContainText('AHLSMW-101');
 await expect(profile.getByRole('link', {name:'3D Filament Profiles', exact:true}))
   .toHaveAttribute('href', 'https://3dfilamentprofiles.com/filament/details/15191');
 await expect(profile.locator('#filament-profile-reading')).toBeHidden();
 await page.keyboard.press('Escape');
 await catalogue.getByLabel('Rechercher un filament').fill('AHPLBW-107');
 await catalogue.getByRole('button', {name:/PLA Basic · White · AHPLBW-107/}).click();
 await expect(profile.locator('#filament-profile-facts .filament-swatch')).toHaveAccessibleDescription('#EFF0F1');
 await expect(profile.locator('#filament-profile-properties')).toContainText('48 ± 5 MPa');
 // Valeurs de la fiche technique PLA v3.0.
 await expect(profile.locator('#filament-profile-properties')).toContainText('61,2 °C');
 await expect(profile.locator('#filament-profile-properties')).toContainText('22 ± 1 kJ/m²');
 await expect(profile.getByRole('link', {name:'Fiche fabricant'}))
  .toHaveAttribute('href', 'https://store.anycubic.com/products/pla-filament?variant=43845685149858');
 await page.keyboard.press('Escape');
 await catalogue.getByLabel('Rechercher un filament').fill('AHPLTE-107');
 await catalogue.getByRole('button', {name:/PLA Basic · Texture Red · AHPLTE-107/}).click();
 await expect(profile.locator('#filament-profile-facts .filament-swatch')).toHaveAccessibleDescription('#EF3340');
});

test('le premier Tab dans le catalogue mène de Fermer à la recherche', async ({page}) => {
 await login(page, 'ace');
 await page.getByRole('button', {name: 'Catalogue Anycubic'}).click();
 const catalogue = page.getByRole('dialog', {name: 'Catalogue Anycubic'});
 await expect(catalogue.getByRole('button', {name: 'Fermer'})).toBeFocused();
 await page.keyboard.press('Tab');
 await expect(catalogue.getByRole('searchbox', {name: 'Rechercher un filament'})).toBeFocused();
});

test('le catalogue s’élargit et aligne ses commandes sur ordinateur', async ({page}) => {
 await page.emulateMedia({reducedMotion: 'reduce'});
 await login(page, 'ace');
 await page.getByRole('button', {name: 'Catalogue Anycubic'}).click();
 const catalogue = page.getByRole('dialog', {name: 'Catalogue Anycubic'});
 const search = catalogue.getByRole('searchbox', {name: 'Rechercher un filament'});
 const close = catalogue.getByRole('button', {name: 'Fermer'});
 const exportButton = catalogue.getByRole('button', {name: 'Exporter les fiches personnelles'});
 const restore = catalogue.getByLabel('Restaurer les fiches personnelles');
 for (const width of [1280, 1440, 360]) {
  await page.setViewportSize({width, height: 780});
  const bounds = await catalogue.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
  for (const container of [catalogue, catalogue.locator('.atelier-card-body')]) {
   expect(await container.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  }
  for (const control of [search, close, exportButton, restore]) {
   await expect(control).toBeInViewport({ratio: 1});
  }
  if (width >= 1280) {
   expect(bounds.width).toBeGreaterThanOrEqual(900);
   for (const [left, right] of [[search, close], [exportButton, restore]]) {
    const a = await left.boundingBox();
    const b = await right.boundingBox();
    expect(a.x + a.width).toBeLessThanOrEqual(b.x);
    expect(Math.abs(a.y + a.height / 2 - (b.y + b.height / 2))).toBeLessThanOrEqual(1);
   }
  }
 }
 await close.click();
 await expect(catalogue).toBeHidden();
});

test('la fiche filament s’élargit sur ordinateur et reste lisible sur écran étroit', async ({page}) => {
 await login(page, 'ace');
 await page.getByRole('button', {name: 'Catalogue Anycubic'}).click();
 const catalogue = page.getByRole('dialog', {name: 'Catalogue Anycubic'});
 await catalogue.getByLabel('Rechercher un filament').fill('AHPLBW-107');
 await catalogue.getByRole('button', {name: /PLA Basic · White · AHPLBW-107/}).click();
 const profile = page.getByRole('dialog', {name: 'Fiche filament', exact: true});
 for (const [width, height] of [[1280, 768], [1440, 900], [360, 780]]) {
  await page.setViewportSize({width, height});
  const bounds = await profile.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
  if (width >= 1280) expect(bounds.width).toBeGreaterThanOrEqual(900);

  const body = profile.locator('.filament-profile-body');
  const overflow = await body.evaluate(el => ({
   horizontal: el.scrollWidth - el.clientWidth,
   vertical: el.scrollHeight - el.clientHeight,
  }));
  expect(overflow.horizontal).toBe(0);
  if (width >= 1280) expect(overflow.vertical).toBe(0);

  const note = body.locator('.filament-band-note');
  await note.scrollIntoViewIfNeeded();
  await expect(note).toBeInViewport({ratio: 1});
  await expect(profile.getByRole('link', {name: 'Fiche fabricant'})).toBeInViewport({ratio: 1});
 }
 await profile.getByRole('button', {name: 'Fermer'}).click();
 await expect(profile).toBeHidden();
});

test('un emplacement inconnu propose uniquement la création et retrouve sa fiche après rechargement', async ({page}) => {
 let color;
 await page.route('**/imprimante-api/status', async route => {
  const response = await route.fetch(), json = await response.json();
  Object.assign(json.printer.boxes[0].spools[0], {material_type: 'PLA Marble', rfid: true});
  if (color) json.printer.boxes[0].spools[0].color = color;
  await route.fulfill({response, json});
 });
 await login(page, 'ace');
 const trigger = page.locator('#spools .ace-profile-open').first();
 const create = page.getByRole('dialog', {name: 'Créer sa fiche filament'});
 const profile = page.getByRole('dialog', {name: 'Fiche filament', exact: true});
 await trigger.click();
 await expect(create).toBeVisible();
 await expect(profile).toBeHidden();
 await page.keyboard.press('Escape');
 await page.locator('#spools .ace-spool-row').first().getByRole('button', {name:'Voir', exact:true}).click();
 await page.locator('#spool-dialog').getByRole('button', {name:'Créer sa fiche filament'}).click();
 await expect(create).toBeVisible();
 await expect(create.getByRole('link', {name: 'Tutoriel : rédiger une fiche filament'})).toBeVisible();
 const input = create.getByLabel('Importer une fiche JSON');
 const fixture = {name: 'Mon PLA fictif', url: 'https://example.com/pla', density: 1.24, drying: [45, 50]};
 const importFile = data => input.setInputFiles({name: 'pla.json', mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(data))});
 await importFile({...fixture, url: 'http://example.com/pla'});
 await expect(create.getByRole('status')).toContainText('Import impossible');
 await importFile(fixture);
 await expect(profile).toBeVisible();
 await expect(profile.getByText('Masse de la bobine vide', {exact: true})).toHaveCount(0);
 await expect(profile.locator('#filament-profile-facts')).toContainText('1,24 g/cm³');
 await expect(profile.getByRole('link', {name: 'Fiche technique du fabricant (PDF)'})).toBeHidden();
 // Même présentation pour toutes les fiches : la ligne reste et dit qu'elle n'est pas renseignée (#624).
 await expect(profile.locator('#filament-profile-facts > div').filter({hasText: 'Plateau'}))
  .toContainText('Non renseigné dans cette fiche');
 await expect(profile.locator('#filament-profile-properties > div')).toHaveCount(8);
 // La température de séchage rejoint sa durée dans la bande Séchage.
 await expect(profile.locator('#filament-profile-drying')).toContainText('45–50 °C');
 await page.reload();
 await openSection(page, 'ace');
 await trigger.click();
 await expect(profile.getByRole('link', {name: 'Source de la fiche'})).toHaveAttribute('href', fixture.url);
 await expect(profile.locator('#filament-profile-drying')).toContainText('45–50 °C');
 color = [1, 2, 3];
 await page.reload();
 await openSection(page, 'ace');
 await trigger.click();
 await expect(create).toBeVisible();
 await expect(profile).toBeHidden();
});

test('le conseil de séchage préremplit le formulaire sans démarrer le module', async ({page}) => {
  const orders = [];
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), data = await response.json();
    const box = data.printer.boxes[0];
    data.drying_advice = {[box.box_id]: {humidity:48, material:'PETG', temperature:55, hours:6}};
    await route.fulfill({response, json:data});
  });
  await page.route('**/imprimante-api/command', route => {
    orders.push(route.request().postDataJSON());
    return route.abort();
  });
  await login(page, 'ace');
  const advice = page.locator('#ace-drying-advice');
  await expect(advice).toContainText(/48.*PETG/);
  await expect(advice.getByRole('button', {name:'Préparer PETG · 55 °C · 6 h'})).toBeVisible();
  await advice.getByRole('button', {name:/^Préparer PETG/}).click();
  await expect(page.locator('#dry-form [name=temperature]')).toHaveValue('55');
  await expect(page.locator('#dry-form [name=hours]')).toHaveValue('6');
  expect(orders).toHaveLength(0);
  await page.keyboard.press('Escape');
  await advice.getByRole('button', {name:'Masquer 24 h'}).click();
  await page.reload();
  await openSection(page, 'ace');
  await expect(advice).toBeHidden();
});

test('les mesures ACE distinguent un zéro périmé et l’absence de relevé', async ({page}) => {
  await page.route(/\/imprimante-api\/status(?:\?|$)/, async route => {
    const response = await route.fetch();
    const json = await response.json();
    if (json.printer?.boxes?.length) {
      Object.assign(json.printer.boxes[0], {
        humidity: 0, temperature: null,
        measurement_freshness: {
          humidity: {state: 'stale', age_s: 125, source: 'mqtt'},
          temperature: {state: 'missing'},
        },
      });
    }
    await route.fulfill({response, json});
  });
  await login(page, 'ace');
  await expect(page.locator('#ace-stats')).toContainText('0 % · MQTT · 125 s · Périmé');
  await expect(page.locator('#ace-stats')).toContainText('Non relevé');
});

test('le catalogue restaure un export de fiches et conserve son contenu au téléchargement', async ({page}) => {
  await login(page, 'ace');
  await page.getByRole('button', {name:'Catalogue Anycubic'}).click();
  const fixture = {profiles:[{name:'PLA de démonstration',url:'https://example.com/pla'}],assignments:[]};
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#filament-profile-restore').setInputFiles({
    name:'fiches.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(fixture)),
  });
  await expect(page.locator('#filament-profile-transfer-state')).toHaveText('Fiches personnelles restaurées');
  const pending = page.waitForEvent('download');
  await page.locator('#filament-profile-export').click();
  const file = await pending;
  const bytes = require('node:fs').readFileSync(await file.path());
  expect(JSON.parse(bytes)).toEqual(fixture);
});

test('la page ACE tient sur un portable, en tableau compact, et garde l’emplacement d’un module à l’autre', async ({page}) => {
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), data = await response.json();
    const first = data.printer.boxes[0];
    first.spools[3].spool_loaded = false;
    data.printer.boxes = [first, {...first, box_id:1, index:1, model:'ACE Pro', drying:{is_drying:false}, spools:first.spools.map(s => ({...s, spool_loaded:true}))}];
    await route.fulfill({json: data});
  });
  await page.setViewportSize({width:1366, height:768});
  await login(page, 'ace');
  // Maquette validée (#547) : la page tient sur un écran de portable, en clair comme en sombre.
  for (const theme of ['light', 'dark']) {
    await page.locator('html').evaluate((el, value) => { el.dataset.theme = value; }, theme);
    expect(await page.evaluate(() => document.scrollingElement.scrollHeight <= innerHeight)).toBe(true);
  }
  await expect(page.locator('#ace-selector [aria-selected="true"]')).toContainText('ACE 1 · ACE 2 Pro');
  await expect(page.locator('#ace-selector [aria-selected="true"] .atelier-status')).toHaveText('Séchage');
  const engaged = page.locator('#spools .ace-spool-row[data-engaged="true"]');
  await expect(engaged).toHaveCount(1);
  await expect(engaged.locator('.engaged-spool')).toHaveText('engagée');
  const empty = page.locator('#spools .ace-spool-row').last();
  await expect(empty.locator('.ace-spool-copy')).toHaveText('Vide');
  await expect(empty.locator('> button')).toHaveText('Configurer');
  await expect(page.locator('#ace-loaded-count')).toHaveText('3 sur 4');
  await expect(page.locator('#ace-slot-memory')).toBeHidden();

  const dialog = page.locator('#spool-dialog');
  await page.locator('#go-spool').click();
  await dialog.getByRole('radio').nth(2).check();
  await page.keyboard.press('Escape');
  await expect(page.locator('#ace-slot-memory')).toHaveText('Emplacement 3 gardé en passant d’un module à l’autre');
  await page.locator('#ace-selector [data-box="1"]').click();
  await expect(page.locator('#ace-model')).toHaveText('ACE Pro');
  await page.locator('#go-spool').click();
  await expect(dialog.getByRole('radio').nth(2)).toBeChecked();
});

test('chaque onglet ACE est relié aux panneaux du module choisi (#630)', async({page})=>{
  let second=true;
  await page.route('**/imprimante-api/status', async route=>{
    const response=await route.fetch(), data=await response.json();
    const first=data.printer.boxes[0];
    data.printer.boxes=second?[first,{...first,box_id:1,index:1,model:'ACE Pro'}]:[first];
    await route.fulfill({json:data});
  });
  await login(page);
  await page.getByRole('button',{name:'ACE et filaments',exact:true}).click();
  const tabs=page.locator('#ace-selector [role=tab]');
  await expect(tabs).toHaveCount(2);
  const panels=['#ace-module-card','#ace-filament-card'];
  for(const tab of await tabs.all()){
    await expect(tab).toHaveAttribute('id',/^ace-tab-/);
    expect((await tab.getAttribute('aria-controls')).split(' ')).toEqual(panels.map(id=>id.slice(1)));
  }
  const check=async(box)=>{
    const id=await page.locator(`#ace-selector [data-box="${box}"]`).getAttribute('id');
    for(const [panel,heading] of [[panels[0],'ace-model'],[panels[1],'ace-filament-title']]){
      await expect(page.locator(panel)).toHaveAttribute('role','tabpanel');
      await expect(page.locator(panel)).toHaveAttribute('aria-labelledby',`${id} ${heading}`);
    }
  };
  await check(0);
  await page.locator('#ace-selector [data-box="1"]').click();
  await expect(page.locator('#ace-selector [data-box="1"]')).toHaveAttribute('aria-selected','true');
  await check(1);
  await expect(page.getByRole('tabpanel',{name:/ACE 2 · ACE Pro.*Bobines/})).toBeVisible();
  // Un seul module : pas d’onglets, les cartes reprennent leur titre seul.
  second=false;
  await page.reload();
  await page.getByRole('button',{name:'ACE et filaments',exact:true}).click();
  await expect(page.locator('#ace-selector')).toBeHidden();
  await expect(page.getByRole('tabpanel')).toHaveCount(0);
  await expect(page.locator('#ace-module-card')).toHaveAttribute('aria-labelledby','ace-model');
  await expect(page.locator('#ace-filament-card')).toHaveAttribute('aria-labelledby','ace-filament-title');
});

async function openAceWithIdentificationExamples(page) {
  await page.route('**/imprimante-api/status', async route => {
    const response = await route.fetch(), data = await response.json();
    const cases = [[true, 'exact'], [true, 'unknown'], [false, 'exact'], [null, null]];
    data.printer.boxes[0].spools.forEach((spool, index) => {
      const [rfid, recognition] = cases[index];
      Object.assign(spool, {rfid, filament_recognition: recognition});
    });
    await route.fulfill({response, json: data});
  });
  await page.setViewportSize({width: 1440, height: 900});
  await page.emulateMedia({reducedMotion: 'reduce'});
  await login(page, 'ace');
  await expect(page.locator('#spools article')).toHaveCount(4);
}

test('les cartes ACE et Bobines ont la même hauteur et les lignes restent lisibles sans en-tête', async ({page}) => {
  await openAceWithIdentificationExamples(page);
  for (const theme of ['light', 'dark']) {
    await page.locator('html').evaluate((el, value) => { el.dataset.theme = value; }, theme);
    const module = await page.locator('#ace-module-card').boundingBox();
    const spools = await page.locator('#ace-filament-card').boundingBox();
    expect(spools.x).toBeGreaterThanOrEqual(module.x + module.width);
    expect(spools.y).toBeCloseTo(module.y, 0);
    expect(spools.height).toBeCloseTo(module.height, 0);
  }
  await expect(page.locator('#spools').getByText('Identification', {exact: true})).toBeHidden();
  const row = page.getByRole('article', {name: 'Emplacement 1', exact: true});
  await expect(row.getByRole('group', {name: 'Filament', exact: true})).toBeVisible();
  await expect(row.getByRole('group', {name: 'Identification', exact: true})).toBeVisible();
  await expect(row.getByRole('group', {name: 'Reste', exact: true})).toBeVisible();
});

test('les étiquettes RFID et SKU indiquent séparément les quatre combinaisons', async ({page}) => {
  await openAceWithIdentificationExamples(page);
  const states = [[true, true], [true, false], [false, true], [false, false]];
  for (const theme of ['light', 'dark']) {
    await page.locator('html').evaluate((el, value) => { el.dataset.theme = value; }, theme);
    for (const [index, flags] of states.entries()) {
      const row = page.locator('#spools article').nth(index);
      for (const [column, kind] of ['RFID', 'SKU'].entries()) {
        const present = flags[column];
        const status = kind + (present ? ' : présent' : ' : absent');
        const badge = row.getByRole('img', {name: status, exact: true});
        await expect(badge).toContainText(present ? '✓' : '×');
        await expect(badge).toHaveAttribute('title', new RegExp('^' + status));
        const expectedColor = await badge.evaluate((el, token) => {
          const probe = document.createElement('span');
          probe.style.borderColor = 'var(' + token + ')';
          el.append(probe);
          const color = getComputedStyle(probe).borderTopColor;
          probe.remove();
          return color;
        }, present ? '--atelier-normal' : '--atelier-error');
        await expect(badge).toHaveCSS('border-top-color', expectedColor);
      }
    }
  }
  await expect(page.getByText('Fiche associée par SKU exact', {exact: true})).toHaveCount(0);
});
