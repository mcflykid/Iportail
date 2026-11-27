const {test,expect}=require('./fixtures.cjs');
const {login,openSection}=require('./helpers.cjs');

/** Note chaque effet réellement démarré : animations CSS, transitions et animations lancées en JavaScript. */
function recordMotion(){
  window.motionLog=[];
  // Le relais vers le test survit à une navigation, comme l’envoi du formulaire de connexion.
  const push=entry=>{motionLog.push(entry);window.reportMotion?.(entry);};
  const name=target=>target.id||String(target.className?.baseVal??target.className??'').split(' ')[0]||target.tagName.toLowerCase();
  document.addEventListener('animationstart',event=>push(`${event.animationName}@${name(event.target)}`),true);
  document.addEventListener('transitionrun',event=>push(`transition:${event.propertyName}@${name(event.target)}${event.pseudoElement}`),true);
  const animate=Element.prototype.animate;
  Element.prototype.animate=function(...args){push(`js@${name(this)}`);return animate.apply(this,args);};
}

/** Lance un geste et rend les effets qu’il a démarrés. */
async function motionOf(page,gesture){
  await page.evaluate(()=>{motionLog=[];});
  await gesture();
  await page.waitForTimeout(500);
  return page.evaluate(()=>[...new Set(motionLog)]);
}

const cloudFiles={files:Array.from({length:3},(_,i)=>({name:`Piece-${i+1}.gcode`,handle:`piece-${i+1}`,size_mb:i+1})),has_more:false};
const accentBar=row=>row.evaluate(tr=>getComputedStyle(tr.querySelector('td'),'::after').transform);

for(const reducedMotion of ['no-preference','reduce']){
  const reduced=reducedMotion==='reduce';
  const title=reduced?'avec « Réduire les animations », aucun effet ne démarre':'sans réduction, chaque effet démarre et se voit';
  test.describe(title,()=>{
    test.beforeEach(async({page})=>{
      await page.emulateMedia({reducedMotion});
      await page.addInitScript(recordMotion);
    });

    test('connexion, sections, fenêtres et cloche',async({page})=>{
      await page.goto('/login');
      await page.waitForTimeout(500);
      const arrival=await page.evaluate(()=>[...new Set(motionLog)]);
      await login(page,'summary');
      const section=await motionOf(page,()=>page.locator('[data-tab=overview]').click());
      const dialog=await motionOf(page,()=>page.locator('#controls-open').click());
      await page.keyboard.press('Escape');
      const bell=await motionOf(page,()=>page.locator('#notifications-toggle').click());
      await expect(page.locator('#notifications-panel')).toBeVisible();
      if(reduced){
        expect([...arrival,...section,...dialog,...bell]).toEqual([]);
        return;
      }
      expect(arrival).toEqual(expect.arrayContaining(['login-arrive@login-card','print-traverse@print-head']));
      // Le titre de carte monte avec la section : avant, aucun titre visible n’était visé.
      expect(section).toEqual(expect.arrayContaining(['section-fade@tab-overview','heading-rise@printer-job-title']));
      expect(dialog).toEqual(expect.arrayContaining(['dialog-rise@controls-dialog']));
      expect(bell).toContain('js@notifications-panel');
    });

    test('sélection de fichiers : barre d’actions et repère de ligne',async({page})=>{
      await page.route('**/imprimante-api/files/cloud?**',route=>route.fulfill({json:cloudFiles}));
      await page.route('**/imprimante-api/preview',route=>route.fulfill({json:{image:null}}));
      await login(page,'files');
      await page.locator('[data-source=cloud]').click();
      const boxes=page.locator('#file-rows input[data-selection]');
      await expect(boxes).toHaveCount(3);
      const first=await motionOf(page,()=>boxes.first().check());
      const row=page.locator('#file-rows tr').first();
      // Le repère d’accent doit finir déployé, avec ou sans mouvement.
      await expect.poll(()=>accentBar(row)).toBe('matrix(1, 0, 0, 1, 0, 0)');
      await expect(page.locator('#cloud-tools .cloud-bulk')).toBeVisible();
      await expect(page.locator('#cloud-tools .cloud-bulk')).toHaveCSS('opacity','1');
      if(reduced){
        expect(first).toEqual([]);
        return;
      }
      expect(first).toEqual(expect.arrayContaining(['selection-appear@actions','transition:transform@files-selection-cell::after']));
    });

    test('mesures, export, étoiles et chargements',async({page})=>{
      let cpu=20;
      await page.route('**/imprimante-api/monitoring',async route=>{
        const json=await (await route.fetch()).json();
        json.system.cpu_percent=cpu++;
        await route.fulfill({json});
      });
      await page.route('**/imprimante-api/temperatures?*format=csv*',async route=>{await new Promise(done=>setTimeout(done,1200));await route.continue();});
      await page.route('**/imprimante-api/files/cloud?**',async route=>{await new Promise(done=>setTimeout(done,1200));await route.fulfill({json:cloudFiles});});
      await page.route('**/imprimante-api/preview',async route=>{await new Promise(done=>setTimeout(done,2500));await route.fulfill({json:{image:null}});});
      await login(page,'summary');
      const measure=await motionOf(page,async()=>{
        await openSection(page,'fleet');
        await expect(page.locator('#monitor-grid [data-monitor-key="cpu"] .monitor-card-value')).toHaveAttribute('data-motion-change','a',{timeout:8000});
      });
      await openSection(page,'statistics');
      await page.waitForTimeout(500);
      const exportBusy=await motionOf(page,()=>page.locator('#temperature-export').click());
      await openSection(page,'history');
      await page.getByRole('button',{name:'Voir le détail',exact:true}).first().click();
      await page.getByRole('button',{name:'Évaluer',exact:true}).click();
      await page.waitForTimeout(300);
      const star=await motionOf(page,()=>page.getByRole('radio',{name:'3 ★',exact:true}).check());
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      const loading=await motionOf(page,async()=>{
        await openSection(page,'files');
        await page.locator('[data-source=cloud]').click();
        await expect(page.locator('#file-rows tr')).toHaveCount(3);
      });
      if(reduced){
        expect([...measure,...exportBusy,...star,...loading]).toEqual([]);
        return;
      }
      expect(measure).toContain('measure-in-a@monitor-card-value');
      expect(exportBusy).toContain('csv-export-pulse@csv-export-icon');
      expect(star).toContain('rating-star-pop@svg');
      expect(loading).toEqual(expect.arrayContaining(['visual-skeleton-sweep@skeleton-piece','file-thumbnail-spin@file-thumbnail']));
    });

    test('connexion en attente, cloche, fenêtres, envoi et chargement des fichiers',async({page})=>{
      const relayed=[];
      await page.exposeFunction('reportMotion',entry=>relayed.push(entry));
      await page.goto('/login');
      await page.waitForTimeout(1500);
      const layers=await page.evaluate(()=>[...new Set(motionLog)]);
      // La réponse est retenue un instant : le bouton reste en attente pendant l’envoi.
      await page.route(/\/login$/,async route=>{
        if(route.request().method()==='POST')await new Promise(done=>setTimeout(done,800));
        await route.continue();
      });
      relayed.length=0;
      await page.getByLabel('Identifiant').fill('admin');
      await page.getByLabel('Mot de passe').fill('ui-fixture-password');
      await page.getByRole('button',{name:'Se connecter',exact:true}).click({noWaitAfter:true});
      await page.waitForTimeout(400);
      const waiting=[...new Set(relayed)];
      await expect(page).toHaveURL(/imprimante\.html$/);
      await page.unroute(/\/login$/);
      await expect(page.locator('#notifications-dot')).toBeVisible();
      await page.waitForTimeout(500);
      const badge=await page.evaluate(()=>[...new Set(motionLog)]);
      await page.locator('[data-tab=overview]').click();
      const backdrop=await motionOf(page,()=>page.locator('#controls-open').click());
      await page.keyboard.press('Escape');
      await page.route('**/imprimante-api/upload',async route=>{await new Promise(done=>setTimeout(done,1500));await route.fulfill({json:{ok:true,message:'Envoi fictif accepté'}});});
      await openSection(page,'upload');
      await page.locator('#upload-form input[type=file]').setInputFiles({name:'fixture.gcode',mimeType:'text/plain',buffer:Buffer.from('G1 X1\n')});
      await page.locator('#upload-form [name=mode]').selectOption('upload');
      await page.locator('#upload-form button[type=submit]').click();
      const sending=await motionOf(page,()=>page.locator('#confirm-dialog').getByRole('button',{name:'Confirmer',exact:true}).click());
      await expect(page.locator('.upload-file')).not.toHaveAttribute('aria-busy','true');
      await page.route('**/imprimante-api/files/cloud?**',async route=>{await new Promise(done=>setTimeout(done,1200));await route.fulfill({json:cloudFiles});});
      await page.route('**/imprimante-api/preview',route=>route.fulfill({json:{image:null}}));
      await openSection(page,'files');
      const listing=await motionOf(page,async()=>{
        await page.locator('[data-source=cloud]').click();
        // L’icône de l’état garde sa pulsation tant que la liste arrive.
        await expect(page.locator('#files-state')).toHaveAttribute('data-visual-state','loading');
      });
      await expect(page.locator('#file-rows tr')).toHaveCount(3);
      if(reduced){
        expect([...layers,...waiting,...badge,...backdrop,...sending,...listing]).toEqual([]);
        return;
      }
      expect(layers).toContain('print-deposit@use');
      expect(waiting).toContain('login-wait@svg');
      expect(badge).toContain('badge-in-a@notifications-dot');
      expect(backdrop).toContain('backdrop-fade@controls-dialog');
      expect(sending).toContain('upload-outline-flow@rect');
      // Avant : l’état passait aussitôt « en attente », sans pulsation.
      expect(listing).toContain('visual-wait-pulse@files-state');
    });
  });
}
