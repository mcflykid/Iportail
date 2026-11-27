const {test,expect}=require('./fixtures.cjs');
const {login}=require('./helpers.cjs');

// Refonte B (#548, groupe 4) : page Historique d’après la maquette validée (#638).

/** Impression arrêtée avec diagnostic, métadonnées partielles et chronologie d’une seule journée. */
async function stoppedPrint(page){
  const noon=Date.UTC(2026,10,15,21)/1000;
  const timeline=[['preheating',0],['printing',480],['stopped',9000]].map(([kind,offset])=>({kind,state:kind,time:noon+offset,slots:[]}));
  await page.route('**/imprimante-api/extras/task?*',async route=>{
    const response=await route.fetch();const data=await response.json();
    Object.assign(data,{reason:'Filament épuisé',reason_code:'10116',help_url:'https://wiki.anycubic.com/fr/error-codes/10116',timeline,
      dimensions:{length:120,width:80,height:46},estimated_seconds:14520,material_grams:86.4,
      materials:[{material:'PLA',grams:86.4,color:'#ff7a00'}]});
    await route.fulfill({response,json:data});
  });
}

test('titre, nombre d’impressions et période, filtres sur une seule rangée sans texte coupé',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await page.emulateMedia({reducedMotion:'reduce'});
  await login(page,'history');
  const head=page.locator('#tab-history .workshop-page-head');
  await expect(head.locator('#history-title')).toHaveText('Historique');
  // Le nombre d’impressions est sous le titre, avec la période affichée en toutes lettres.
  await expect(head.locator('#tasks-page')).toHaveText(/^\d+ impressions? sur la période · du .+ au .+$/);
  // Journal des notifications et vue Liste / Galerie à droite du titre.
  await expect(head.locator('#historical-notifications-open')).toBeVisible();
  await expect(head.locator('#history-list-view')).toBeVisible();
  const [titleBox,logBox,viewBox]=await Promise.all([head.locator('h2').boundingBox(),head.locator('#historical-notifications-open').boundingBox(),head.locator('#history-gallery-view').boundingBox()]);
  expect(logBox.x).toBeGreaterThan(titleBox.x+titleBox.width);
  expect(viewBox.x).toBeGreaterThan(logBox.x);
  // Quatre commandes de filtre sur une seule rangée.
  const boxes=await Promise.all(['#tab-history [data-task-status="all"]','#tasks-printer','#history-period-open','#tasks-search'].map(selector=>page.locator(selector).boundingBox()));
  for(const box of boxes) expect(Math.abs(box.y+box.height/2-(boxes[0].y+boxes[0].height/2))).toBeLessThan(6);
  // Le nom du filtre est dans la commande et rien n’est coupé : le champ affiche tout son texte d’aide.
  await expect(page.locator('.history-device')).toContainText('Appareil');
  const search=page.locator('#tasks-search');
  expect(await search.evaluate(input=>{const probe=document.createElement('span');probe.style.cssText='position:absolute;visibility:hidden;white-space:pre;font:'+getComputedStyle(input).font;probe.textContent=input.placeholder;document.body.append(probe);const needed=probe.getBoundingClientRect().width;probe.remove();return input.clientWidth-needed;})).toBeGreaterThanOrEqual(0);
  // La période affiche son nom et ses dates courtes.
  await expect(page.locator('#history-period-name')).toHaveText('3 mois');
  await expect(page.locator('#history-period-dates')).toContainText('–');
  // Le tableau tient sur l’écran sans défilement de la page.
  const card=await page.locator('#tasks-section').boundingBox();
  expect(card.y+card.height).toBeLessThanOrEqual(768);
});

for(const theme of ['light','dark']){
  test(`portrait à 820 px (${theme}) : toutes les colonnes restent visibles`,async({page})=>{
    await page.setViewportSize({width:820,height:1180});
    await page.emulateMedia({reducedMotion:'reduce'});
    await login(page,'history');
    await page.evaluate(value=>{document.documentElement.dataset.theme=value;},theme);
    await page.evaluate(()=>document.fonts.ready);

    const table=page.locator('.history-table');
    await expect(table.locator('#tasks-list > tr')).toHaveCount(3);
    await expect(table.locator('thead th')).toHaveCount(6);
    await expect(table.getByRole('columnheader',{name:'Actions',exact:true})).toBeVisible();
    await expect(table.getByRole('checkbox')).toHaveCount(4);
    await expect(table.locator('.history-card-name')).toHaveCount(3);
    await expect(table.getByRole('button',{name:'Réimprimer',exact:true})).toHaveCount(3);

    const faults=await table.evaluate(node=>{
      const region=node.closest('.history-table-region');
      const frame=region.getBoundingClientRect();
      const right=frame.left+region.clientWidth;
      const found=[];
      if(region.scrollWidth>region.clientWidth) found.push(`tableau : ${region.scrollWidth} px dans ${region.clientWidth} px`);
      for(const control of node.querySelectorAll('th, td, input[type=checkbox], button, .history-card-name')){
        const box=control.getBoundingClientRect();
        const label=control.getAttribute('aria-label')||control.textContent.trim()||control.tagName;
        if(box.width===0||box.height===0||box.left<frame.left-0.5||box.right>right+0.5) found.push(`${label} hors du cadre`);
        if(control.matches('input[type=checkbox]')){
          const cell=control.closest('.files-selection-cell').getBoundingClientRect();
          if(box.left<=cell.left||box.right>=cell.right) found.push(`case sans marge : ${label}`);
        }
        if(control.matches('.history-card-name')){
          const text=document.createRange();
          text.selectNodeContents(control);
          for(const line of text.getClientRects()){
            if(line.left<box.left-0.5||line.right>box.right+0.5||line.bottom>box.bottom+0.5) found.push(`nom tronqué : ${label}`);
          }
        }
      }
      return found;
    });
    expect(faults).toEqual([]);
  });
}

test('états : arrêtée en carré, en cours en rond évidé, en préparation en rond vide ; ligne choisie surlignée',async({page})=>{
  await login(page,'history');
  const shape=async code=>page.locator('.history-status-'+code).first().evaluate(node=>{const style=getComputedStyle(node,'::before');return {radius:style.borderRadius,border:style.borderTopWidth,background:style.backgroundColor};});
  const stopped=await shape(3);
  expect(stopped.radius).toBe('0px');
  const running=await shape(1);
  expect(running.radius).not.toBe('0px');
  expect(parseFloat(running.border)).toBeGreaterThan(1);
  const first=page.locator('#tasks-list > tr').first();
  await first.locator('input[type=checkbox]').check();
  await expect(first).toHaveClass(/is-selected/);
  await expect(first.locator('td').nth(1)).not.toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  await first.locator('input[type=checkbox]').uncheck();
  await expect(first).not.toHaveClass(/is-selected/);
});

test('galerie : six vignettes par rangée, case sur l’image, vignette choisie entourée, « Durée » nommée',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await login(page,'history');
  await page.locator('#history-gallery-view').click();
  const cards=page.locator('#tasks-gallery .history-gallery-card');
  await expect(cards).toHaveCount(3);
  expect(await page.locator('#tasks-gallery').evaluate(list=>getComputedStyle(list).gridTemplateColumns.split(' ').length)).toBe(6);
  const card=cards.first();
  const [picture,check]=await Promise.all([card.locator('.history-gallery-picture').boundingBox(),card.locator('input[type=checkbox]').boundingBox()]);
  expect(check.x).toBeGreaterThanOrEqual(picture.x);expect(check.y).toBeGreaterThanOrEqual(picture.y);
  expect(check.x+check.width).toBeLessThan(picture.x+picture.width/2);
  await expect(card.locator('.history-gallery-meta').last()).toContainText('Durée');
  await expect(card.locator('.atelier-status')).toHaveText('Terminée');
  await card.locator('input[type=checkbox]').check();
  await expect(card).toHaveClass(/is-selected/);
  const borders=await cards.evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).borderTopColor));
  expect(borders[0]).not.toBe(borders[1]);
  await expect(page.locator('#tasks-selected-count')).toHaveText('1 sélection');
  // Une recherche sans résultat garde le message existant, dans la carte.
  await page.locator('#tasks-search').fill('dragon');
  await expect(page.locator('#tasks-state')).toContainText('Aucune fiche correspondante');
});

test('choix de la période : s’ouvre sous son bouton, deux mois, se referme d’un clic à côté ou avec Échap',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await page.emulateMedia({reducedMotion:'reduce'});
  await login(page,'history');
  const button=page.locator('#history-period-open'),dialog=page.locator('#history-period-dialog');
  await button.click();
  await expect(dialog).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded','true');
  await dialog.click({position:{x:5,y:12}});
  await expect(dialog).toBeVisible();
  const [anchor,popover]=await Promise.all([button.boundingBox(),dialog.boundingBox()]);
  expect(popover.y).toBeGreaterThanOrEqual(anchor.y+anchor.height);
  expect(popover.x).toBeGreaterThanOrEqual(0);
  expect(popover.x+popover.width).toBeLessThanOrEqual(1366);
  expect(popover.width).toBeLessThanOrEqual(520);
  await page.getByRole('button',{name:'Personnalisée',exact:true}).click();
  await expect(page.locator('.history-month:visible')).toHaveCount(2);
  // Les boutons Réinitialiser et Appliquer restent visibles sans défilement dans le choix.
  for(const name of ['Réinitialiser','Appliquer']){
    const box=await dialog.getByRole('button',{name,exact:true}).boundingBox();
    expect(box.y+box.height).toBeLessThanOrEqual(768);
  }
  await expect(page.locator('#history-range-summary')).toContainText('tâches chargées');
  // Un clic à côté, sur le voile transparent, ferme le choix sans rien appliquer.
  await page.mouse.click(40,740);
  await expect(dialog).toBeHidden();
  await expect(button).toHaveAttribute('aria-expanded','false');
  await expect(button).toBeFocused();
  await button.click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  // Un préréglage change le nom et les dates du bouton après « Appliquer ».
  await button.click();
  await page.getByRole('button',{name:'7 jours',exact:true}).click();
  await page.locator('#history-period-apply').click();
  await expect(page.locator('#history-period-name')).toHaveText('7 jours');
  await expect(page.locator('#tasks-page')).toContainText('du ');
});

test('sans fermeture native, seul un geste entièrement extérieur ferme le calendrier',async({page})=>{
  await page.addInitScript(()=>{delete HTMLDialogElement.prototype.closedBy;});
  await login(page,'history');
  const button=page.locator('#history-period-open'), dialog=page.locator('#history-period-dialog');
  await button.click();
  // Un ancien navigateur ignore cet attribut. Chromium le reconnaît encore après le retrait du getter.
  await dialog.evaluate(el=>el.removeAttribute('closedby'));
  const box=await dialog.boundingBox();
  const inside={x:box.x+5,y:box.y+12},outside={x:box.x-10,y:inside.y};
  for(const [start,end] of [[inside,inside],[inside,outside],[outside,inside]]){
    await page.mouse.move(start.x,start.y);
    await page.mouse.down();
    await page.mouse.move(end.x,end.y);
    await page.mouse.up();
    await expect(dialog).toBeVisible();
  }
  await page.mouse.click(outside.x,outside.y);
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
});

test('détail d’une impression arrêtée : carte de 880, diagnostic, réglages en quatre colonnes, pied sans défilement',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await page.emulateMedia({reducedMotion:'reduce'});
  await stoppedPrint(page);
  // La démonstration date ses impressions par rapport au jour courant : on lit le début de la
  // première impression arrêtée dans la réponse du serveur au lieu d’attendre une date fixe.
  const stoppedStart=new Promise(resolve=>page.on('response',async response=>{
    if(!/\/imprimante-api\/extras\/tasks\?/.test(response.url()))return;
    const item=((await response.json().catch(()=>({}))).items||[]).find(row=>row.status_code===3);
    if(item)resolve(item.start);
  }));
  await login(page,'history');
  await page.getByRole('button',{name:'Arrêtées',exact:true}).click();
  await page.locator('#tasks-list .history-detail').first().click();
  const dialog=page.locator('#past-task-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('#past-task-diagnostic')).toBeVisible();
  await expect(dialog.locator('#past-task-reason')).toContainText('Code 10116');
  await expect(dialog.locator('#past-task-error')).toBeVisible();
  // La page date dans le fuseau de l’atelier (Europe/Paris par défaut), pas dans celui de la machine de test :
  // entre minuit et 1 h à Paris, une CI en UTC est encore la veille.
  const zone=await page.locator('html').getAttribute('data-time-zone');
  const expectedDay=new Date(await stoppedStart*1000).toLocaleDateString('fr-FR',{timeZone:zone});
  expect(expectedDay).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
  await expect(dialog.locator('#past-task-meta')).toHaveText(new RegExp('^Kobra S1 · Démonstration · '+expectedDay.replaceAll('/','\\/')+' \\d{2}:\\d{2}:\\d{2}$'));
  // Carte de 880, entièrement dans l’écran, sans défilement interne.
  const box=await dialog.boundingBox();
  expect(box.width).toBeLessThanOrEqual(880);expect(box.width).toBeGreaterThan(860);
  expect(box.y).toBeGreaterThanOrEqual(0);expect(box.y+box.height).toBeLessThanOrEqual(768);
  expect(await dialog.evaluate(node=>node.scrollHeight-node.clientHeight)).toBeLessThanOrEqual(1);
  // Diagnostic dans un cadre orange (couleur d’avertissement), avec ses deux actions.
  await expect(dialog.locator('.task-detail-alert')).toHaveCSS('border-top-width','1px');
  // Quatre colonnes de réglages en trois rangées ; une valeur non fournie est en gris.
  expect(await dialog.locator('#past-task-parameters .task-detail-parameters-column').count()).toBe(3);
  expect(await dialog.locator('.task-detail-parameters-column').first().evaluate(list=>getComputedStyle(list).gridTemplateColumns.split(' ').length)).toBe(4);
  const absent=dialog.locator('#past-task-parameters dd[data-absent]').first();
  await expect(absent).toHaveText('Non fourni');
  await expect(absent).toHaveCSS('font-weight','400');
  // La date de la chronologie est à droite du titre de la bande.
  await expect(dialog.locator('#past-print-timeline-date')).toContainText('dimanche 15 novembre 2026');
  // Pied : dépliants à gauche, actions à droite.
  const [materials,archive,reprint]=await Promise.all([dialog.locator('#past-task-materials').boundingBox(),dialog.locator('#past-task-archive').boundingBox(),dialog.locator('#past-task-reprint').boundingBox()]);
  expect(materials.x).toBeLessThan(archive.x);
  expect(reprint.x).toBeGreaterThan(archive.x+archive.width);
  await expect(dialog.locator('#past-task-reprint')).toHaveClass(/atelier-control-primary/);
  // Les dépliants s’ouvrent toujours.
  await dialog.locator('#past-task-materials summary').click();
  await expect(dialog.locator('#past-task-material-list')).toContainText('PLA');
});

test('téléphone : dans chaque carte, état, début, durée et actions restent dans leur case, sans se chevaucher (#661)',async({page})=>{
  // Durée la plus longue que la liste sait écrire, nom d’imprimante long : rien ne doit déborder.
  const duration={kind:'interval',minutes:1490,interval_minutes:1490};
  await page.route('**/extras/tasks?**',async route=>{
    const response=await route.fetch(),json=await response.json();
    for(const t of json.items||[])Object.assign(t,{duration,printer:'Kobra S1 Combo de l’atelier du fond'});
    await route.fulfill({response,json});
  });
  await page.emulateMedia({reducedMotion:'reduce'});
  await login(page,'history');
  await expect(page.locator('#tasks-list')).toContainText('Intervalle début-fin : 24 h 50 min');
  for(const width of [390,360]){
    await page.setViewportSize({width,height:844});
    for(const theme of ['light','dark']){
      await page.evaluate(value=>{document.documentElement.dataset.theme=value;},theme);
      const faults=await page.locator('#tasks-list > tr').evaluateAll(rows=>rows.flatMap((row,index)=>{
        const cells=[...row.querySelectorAll(':scope > .history-table-status, :scope > .history-table-start, :scope > .history-table-duration, :scope > .files-actions-cell')];
        const text=cell=>{const range=document.createRange();range.selectNodeContents(cell);return [...range.getClientRects()];};
        const card=row.getBoundingClientRect(),found=[];
        // État, début et durée s’alignent sous le nom ; la date tient sur deux lignes au plus.
        const identity=row.querySelector('.files-identity-cell').getBoundingClientRect();
        for(const cell of cells.slice(0,3))
          if(cell.getBoundingClientRect().left<identity.left-0.5) found.push(index+' '+cell.className+' hors de la colonne du nom');
        if(new Set(text(cells[1]).map(line=>Math.round(line.top))).size>2) found.push(index+' date sur plus de deux lignes');
        for(const cell of cells){
          const box=cell.getBoundingClientRect();
          for(const line of text(cell)){
            if(line.left<box.left-0.5||line.right>box.right+0.5) found.push(index+' '+cell.className+' sort de sa case');
            if(line.left<card.left-0.5||line.right>card.right+0.5) found.push(index+' '+cell.className+' sort de la carte');
          }
        }
        // Le texte de la date et celui de la durée ne se touchent jamais.
        const [start,length]=['.history-table-start','.history-table-duration'].map(selector=>text(row.querySelector(selector)));
        for(const a of start)for(const b of length)
          if(a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom) found.push(index+' date et durée se chevauchent');
        return found;
      }));
      expect(faults,width+' '+theme).toEqual([]);
    }
  }
  // Pas de défilement horizontal de la page.
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
