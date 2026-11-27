const {test,expect}=require('./fixtures.cjs');
const {login}=require('./helpers.cjs');

// Refonte B (#548, groupe 6) : page Caméra d’après la maquette validée (#650).

const SESSION={appid:'fixture-app',channel:'fixture-channel',rtc_token:'fixture-token',client_uid:1,
  encryption_mode:'aes_128_gcm2',encryption_key:'fixture-key',encryption_kdf_salt:'AAAA'};

/** Faux lecteur : `video` donne une image unie ; les rappels du lecteur sont gardés dans window.__camera. */
function fakeSdk(video){
  return `window.__camera={};window.AgoraRTC={setLogLevel(){},createClient(){
    const users=${video?`[{hasVideo:true,videoTrack:{play(id){
      const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
      const context=canvas.getContext('2d');const paint=()=>{context.fillStyle='teal';context.fillRect(0,0,320,180);};
      paint();setInterval(paint,100);
      const video=document.createElement('video');video.muted=true;video.style.cssText='width:100%;height:100%;object-fit:cover';
      video.srcObject=canvas.captureStream(10);document.getElementById(id).append(video);video.play();},stop(){}}}]`:'[]'};
    return {on(event,callback){window.__camera[event]=callback;},setEncryptionConfig(){},async setClientRole(){},async join(){},
      remoteUsers:users,async subscribe(){},async leave(){},async renewToken(){}};
  }};`;
}

async function prepare(page,{video=false,delay=0}={}){
  await page.route('**/imprimante-api/ui/js/agora-rtc.js',route=>route.fulfill({contentType:'application/javascript',body:fakeSdk(video)}));
  await page.route('**/imprimante-api/camera-session',async route=>{
    if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
    await route.fulfill({json:SESSION}).catch(()=>{});
  });
  await page.route('**/imprimante-api/camera-presence',route=>route.fulfill({json:{ok:true}}));
  await page.route('**/imprimante-api/camera-close',route=>route.fulfill({json:{ok:true}}));
}

const FORMER_IDS=['camera-title','camera-state','camera-wrapper','camera-video','camera-start','camera-stop','zoom-out','zoom-reset','zoom-in',
  'zoom-label','fullscreen','camera-light-state','light-on','light-off','axis-step','axis-release','axis-state','axis-homing',
  'camera-command-title','timelapse-load','timelapse-search','timelapse-list','timelapse-previous','timelapse-next','timelapse-state'];

test('Caméra : titre de page, deux cartes 7/12 et 5/12, réglages d’affichage sous la vidéo, rien de retiré',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await page.emulateMedia({reducedMotion:'reduce'});
  await prepare(page);
  await login(page,'camera');
  const head=page.locator('#tab-camera .workshop-page-head');
  await expect(head.locator('#camera-title')).toHaveText('Caméra');
  await expect(head.locator('[data-context-help="camera"]')).toBeVisible();
  const feed=page.locator('.camera-feed'),commands=page.locator('.camera-command-card');
  await expect(feed.getByRole('heading',{name:'Vidéo en direct'})).toBeVisible();
  await expect(commands.getByRole('heading',{name:'Commandes'})).toBeVisible();
  const [f,c]=await Promise.all([feed.boundingBox(),commands.boundingBox()]);
  expect(f.width/c.width).toBeGreaterThan(1.3);
  expect(f.width/c.width).toBeLessThan(1.5);
  // Zoom, plein écran et capture ne commandent pas la machine : ils sont au pied de la vidéo, à droite du démarrage.
  const footer=page.locator('.camera-feed-actions');
  for(const id of ['zoom-out','zoom-reset','zoom-in','fullscreen','camera-capture'])await expect(footer.locator('#'+id)).toBeVisible();
  await expect(commands.locator('#zoom-out,#zoom-reset,#zoom-in,#fullscreen')).toHaveCount(0);
  const [start,capture]=await Promise.all([footer.locator('#camera-start').boundingBox(),footer.locator('#camera-capture').boundingBox()]);
  expect(start.x+start.width).toBeLessThan(capture.x);
  await expect(page.locator('#camera-capture')).toBeDisabled();
  // Caméra éteinte : le cadre le dit, avec la même phrase que le Résumé.
  await expect(page.locator('#camera-state')).toHaveText('Caméra éteinte');
  await expect(page.locator('#camera-message-title')).toHaveText('Caméra non connectée');
  await expect(page.locator('#camera-message-text')).toHaveText('La caméra ne s’allume que sur votre demande.');
  // Les deux avertissements sont en pied de la carte des commandes, la page tient sans défilement.
  await expect(commands.locator('.camera-warning')).toContainText('Surveillez la distance buse-plateau');
  await expect(commands.locator('.camera-warning')).toContainText('Faites l’origine pour activer les flèches');
  const bottom=await commands.evaluate(el=>el.getBoundingClientRect().bottom);
  expect(bottom).toBeLessThanOrEqual(768);
  // Aucun identifiant retiré, panneau Timelapse conservé mais masqué.
  for(const id of FORMER_IDS)await expect(page.locator('#'+id),id).toHaveCount(1);
  await expect(page.locator('.timelapse-panel')).toBeHidden();
});

test('Caméra : la capture est grisée sans image, enregistre l’image affichée, le zoom reste dans le cadre',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await prepare(page,{video:true});
  await login(page,'camera');
  await expect(page.locator('#camera-capture')).toBeDisabled();
  await page.locator('#camera-start').click();
  await expect(page.locator('#camera-state')).toHaveText('Caméra connectée');
  await expect(page.locator('#camera-capture')).toBeEnabled();
  await expect(page.locator('#camera-wrapper video')).toBeVisible();
  const download=page.waitForEvent('download');
  await page.locator('#camera-capture').click();
  expect((await download).suggestedFilename()).toMatch(/^camera-\d{8}-\d{6}\.jpg$/);
  await page.locator('#zoom-in').click();
  await expect(page.locator('#zoom-label')).toHaveText('125 %');
  // L’image agrandie est rognée par le cadre, elle ne déborde pas sur les boutons.
  await expect(page.locator('#camera-wrapper')).toHaveCSS('overflow','hidden');
  await page.locator('#zoom-reset').click();
  await expect(page.locator('#zoom-label')).toHaveText('100 %');
  await page.locator('#camera-stop').click();
  await expect(page.locator('#camera-state')).toHaveText('Caméra éteinte');
  await expect(page.locator('#camera-capture')).toBeDisabled();
  await expect(page.locator('#camera-message-title')).toHaveText('Caméra non connectée');
});

test('Caméra : chaque état est écrit dans le cadre, avec la suite à donner',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await prepare(page);
  await login(page,'camera');
  const title=page.locator('#camera-message-title'),text=page.locator('#camera-message-text');
  await page.locator('#camera-start').click();
  await expect(page.locator('#camera-state')).toHaveText('En attente de la vidéo');
  await expect(title).toHaveText('En attente de la vidéo');
  await expect(text).toHaveText('La caméra est connectée, l’image n’est pas encore arrivée.');
  await page.evaluate(()=>window.__camera['user-unpublished']());
  await expect(page.locator('#camera-state')).toHaveText('Flux vidéo interrompu');
  await expect(page.locator('#camera-state')).toHaveAttribute('data-visual-state','error');
  await expect(title).toHaveText('Flux vidéo interrompu');
  await expect(text).toHaveText('La vidéo s’est arrêtée de façon inattendue. Allumez la caméra pour la relancer.');
  await expect(text).toBeVisible();
  await page.evaluate(()=>window.__camera['user-left']());
  await expect(page.locator('#camera-state')).toHaveText('Caméra déconnectée');
  await expect(text).toHaveText('La vidéo s’est arrêtée. Allumez la caméra pour la reprendre.');
  await page.evaluate(()=>window.__camera['token-privilege-will-expire']&&window.__camera['token-privilege-will-expire']());
  // Le détail est lisible sans survol : il est dans le cadre, pas seulement dans une info-bulle.
  await expect(page.locator('#camera-state')).not.toHaveAttribute('data-tooltip',/.+/);
});

test('Caméra : connexion en cours écrite dans le cadre, point en pointillé animé sauf mouvement réduit',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await prepare(page,{delay:2500});
  await login(page,'camera');
  await page.locator('#camera-start').click();
  await expect(page.locator('#camera-state')).toHaveText('Connexion en cours…');
  await expect(page.locator('#camera-message-text')).toHaveText('La session vidéo s’ouvre.');
  const dot=()=>page.locator('#camera-state').evaluate(el=>{const style=getComputedStyle(el,'::before');return {line:style.borderStyle,animation:style.animationName};});
  expect(await dot()).toEqual({line:'dashed',animation:'visual-wait-pulse'});
  await page.emulateMedia({reducedMotion:'reduce'});
  expect((await dot()).animation).toBe('none');
});

test('Caméra : clair et sombre, 1366 × 768 et 1920 × 1080, rien ne déborde ni ne se chevauche',async({page})=>{
  await prepare(page,{video:true});
  await login(page,'camera');
  for(const [width,height] of [[1366,768],[1920,1080]])for(const scheme of ['light','dark']){
    await page.setViewportSize({width,height});
    await page.emulateMedia({colorScheme:scheme});
    const frame=page.locator('.camera-feed');
    await expect(frame).toBeVisible();
    const boxes=await page.evaluate(()=>{
      const rect=selector=>{const {x,y,width,height}=document.querySelector(selector).getBoundingClientRect();return {x,y,width,height};};
      return {card:rect('.camera-feed'),stage:rect('#camera-wrapper'),start:rect('.camera-feed-actions .camera-row-actions'),
        display:rect('.camera-display'),cards:rect('.camera-command-card'),scroll:document.documentElement.scrollWidth};
    });
    expect(boxes.scroll,`${width}-${scheme}`).toBeLessThanOrEqual(width);
    expect(boxes.stage.x).toBeGreaterThan(boxes.card.x);
    expect(boxes.stage.x+boxes.stage.width).toBeLessThan(boxes.card.x+boxes.card.width);
    expect(boxes.start.x+boxes.start.width).toBeLessThanOrEqual(boxes.display.x);
    expect(boxes.display.x+boxes.display.width).toBeLessThanOrEqual(boxes.card.x+boxes.card.width);
    expect(boxes.card.x+boxes.card.width).toBeLessThanOrEqual(boxes.cards.x);
    expect(boxes.cards.y+boxes.cards.height).toBeLessThanOrEqual(height);
  }
});

test('Caméra : le panneau Timelapse, masqué aujourd’hui, garde sa liste, ses états et sa pagination',async({page})=>{
  await page.setViewportSize({width:1366,height:768});
  await prepare(page);
  let reply={available:true,has_more:true,items:[{name:'Cube de calibration · PLA',created:1763327740,size:19293798,duration:46},
    {name:'Boîte de rangement avec couvercle à charnière · PLA',created:1763241340,size:54525952,duration:118}]};
  await page.route('**/imprimante-api/extras/videos?*',route=>route.fulfill({json:reply}));
  await login(page,'camera');
  await expect(page.locator('.timelapse-panel')).toBeHidden();
  // Le serveur retire l’attribut « hidden » quand le Cloud fournit la liste : on le simule.
  await page.evaluate(()=>{document.querySelector('.timelapse-panel').hidden=false;});
  const panel=page.locator('.timelapse-panel');
  await expect(panel.getByRole('heading',{name:'Timelapse'})).toBeVisible();
  await expect(page.locator('#timelapse-status')).toHaveText('En attente');
  await page.locator('#timelapse-load').click();
  await expect(page.locator('#timelapse-status')).toHaveText('Vidéos disponibles');
  const table=page.locator('#timelapse-list table');
  await expect(table.getByRole('columnheader')).toHaveText(['Vidéo','Créée le','Taille','Durée']);
  await expect(table.getByRole('row')).toHaveCount(3);
  await expect(table.getByRole('cell',{name:'Cube de calibration · PLA'})).toBeVisible();
  await expect(page.locator('#timelapse-next')).toBeEnabled();
  await expect(page.locator('#timelapse-previous')).toBeDisabled();
  await page.locator('#timelapse-next').click();
  await expect(page.locator('#timelapse-page')).toHaveText('2');
  reply={available:true,has_more:false,items:[]};
  await page.locator('#timelapse-load').click();
  await expect(page.locator('#timelapse-status')).toHaveText('Aucune vidéo signalée');
  await expect(page.locator('#timelapse-state')).toHaveText('Les timelapses enregistrés par l’imprimante apparaîtront ici.');
  reply={available:false,has_more:false,items:[],message:'Le timelapse n’est pas annoncé par cette imprimante.'};
  await page.locator('#timelapse-load').click();
  await expect(page.locator('#timelapse-status')).toHaveText('Indisponible');
  await expect(page.locator('#timelapse-state')).toHaveText('Le timelapse n’est pas annoncé par cette imprimante.');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(1366);
});
