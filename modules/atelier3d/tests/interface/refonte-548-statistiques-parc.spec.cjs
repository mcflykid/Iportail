const {test,expect}=require('./fixtures.cjs');
const {login,openSection}=require('./helpers.cjs');

// Refonte B (#548, groupe 3) : pages Statistiques et Parc et santé d’après la maquette validée (#637).

/** Relevés fictifs : la buse chauffe vers 210 °C (source MQTT), l’ACE sèche vers 45 °C. */
async function readings(page){
  await page.route('**/imprimante-api/temperatures?*',async route=>{
    if(route.request().url().includes('format=csv'))return route.continue();
    const now=Math.floor(Date.now()/1000);
    const rows=Array.from({length:30},(_,i)=>{
      const time=now-(29-i)*60;
      return {time,source:'mqtt',nozzle:200+i/3,nozzle_target:210,bed:58,bed_target:60,ace:40,ace_target:45,
        ace_boxes:{0:{humidity:20,slots:{1:{remaining:76,material:'a'},2:{remaining:62,material:'b'}}}}};
    });
    await route.fulfill({json:{readings:rows}});
  });
}

/** La dernière carte de la page tient au-dessus du bas de l’écran : pas de défilement pour la voir. */
async function fitsOnScreen(page,last){
  await expect.poll(async()=>{const box=await page.locator(last).boundingBox();return box.y+box.height;}).toBeLessThanOrEqual(page.viewportSize().height);
}

test('Statistiques : titre, provenance, courbes lisibles, cible et lecture au survol',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await page.emulateMedia({reducedMotion:'reduce'});
  await readings(page);
  await login(page,'statistics');
  const head=page.locator('#tab-statistics .workshop-page-head');
  await expect(head.locator('#statistics-title')).toHaveText('Statistiques');
  // La provenance des relevés est sous le titre, avant les cartes ; période et export à droite du titre.
  await expect(head.locator('#temperature-note')).toContainText('conservés 24 heures');
  await expect(head.locator('#temperature-hours')).toBeVisible();
  await expect(head.locator('#temperature-export')).toBeVisible();
  const [note,printer]=await Promise.all([page.locator('#temperature-note').boundingBox(),page.locator('#statistics-printer').boundingBox()]);
  expect(note.y+note.height).toBeLessThanOrEqual(printer.y);
  // Cible à côté de la valeur actuelle.
  await expect(page.locator('#temperature-nozzle-target')).toHaveText('cible 210 °C');
  await expect(page.locator('#temperature-bed-target')).toHaveText('cible 60 °C');
  await expect(page.locator('#statistics-printer .statistics-card-kind')).toHaveText('Imprimante');
  await expect(page.locator('#statistics-ace .statistics-legend')).toContainText('Cible de séchage');
  // Courbe de 104 points de haut, graduations en texte de taille 12.
  const trace=page.locator('#chart-nozzle .statistics-zone');
  expect((await trace.boundingBox()).height).toBeGreaterThanOrEqual(100);
  await expect(page.locator('#chart-nozzle .statistics-axis-y span')).toHaveText(['250','125','0']);
  await expect(page.locator('#chart-nozzle .statistics-axis-x span')).toHaveCount(5);
  await expect(page.locator('#chart-nozzle .statistics-axis-y span').first()).toHaveCSS('font-size','12px');
  // Lecture au survol : heure, valeur, provenance.
  const box=await trace.boundingBox();
  await page.mouse.move(box.x+box.width*.8,box.y+box.height/2);
  const tip=page.locator('#chart-nozzle .chart-tooltip');
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('Source : MQTT');
  await expect(page.locator('#chart-nozzle .statistics-marker')).toBeVisible();
  const [tipBox,zone]=await Promise.all([tip.boundingBox(),trace.boundingBox()]);
  expect(tipBox.x).toBeGreaterThanOrEqual(zone.x-1);
  expect(tipBox.x+tipBox.width).toBeLessThanOrEqual(zone.x+zone.width+1);
  await page.mouse.move(0,0);
  await expect(tip).toBeHidden();
  // Filament : pastille de couleur et matière de la bobine en place.
  const slot=page.locator('#chart-filament .temperature-card').first();
  await expect(slot.locator('h4')).toHaveText('Emplacement 1');
  await expect(slot.locator('.statistics-material')).toHaveText('PLA');
  await expect(slot.locator('.statistics-swatch')).not.toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  await expect(page.locator('#statistics-filament-title')).toHaveText('Filament restant');
  await expect(page.locator('#statistics-filament-name')).toHaveText('ACE 2 Pro');
  await fitsOnScreen(page,'#statistics-filament');
  // Grand écran : les courbes prennent la hauteur disponible.
  await page.setViewportSize({width:1920,height:1080});
  await expect.poll(async()=>(await trace.boundingBox()).height).toBeGreaterThanOrEqual(190);
  await fitsOnScreen(page,'#statistics-filament');
});

test('Statistiques : deux ACE côte à côte, imprimante sur toute la largeur',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await page.route('**/imprimante-api/status',async route=>{
    const response=await route.fetch(),data=await response.json();
    const [ace]=data.printer.boxes;
    data.printer.boxes=[{...ace,model:'ACE 2 Pro'},{...ace,box_id:1,model:'ACE 2 Pro'}];
    await route.fulfill({response,json:data});
  });
  await page.route('**/imprimante-api/temperatures?*',async route=>{
    const response=await route.fetch(),data=await response.json();
    for(const row of data.readings) if(row.ace_boxes?.[0]) row.ace_boxes[1]=row.ace_boxes[0];
    await route.fulfill({response,json:data});
  });
  await login(page,'statistics');
  await expect(page.locator('#statistics-ace-name')).toHaveText('2 modules');
  await expect(page.locator('#statistics-filament-name')).toHaveText('2 modules');
  await expect(page.locator('#statistics-ace-primary-name')).toHaveText('ACE 2 Pro · 1');
  await expect(page.locator('#statistics-other-ace .ace-chart-group-name')).toHaveText('ACE 2 Pro · 2');
  const [grid,printer,ace,primary,other]=await Promise.all(['.atelier-statistics-grid','#statistics-printer','#statistics-ace','#chart-humidity','#statistics-other-ace'].map(s=>page.locator(s).boundingBox()));
  expect(Math.abs(printer.width-grid.width)).toBeLessThan(2);
  expect(Math.abs(ace.width-grid.width)).toBeLessThan(2);
  // Le second ACE est à droite du premier, sur la même hauteur.
  expect(other.x).toBeGreaterThanOrEqual(primary.x+primary.width);
  expect(other.y).toBeLessThan(primary.y+primary.height);
});

test('Statistiques : les emplacements annoncés attendent leurs premiers relevés',async({page})=>{
  await page.route('**/imprimante-api/temperatures?*',route=>route.fulfill({json:{readings:[]}}));
  await login(page,'statistics');
  await expect(page.locator('#chart-humidity h4')).toHaveText('Humidité');
  await expect(page.locator('#chart-filament .temperature-card')).toHaveCount(4);
  await expect(page.locator('#chart-filament .statistics-waiting').first()).toHaveText('En attente des premiers relevés.');
  await expect(page.locator('#chart-nozzle .statistics-waiting')).toBeVisible();
  await expect(page.locator('#temperature-nozzle-target')).toHaveText('');
});

test('Parc et santé : titre, tableau des machines, événements et supervision compacte',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.route('**/imprimante-api/fleet',async route=>{
    const response=await route.fetch(),data=await response.json(),now=Date.now()/1000;
    data.items=[data.items[0],{key:'atelier',name:'Kobra S1 · Atelier',state:'offline',age_seconds:412,job_in_progress:false,alerts:[{kind:'connection'}]},...data.items.slice(1)];
    data.events=[{key:'atelier',transition:'changed',time:now-430},{key:'atelier',transition:'opened',time:now-240}];
    await route.fulfill({response,json:data});
  });
  await page.route('**/imprimante-api/monitoring',async route=>{
    const response=await route.fetch(),data=await response.json();
    data.services={...data.services,mqtt:'disconnected'};
    await route.fulfill({response,json:data});
  });
  await login(page,'fleet');
  await expect(page.locator('#tab-fleet .workshop-page-head #fleet-title')).toHaveText('Parc et santé');
  await expect(page.locator('#tab-fleet .workshop-page-head')).toContainText('sans collecte supplémentaire');
  // Tableau : en-têtes visibles, une ligne par machine, alerte sous la ligne concernée.
  await expect(page.locator('#fleet-cards .fleet-head span')).toHaveText(['Machine','État','Activité','Dernière mesure']);
  await expect(page.locator('#fleet-cards article')).toHaveCount(3);
  const offline=page.locator('#fleet-cards article').nth(1);
  await expect(offline.locator('.atelier-status')).toHaveText('Hors ligne');
  await expect(offline.locator('.fleet-age-short')).toHaveText('412 s');
  await expect(offline.locator('.fleet-age')).toHaveAttribute('title','Dernière mesure il y a 412 s.');
  await expect(offline.locator('.fleet-alert')).toContainText('trois minutes');
  const [name,state,age]=await Promise.all(['h4','.atelier-status','.fleet-age'].map(s=>offline.locator(s).boundingBox()));
  expect(Math.abs(name.y+name.height/2-(state.y+state.height/2))).toBeLessThan(2);
  expect(age.x).toBeGreaterThan(state.x);
  // Événements : plus récent en haut, machine en gras, heure à droite.
  const events=page.locator('#fleet-events li');
  await expect(events).toHaveCount(2);
  await expect(events.first().locator('strong')).toHaveText('Kobra S1 · Atelier');
  await expect(events.first()).toHaveAttribute('data-transition','alert');
  await expect(events.first().locator('.fleet-event-time')).toHaveText(/^\d{2}:\d{2}:\d{2}$/);
  // Supervision : en-tête unique, valeur en taille 20, état à surveiller en couleur d’attention.
  const header=page.locator('#monitoring > .atelier-card-header');
  await expect(header.locator('#monitor-window')).toBeVisible();
  await expect(header.locator('#monitor-pause')).toBeVisible();
  const mqtt=page.locator('#monitor-grid [data-monitor-key="mqtt"]');
  await expect(mqtt).toHaveAttribute('data-attention','');
  await expect(page.locator('#monitor-grid [data-monitor-key="cloud"]')).not.toHaveAttribute('data-attention','');
  await expect(page.locator('#monitor-grid .monitor-card-value').first()).toHaveCSS('font-size','20px');
  const [value,warning]=await Promise.all([
    mqtt.locator('.monitor-card-value').evaluate(el=>getComputedStyle(el).color),
    page.evaluate(()=>{const probe=document.createElement('span');probe.style.color='var(--atelier-warning)';document.body.append(probe);const color=getComputedStyle(probe).color;probe.remove();return color;}),
  ]);
  expect(value).toBe(warning);
  await fitsOnScreen(page,'#monitoring');
});

test('Parc et santé : le détail d’une mesure est une carte, titre et Fermer en tête',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await login(page,'fleet');
  await page.locator('#monitor-grid [data-monitor-key="latency"]').click();
  const dialog=page.locator('#monitor-detail');
  await expect(dialog).toBeVisible();
  const top=dialog.locator('.monitor-detail-top');
  await expect(top.locator('h2')).toHaveText('Temps de réponse');
  await expect(dialog.locator('.monitor-detail-description')).toContainText('Latence HTTP moyenne en millisecondes (ms)');
  await expect(top.getByRole('button',{name:'Fermer le détail de la métrique'})).toBeVisible();
  // Valeur et choix de la fenêtre sur une même ligne, boutons accolés.
  const [current,windows]=await Promise.all([dialog.locator('.monitor-detail-value').boundingBox(),dialog.locator('.monitor-detail-windows').boundingBox()]);
  expect(Math.abs(current.y+current.height/2-(windows.y+windows.height/2))).toBeLessThan(4);
  const buttons=await dialog.locator('[data-monitor-samples]').all();
  const [first,second]=await Promise.all(buttons.map(button=>button.boundingBox()));
  expect(Math.abs(second.x-(first.x+first.width))).toBeLessThan(2);
  await expect(dialog.locator('[data-monitor-samples="120"]')).toHaveAttribute('aria-pressed','true');
  await dialog.locator('[data-monitor-samples="30"]').click();
  await expect(dialog.locator('[data-monitor-samples="30"]')).toHaveAttribute('aria-pressed','true');
  await expect(dialog.locator('.monitor-detail-range')).toContainText('Minimum');
  await expect.poll(()=>dialog.evaluate(node=>node.getAnimations().length)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('Statistiques et Parc restent sans débordement sur téléphone',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await login(page,'statistics');
  await expect(page.locator('#chart-nozzle .statistics-zone')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await openSection(page,'fleet');
  await expect(page.locator('#fleet-cards article').first()).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

for(const theme of ['light','dark']){
  test(`Parc à 1440 px : cartes alignées et mesures lisibles (${theme})`,async({page})=>{
    await page.setViewportSize({width:1440,height:900});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.route('**/imprimante-api/monitoring',async route=>{
      const response=await route.fetch(),data=await response.json();
      data.services={...data.services,mqtt:'connected'};
      data.http={...data.http,average_latency_ms:12,errors_total:3};
      data.system={...data.system,cpu_percent:25,memory_bytes:32*1024**2,data_free_bytes:4*1024**3};
      await route.fulfill({response,json:data});
    });
    await login(page,'settings');
    await page.locator('#interface-theme').selectOption(theme);
    await openSection(page,'fleet');
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    await expect(page.locator('#fleet-cards article').first()).toBeVisible();
    const cards=page.locator('.fleet-workspace > .atelier-card');
    const [machines,events]=await Promise.all([cards.first().boundingBox(),cards.last().boundingBox()]);
    expect.soft(machines.y).toBe(events.y);
    expect.soft(machines.height).toBe(events.height);
    const metric=key=>page.locator(`#monitor-grid [data-monitor-key="${key}"]`);
    for(const [key,label,value] of [
      ['latency','Temps de réponse','12 ms'],
      ['errors','Erreurs de réponse','3'],
      ['cpu','Utilisation du processeur','25 %'],
      ['memory','Mémoire locale','32 Mio'],
      ['disk','Espace libre des données','4 Gio'],
      ['mqtt','Suivi en direct','Connecté'],
    ]){
      await expect.soft(metric(key).locator('.monitor-card-label')).toHaveText(label,{timeout:1000});
      await expect(metric(key).locator('.monitor-card-value')).toHaveText(value);
    }
    const connected=metric('mqtt').locator('.monitor-card-value');
    const green=await connected.evaluate(el=>{
      const probe=document.createElement('span');
      probe.style.color='var(--atelier-normal)';
      el.append(probe);
      const color=getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    await expect.soft(connected).toHaveCSS('color',green,{timeout:1000});
    await metric('memory').click();
    const description=page.locator('#monitor-detail .monitor-detail-description');
    await expect(description).toContainText('mébioctets (Mio)');
    await expect(description).toContainText('mesurée au moment du relevé');
    await expect(description).toContainText('maximum historique');
  });
}

test.describe('lecture de la courbe de buse sur téléphone',()=>{
  test.use({viewport:{width:320,height:568},hasTouch:true,reducedMotion:'reduce'});

  test.beforeEach(async({page})=>{
    await page.clock.install({time:new Date('2026-11-14T03:06:00Z')});
    await page.route('**/imprimante-api/temperatures?*',route=>route.fulfill({json:{readings:[
      {time:Date.parse('2026-11-14T03:04:00Z')/1000,source:'mqtt',nozzle:199},
      {time:Date.parse('2026-11-14T03:06:00Z')/1000,source:'mqtt',nozzle:210},
    ]}}));
    await login(page,'statistics');
  });

  test('un toucher affiche et conserve le relevé',async({page})=>{
    const trace=page.locator('#chart-nozzle .statistics-zone');
    await trace.tap();
    const tip=trace.locator('.chart-tooltip');
    await expect(tip).toBeInViewport({ratio:1});
    await expect(tip).toContainText('04:04 · 199 °C');
    const zone=await trace.boundingBox(), bubble=await tip.boundingBox();
    expect(bubble.x).toBeGreaterThanOrEqual(zone.x-1);
    expect(bubble.x+bubble.width).toBeLessThanOrEqual(zone.x+zone.width+1);
    await trace.tap({position:{x:zone.width-2,y:zone.height/2}});
    await expect(tip).toContainText('04:06 · 210 °C');
  });

  test('Tab atteint la courbe et les flèches parcourent les relevés',async({page})=>{
    const trace=page.locator('#chart-nozzle .statistics-zone');
    const tip=trace.locator('.chart-tooltip');
    await expect(trace).toBeVisible();
    await page.locator('#temperature-export').focus();
    await page.keyboard.press('Tab');
    await expect(trace).toBeFocused();
    await expect(tip).toContainText('04:06 · 210 °C');
    await page.keyboard.press('ArrowLeft');
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('04:04 · 199 °C');
    await expect(trace.getByRole('status')).toContainText('04:04 · 199 °C');
    await page.clock.fastForward('00:31');
    await expect(trace).toBeFocused();
    await expect(tip).toContainText('04:04 · 199 °C');
    await page.keyboard.press('ArrowRight');
    await expect(tip).toContainText('04:06 · 210 °C');
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();
    await expect(trace).toBeFocused();
  });

  test('Échap ferme la lecture et reprend le rafraîchissement automatique',async({page})=>{
    const requests=[];
    page.on('request',request=>{
      if(request.url().includes('/imprimante-api/temperatures?'))requests.push(request.url());
    });
    const trace=page.locator('#chart-nozzle .statistics-zone');
    const tip=trace.locator('.chart-tooltip');
    await trace.focus();
    await expect(tip).toBeVisible();
    const initialRequests=requests.length;
    await page.clock.fastForward('00:31');
    expect(requests).toHaveLength(initialRequests);

    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();
    await expect(trace).toBeFocused();
    await page.route('**/imprimante-api/temperatures?*',route=>route.fulfill({json:{readings:[
      {time:Date.parse('2026-11-14T03:07:00Z')/1000,source:'mqtt',nozzle:215},
    ]}}));
    await page.clock.fastForward('00:31');
    await expect.poll(()=>requests.length).toBeGreaterThan(initialRequests);
    await expect(page.locator('#temperature-nozzle-current')).toContainText('215');
    await expect(trace).toBeFocused();
    await expect(tip).toBeHidden();
    await page.keyboard.press('ArrowRight');
    await expect(tip).toContainText('215 °C');
  });
});
