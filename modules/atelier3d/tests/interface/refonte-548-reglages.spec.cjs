const {test,expect}=require('./fixtures.cjs');
const {login,openSection}=require('./helpers.cjs');

// Refonte B (#548, groupe 7) : page Réglages d’après la maquette validée (#667).

/** Options annoncées par l’imprimante : les cinq cartes des réglages de la machine apparaissent. */
async function machineOptions(page){
  await page.route('**/imprimante-api/extras/device',async route=>{
    const response=await route.fetch();const json=await response.json();
    await route.fulfill({response,json:{...json,message:'Options reçues de l’imprimante',
      calibrations:[{key:'level',label:'Nivellement du plateau'},{key:'compensation',label:'Compensation du plateau'}],calibration_advertised:true,
      hardware_editable:true,hardware:{diameter:0.4,material:1},bed:{material:1},
      assistance:[0,3,4,5].map(option=>({option,value:option===4?0:1,label:'Option'})),screen:[{option:1,value:10}],factory_reset:true}});
  });
}

/** Rend vrai si aucune ligne, ni aucun enfant de ligne, ne dépasse du cadre de sa carte. */
const withinCards=page=>page.locator('#tab-settings .atelier-card').evaluateAll(cards=>cards.filter(card=>card.getBoundingClientRect().width).every(card=>{
  const box=card.getBoundingClientRect();
  return [...card.querySelectorAll('.settings-line, .settings-line > *, .atelier-card-footer > *')].every(item=>{
    const r=item.getBoundingClientRect();
    return !r.width||(r.left>=box.left-1&&r.right<=box.right+1);
  });
}));

test('la carte Imprimante occupe toute la largeur entre les colonnes et Conteneur',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await login(page,'settings');
  await expect(page.locator('#settings-title')).toHaveText('Réglages');
  await expect(page.locator('#settings-title + p')).toHaveText('Imprimante, accès et conteneur de l’atelier');
  const box=id=>page.locator(`[aria-labelledby="${id}"]`).boundingBox();
  const [follow,updates,appearance,security,discord,printer,container]=await Promise.all(
    ['follow','updates','appearance','security','discord','printer','container'].map(name=>box(`settings-${name}-title`)));
  expect(updates.y).toBeGreaterThan(follow.y+follow.height);
  expect(security.y).toBeGreaterThan(appearance.y+appearance.height);
  expect(discord.y).toBeGreaterThan(security.y+security.height);
  expect(appearance.x).toBeGreaterThan(follow.x+follow.width);
  expect(appearance.y).toBe(follow.y);
  expect(printer.y).toBeGreaterThan(Math.max(updates.y+updates.height,discord.y+discord.height));
  expect(container.y).toBeGreaterThan(printer.y+printer.height);
  expect(printer.x).toBe(follow.x);
  expect(printer.x+printer.width).toBe(appearance.x+appearance.width);
  expect(container.x).toBe(printer.x);
  expect(container.width).toBe(printer.width);
  expect(await withinCards(page)).toBe(true);
});

test('les libellés, états et commandes des Réglages s’alignent en clair et en sombre',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await login(page,'settings');
  const middle=box=>box.y+box.height/2;
  const centered=(a,b)=>expect(Math.abs(middle(a)-middle(b))).toBeLessThanOrEqual(1);
  for(const width of [1280,1440]){
    await page.setViewportSize({width,height:900});
    for(const theme of ['light','dark']){
      await page.locator('#interface-theme').selectOption(theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
      const rows=page.locator('#tab-settings :is(.settings-appearance,.settings-security,.settings-discord) .settings-line');
      await expect(rows).toHaveCount(5);
      const boxes=await rows.evaluateAll(rows=>rows.map(row=>{
        const control=row.querySelector('select, .atelier-control');
        const status=row.querySelector('.atelier-status');
        const label=row.querySelector('strong') ?? row.firstChild;
        const range=document.createRange();
        range.selectNodeContents(label);
        return {label:range.getBoundingClientRect().toJSON(),status:status?.getBoundingClientRect().toJSON(),
          control:control.getBoundingClientRect().toJSON()};
      }));
      for(const {label,status,control} of boxes){
        expect(label.x).toBe(boxes[0].label.x);
        centered(label,control);
        expect(control.right).toBe(boxes[0].control.right);
        if(status){
          centered(label,status);
          expect(status.x).toBe(boxes[2].status.x);
          expect(control.x).toBe(boxes[2].control.x);
          expect(label.right).toBeLessThan(status.x);
          expect(status.right).toBeLessThanOrEqual(control.x);
        }
      }
      expect(await withinCards(page)).toBe(true);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    }
  }
});

test('les boutons de mise à jour restent dans leur rangée lorsque les cartes se resserrent',async({page})=>{
  await page.setViewportSize({width:1280,height:900});
  await login(page,'settings');
  const buttons=page.locator('.settings-firmware-row > .atelier-control');
  await expect(buttons).toHaveCount(2);
  for(const width of [1280,1270]){
    await page.setViewportSize({width,height:900});
    for(const theme of ['light','dark']){
      await page.locator('#interface-theme').selectOption(theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
      const excesses=await buttons.evaluateAll(buttons=>buttons.map(button=>{
        const row=button.parentElement.getBoundingClientRect();
        return button.getBoundingClientRect().right-row.right;
      }));
      for(const excess of excesses)expect(excess).toBeLessThanOrEqual(1);
      expect(await withinCards(page)).toBe(true);
    }
  }
});

test('dans Conteneur, la version longue reste entière sur une ligne',async({page})=>{
  const version='2.4.0-developpement.20261119.4d9e470';
  await login(page,'settings');
  const values=page.locator('#settings-container dl');
  await values.locator('dd').first().evaluate((el,version)=>{el.textContent=version;},version);
  for(const width of [1280,390]){
    await page.setViewportSize({width,height:900});
    for(const theme of ['light','dark']){
      await page.locator('#interface-theme').selectOption(theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
      const versionRow=values.locator('.settings-container-version');
      const [list,first]=await Promise.all([values.boundingBox(),versionRow.boundingBox()]);
      expect(first.x).toBe(list.x);
      if(width===390)expect(first.width).toBe(list.width);
      const measurement=await versionRow.locator('dd').evaluate(el=>{
        const range=document.createRange();
        range.selectNodeContents(el);
        return {lines:range.getClientRects().length,scroll:el.scrollWidth,available:el.clientWidth};
      });
      expect(measurement.lines).toBe(1);
      expect(measurement.scroll).toBeLessThanOrEqual(measurement.available);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    }
  }
  // À 390 px, une valeur encore plus longue défile dans la rangée elle-même.
  const scroll=await values.locator('dd').first().evaluate((el,version)=>{
    el.textContent=version+'-'.repeat(4)+version;
    el.scrollLeft=el.scrollWidth;
    const range=document.createRange();
    range.selectNodeContents(el);
    return {lines:range.getClientRects().length,offset:el.scrollLeft};
  },version);
  expect(scroll.lines).toBe(1);
  expect(scroll.offset).toBeGreaterThan(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
});

test('Thème et Contraste ont leur largeur : le choix n’est plus coupé, libellé à gauche',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await login(page,'settings');
  for(const [id,label] of [['interface-theme','Thème'],['interface-contrast','Contraste']]){
    const select=page.locator(`#${id}`);
    const [line,box]=await Promise.all([select.locator('xpath=..').boundingBox(),select.boundingBox()]);
    expect(box.width).toBeGreaterThanOrEqual(120);
    // Libellé à gauche, choix à droite, sur la même ligne.
    expect(box.x+box.width).toBeGreaterThan(line.x+line.width-20);
    await expect(select.locator('xpath=..')).toContainText(label);
    const clipped=await select.evaluate(el=>{const probe=document.createElement('span');probe.style.cssText='position:absolute;visibility:hidden;white-space:pre;font:'+getComputedStyle(el).font;probe.textContent=el.selectedOptions[0].textContent;document.body.append(probe);const width=probe.getBoundingClientRect().width;probe.remove();return width>el.clientWidth-24;});
    expect(clipped).toBe(false);
  }
  await page.locator('#interface-theme').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
});

test('les trois commandes du suivi gardent leur largeur et « Déconnecter » demande toujours confirmation',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await login(page,'settings');
  const buttons=page.locator('.settings-follow-actions button');
  await expect(buttons).toHaveText(['Actualiser','Reconnecter','Déconnecter']);
  const boxes=await buttons.evaluateAll(items=>items.map(item=>{const {width,height,y}=item.getBoundingClientRect();return {width,height,y};}));
  expect(boxes.every(box=>box.height===36&&Math.abs(box.width-boxes[0].width)<1&&box.y===boxes[0].y)).toBe(true);
  await expect(buttons.nth(2)).toHaveAttribute('data-confirm',/Déconnecter le suivi en direct/);
  await expect(page.locator('#diagnostic-download')).toHaveAttribute('href',/\/imprimante-api\/diagnostic/);
});

test('les états : jeton qui expire, mises à jour proposées ou en cours, deux facteurs',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await page.route('**/imprimante-api/status',async route=>{
    const response=await route.fetch();const json=await response.json();
    json.token_expires_at=Math.floor(Date.now()/1000)+5*86400;
    json.printer={...json.printer,printer_online:true,is_available:true,job_in_progress:false,firmware_updating:false,firmware_update_available:true,firmware_available:'2.7.3.1',
      ace_updates:[{current:'1.1.36',target:'1.1.38',available:true,updating:true}]};
    await route.fulfill({response,json});
  });
  await login(page,'settings');
  const expiry=page.locator('#token-expiry');
  await expect(expiry).toBeVisible();
  await expect(expiry).toHaveAttribute('data-state','soon');
  await expect(expiry).toContainText('expire bientôt');
  // L’avertissement est un losange : la forme ne dépend pas de la couleur.
  expect(await expiry.evaluate(el=>getComputedStyle(el,'::before').rotate)).toBe('45deg');
  await expect(page.locator('#firmware-printer-version')).toHaveText(/→/);
  await expect(page.locator('#firmware-printer-status .firmware-status-label')).toHaveText('Mise à jour disponible');
  await expect(page.locator('#firmware-ace-status .firmware-status-label')).toHaveText('Mise à jour en cours');
  await expect(page.locator('#firmware-printer-version-open')).toBeVisible();
  // Pendant la mise à jour de l’ACE, l’imprimante est occupée : aucun bouton n’est proposé.
  await expect(page.locator('[data-command=firmware]')).toBeDisabled();
  await expect(page.locator('#settings-totp-state')).toHaveAttribute('data-state','disabled');
  expect(await page.locator('#settings-totp-state').evaluate(el=>getComputedStyle(el,'::before').rotate)).toBe('45deg');
  expect(await withinCards(page)).toBe(true);
});

test('réglages de la machine : cinq cartes, boutons en pied, rien ne se chevauche',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await machineOptions(page);
  await login(page,'settings');
  const heading=page.locator('.extras-settings-heading');
  await expect(heading).toBeVisible();
  await expect(heading.locator('h2')).toHaveText('Réglages de la machine');
  await expect(page.locator('#device-options-state')).toHaveText('Options reçues de l’imprimante');
  // Les options sont reçues : plus besoin du bouton de relecture.
  await expect(page.locator('#device-options-load')).toBeHidden();
  const cards=page.locator('.extras-settings-grid > .settings-machine-card');
  await expect(cards).toHaveCount(5);
  const boxes=await cards.evaluateAll(items=>items.map(item=>{const {x,y,width,height}=item.getBoundingClientRect();return {x,y,right:x+width,bottom:y+height};}));
  for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){
    const a=boxes[i],b=boxes[j];
    expect(a.right<=b.x+1||b.right<=a.x+1||a.bottom<=b.y+1||b.bottom<=a.y+1).toBe(true);
  }
  // Trois cartes sur la première rangée, deux sur la seconde.
  expect(new Set(boxes.slice(0,3).map(box=>Math.round(box.y))).size).toBe(1);
  expect(boxes[3].y).toBeGreaterThan(boxes[0].bottom);
  expect(Math.abs(boxes[3].y-boxes[4].y)).toBeLessThan(2);
  // Chaque bouton d’enregistrement est dans le pied de sa carte, à droite.
  for(const form of ['calibration-form','hardware-form','assist-form','screen-form']){
    const button=page.locator(`#${form} .atelier-card-footer button`);
    await expect(button).toBeVisible();
    const [card,box]=await Promise.all([page.locator(`#${form}`).locator('xpath=..').boundingBox(),button.boundingBox()]);
    expect(box.x+box.width).toBeGreaterThan(card.x+card.width-24);
    expect(box.y+box.height).toBeLessThanOrEqual(card.y+card.height+1);
  }
  await expect(page.locator('#reset-open')).toBeVisible();
  await expect(page.locator('#calibration-choices input')).toHaveCount(2);
  await expect(page.locator('#assist-options input')).toHaveCount(4);
  // La réinitialisation tient sur une ligne : phrase à gauche, bouton rouge à droite.
  const [reset,help]=await Promise.all([page.locator('#reset-open').boundingBox(),page.locator('#reset-help').boundingBox()]);
  expect(reset.x).toBeGreaterThan(help.x+help.width-1);
  expect(await withinCards(page)).toBe(true);
});

test('lecture des options impossible : le message et « Lire les options » restent visibles pour relancer',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  // À la première ouverture, la lecture échoue tant que l’imprimante « ne répond pas ».
  let answering=false;
  await page.route('**/imprimante-api/extras/device',route=>answering
    ?route.fulfill({json:{message:'Options reçues de l’imprimante',calibrations:[],calibration_advertised:false,hardware_editable:false,hardware:{},bed:{},assistance:[],screen:[{option:1,value:10}],factory_reset:false}})
    :route.fulfill({status:502,json:{message:'Lecture des options du constructeur impossible : l’imprimante ne répond pas.'}}));
  await login(page,'settings');
  const heading=page.locator('.extras-settings-heading'),retry=page.locator('#device-options-load');
  await expect(heading).toBeVisible();
  await expect(page.locator('#device-options-state')).toContainText('impossible');
  await expect(retry).toBeVisible();
  await expect(page.locator('.extras-settings-grid')).toBeHidden();
  expect(await withinCards(page)).toBe(true);
  answering=true;
  await retry.click();
  await expect(page.locator('.extras-settings-grid')).toBeVisible();
  await expect(page.locator('#screen-form')).toBeVisible();
  await expect(retry).toBeHidden();
});

test('sans option annoncée, la section des réglages de la machine reste masquée',async({page})=>{
  await page.route('**/imprimante-api/extras/device',route=>route.fulfill({json:{message:'',calibrations:[],calibration_advertised:false,hardware_editable:false,hardware:{},bed:{},assistance:[],screen:[],factory_reset:false}}));
  await login(page,'settings');
  await expect(page.locator('#settings-container')).toBeVisible();
  await expect(page.locator('.extras-settings-heading')).toBeHidden();
  await expect(page.locator('.extras-settings-grid')).toBeHidden();
  await expect(page.locator('#device-options-load')).toBeHidden();
});

test('textes longs : nom de machine coupé par « … », fuseau horaire entier, aucun débordement',async({page})=>{
  const long='Kobra S1 · Atelier du garage, étagère du haut, près de la porte';
  for(const size of [{width:1366,height:768},{width:390,height:844}]){
    await page.setViewportSize(size);
    await login(page,'settings');
    const input=page.locator('#rename-form input[name=name]');
    await input.fill(long);
    await expect(input).toHaveCSS('text-overflow','ellipsis');
    // Le nom complet reste lisible en info-bulle.
    await expect(input).toHaveAttribute('data-tooltip',long);
    await input.blur();
    await input.focus();
    await expect(page.locator('#ui-help-bubble')).toHaveText(long);
    await page.keyboard.press('Escape');
    await page.locator('#settings-container dl dd').nth(1).evaluate(el=>{el.textContent='America/Argentina/Buenos_Aires';});
    await expect(page.locator('#settings-container dl dd').nth(1)).toHaveText('America/Argentina/Buenos_Aires');
    expect(await withinCards(page)).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    for(const selector of ['#settings-container','.settings-columns'])
      expect(await page.locator(selector).evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  }
});

test('sur téléphone, tout passe en une colonne sans chevauchement, en clair comme en sombre',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await machineOptions(page);
  await page.emulateMedia({reducedMotion:'reduce'});
  await login(page,'settings');
  for(const scheme of ['light','dark']){
    await page.locator('#interface-theme').selectOption(scheme);
    await expect(page.locator('html')).toHaveAttribute('data-theme',scheme);
    await expect(page.locator('.extras-settings-grid > .settings-machine-card')).toHaveCount(5);
    const xs=await page.locator('#tab-settings .atelier-card').evaluateAll(cards=>cards.filter(card=>card.getBoundingClientRect().width).map(card=>Math.round(card.getBoundingClientRect().x)));
    expect(new Set(xs).size).toBe(1);
    const boxes=await page.locator('.settings-follow-actions button').evaluateAll(items=>items.map(item=>item.getBoundingClientRect()));
    expect(boxes[1].y).toBeGreaterThan(boxes[0].y);
    expect(await withinCards(page)).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    // Les deux canaux Discord sont l’un sous l’autre.
    const [alerts,reports]=await page.locator('.settings-discord .settings-line').all();
    const [a,b]=await Promise.all([alerts.boundingBox(),reports.boundingBox()]);
    expect(b.y).toBeGreaterThanOrEqual(a.y+a.height-1);
  }
});

test('mode développeur, journaux du conteneur et guide d’installation restent sur une ligne, à droite',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await login(page,'settings');
  const links=page.locator('.settings-container-links > :is(a, button)');
  await expect(links).toHaveCount(3);
  const centers=await links.evaluateAll(items=>items.map(item=>{const r=item.getBoundingClientRect();return r.top+r.height/2;}));
  expect(centers.every(center=>Math.abs(center-centers[0])<1)).toBe(true);
  const [note,first]=await Promise.all([page.locator('#settings-container footer p').boundingBox(),links.first().boundingBox()]);
  expect(first.x).toBeGreaterThan(note.x+note.width);
  await page.locator('#settings-logs-open').click();
  await expect(page.locator('#settings-logs-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-logs-dialog')).toBeHidden();
});

test('« Mettre à jour » n’est mis en avant que lorsqu’une mise à jour est possible',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await page.route('**/imprimante-api/status',async route=>{
    const response=await route.fetch();const json=await response.json();
    json.printer={...json.printer,printer_online:true,is_available:true,job_in_progress:false,firmware_updating:false,firmware_update_available:true,firmware_available:'2.7.3.1',
      ace_updates:[{current:'1.1.36',target:'1.1.36',available:false,updating:false}]};
    await route.fulfill({response,json});
  });
  await login(page,'settings');
  const printer=page.locator('[data-command=firmware]'),ace=page.locator('[data-command=ace-firmware]');
  await expect(printer).toBeEnabled();
  await expect(ace).toBeDisabled();
  const fill=locator=>locator.evaluate(el=>getComputedStyle(el).backgroundColor);
  const accent=await page.locator('#tab-settings .atelier-control-primary').first().evaluate(el=>getComputedStyle(el).backgroundColor);
  expect(await fill(printer)).toBe(accent);
  expect(await fill(ace)).not.toBe(accent);
});

test('le jeton non renseigné, valide ou expiré garde un état lisible',async({page})=>{
  let days=null;
  await page.route('**/imprimante-api/status',async route=>{
    const response=await route.fetch();
    const data=await response.json();
    data.token_expires_at=days===null?null:Math.floor(Date.now()/1000)+days*86400;
    await route.fulfill({response,json:data});
  });
  await login(page,'settings');
  const expiry=page.locator('#token-expiry');
  await expect(expiry).toBeHidden();
  for(const [remaining,state,label] of [[20,'valid','Expiration du jeton'],[-1,'expired','Jeton Anycubic expiré']]){
    days=remaining;
    await page.getByRole('button',{name:'Actualiser',exact:true}).click();
    await expect(expiry).toBeVisible();
    await expect(expiry).toHaveAttribute('data-state',state);
    await expect(expiry).toContainText(label);
  }
});

test('les Réglages restent lisibles aux deux tailles de bureau avec mouvement réduit',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await login(page,'settings');
  for(const [width,height] of [[1366,768],[1920,1080]]){
    await page.setViewportSize({width,height});
    for(const theme of ['light','dark']){
      await page.locator('#interface-theme').selectOption(theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
      expect(await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
      expect(await withinCards(page)).toBe(true);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
      const logs=page.locator('#settings-logs-open');
      await logs.scrollIntoViewIfNeeded();
      await expect(logs).toBeInViewport();
    }
  }
});

for(const [language,heading,description,calibration,assistance,logLevel,logFormat] of [
  ['en','Settings','Printer, access and container of the workshop','Calibrations','Print assistance','Information (INFO)','Plain text (text)'],
  ['es','Ajustes','Impresora, acceso y contenedor del taller','Calibraciones','Asistencia de impresión','Información (INFO)','Texto plano (text)'],
  ['de','Einstellungen','Drucker, Zugang und Container der Werkstatt','Kalibrierungen','Druckunterstützung','Informationen (INFO)','Einfacher Text (text)'],
  ['it','Impostazioni','Stampante, accesso e container dell’officina','Calibrazioni','Assistenza di stampa','Informazioni (INFO)','Testo semplice (text)'],
]){
  test(`les Réglages et les options de la machine sont traduits en ${language}`,async({page})=>{
    await page.setViewportSize({width:1366,height:768});
    await machineOptions(page);
    await login(page,'summary');
    await page.locator('#interface-language').selectOption(language);
    await expect(page.locator('html')).toHaveAttribute('lang',language);
    await openSection(page,'settings');
    await expect(page.locator('#settings-title')).toHaveText(heading);
    await expect(page.locator('#settings-title + p')).toHaveText(description);
    await expect(page.locator('#calibration-title')).toHaveText(calibration);
    await expect(page.locator('#assist-title')).toHaveText(assistance);
    await expect(page.locator('#settings-container .settings-log-explanation')).toHaveText([logLevel,logFormat]);
    expect(await withinCards(page)).toBe(true);
  });
}

test('quitter les Réglages après un clic sur Ω ouvre Développeur en haut',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await login(page,'settings');
  await page.locator('#developer-mode').click();
  expect(await page.evaluate(()=>scrollY)).toBeGreaterThan(0);
  await openSection(page,'developer');
  await expect(page.locator('#tab-developer').getByRole('button',{name:'Relever le diagnostic'})).toBeInViewport();
});

for(const theme of ['light','dark']){
  test(`Réglages à 1440 px : colonnes et valeurs alignées (${theme})`,async({page})=>{
    await page.setViewportSize({width:1440,height:900});
    await page.emulateMedia({reducedMotion:'reduce'});
    await login(page,'settings');
    await page.locator('#interface-theme').selectOption(theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    const columns=await page.locator('.settings-column').evaluateAll(items=>items.map(column=>{
      const cards=[...column.querySelectorAll('.atelier-card:not([hidden])')];
      return {top:cards[0].getBoundingClientRect().top,bottom:cards.at(-1).getBoundingClientRect().bottom};
    }));
    expect(columns[0]).toEqual(columns[1]);
    const values=page.locator('#settings-container dd');
    const positions=await values.evaluateAll(items=>items.map(item=>item.getBoundingClientRect().top));
    expect.soft(positions).toEqual(Array(4).fill(positions[0]));
    await expect.soft(values.nth(2)).toHaveText('Informations (INFO)',{useInnerText:true,timeout:1000});
    await expect.soft(values.nth(3)).toHaveText('Texte simple (text)',{useInnerText:true,timeout:1000});
    const tooltip=page.getByRole('tooltip');
    const info=values.nth(2).locator('.settings-log-explanation');
    const format=values.nth(3).locator('.settings-log-explanation');
    const setup=page.locator('#settings-container footer p [tabindex]');
    const previous=page.locator('#ai-open');
    await page.evaluate(()=>scrollTo(0,0));
    await previous.evaluate(el=>el.focus({preventScroll:true}));
    await expect(info).not.toBeInViewport();
    const start=await page.evaluate(()=>{
      window.settingsTabScrolled=false;
      window.addEventListener('scroll',()=>{window.settingsTabScrolled=true;},{once:true});
      return scrollY;
    });
    await page.keyboard.press('Tab');
    await expect(info).toBeFocused();
    await expect.poll(()=>page.evaluate(()=>window.settingsTabScrolled?scrollY:0)).toBeGreaterThan(start);
    await expect(info).toBeInViewport();
    await expect(tooltip).toHaveText(/LOG_LEVEL=INFO/);
    await expect(tooltip).toBeInViewport();
    const [tipBox,infoBox]=await Promise.all([tooltip.boundingBox(),info.boundingBox()]);
    expect(tipBox.y+tipBox.height).toBeLessThan(infoBox.y);
    await page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();
    await expect(info).toBeFocused();
    await expect(info).not.toHaveAttribute('aria-describedby','ui-help-bubble');
    await page.keyboard.press('Tab');
    await expect(format).toBeFocused();
    await expect(tooltip).toHaveText(/LOG_FORMAT=text/);
    await page.keyboard.press('Tab');
    await expect(setup).toBeFocused();
    await expect(tooltip).toHaveText(/Compose/);
    await page.keyboard.press('Tab');
    await expect(page.locator('.settings-container-links a')).toBeFocused();
    await expect(tooltip).toBeHidden();
    await info.hover();
    await expect(tooltip).toHaveText(/LOG_LEVEL=INFO/);
    await page.mouse.move(0,0);
    await expect(tooltip).toBeHidden();
    await info.click();
    await expect(tooltip).toHaveText(/LOG_LEVEL=INFO/);
    await page.locator('#settings-container-title').click();
    await expect(tooltip).toBeHidden();
    const discord=page.locator('.settings-discord footer p [tabindex]');
    await expect(discord).toContainText('lien d’envoi');
    await discord.scrollIntoViewIfNeeded();
    await discord.focus();
    await expect(page.getByRole('tooltip')).toContainText('webhook');
  });
}
