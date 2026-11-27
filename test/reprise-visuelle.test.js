// Un seul onglet, des données fictives et les composants du portail servis en local.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { presenterVitrine } from '../server/vitrine.js';
import { trouverChromium, ouvrirChromium } from '../outils/banc/chromium.mjs';

const tailles = [[1920,1080],[1280,800],[1024,768],[1080,1920],[768,1024],[699,1777],[430,932],
  [1600,600],[1000,900],[900,1000],[759,1024],[760,1024],[899,1000],[900,800],[1399,900],[1400,900]];
const chrome = await trouverChromium();
test('Disques, pastilles et recherche alphabétique dans les deux thèmes', { skip: !chrome }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-ecran-'));
  const app = creerApplication({ dossierDonnees: dossier, env: { AUTH_DESACTIVEE: '1' }, role: 'prive', annoncesLan: {lire:()=>['imprimante'], arreter(){}}, journal() {} });
  const gerer = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gerer);
  const series = ['SanDisk', 'Disque de secours', 'Disque de travail', 'Archive'].map(nom => ({ nom, unite: 'o/s' }));
  const points = Array.from({ length: 8 }, (_, i) => ({ date: Date.UTC(2026,10,24,i), valeurs: [23841,454322,89999999,675432].map(v => v * (i + 1)) }));
  app.admin.on('request', (req, res) => {
    const json = data => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    if (req.url === '/temoin') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/admin/app/fenetre-reglages.css"><body><main id="temoin"></main></body></html>');
    if (req.url === '/api/vitrine/' + 'a'.repeat(24)) return json(presenterVitrine({type:'prive-conteneur'}, {cpuPct:18,memoirePct:24}));
    if (req.url.startsWith('/admin/api/prive/serveur/synology')) return json({
      titre:'Synology DS1813+', mesures:[], disques:[
        {position:1,modele:'WD Red Plus',etat:'ok',temperature:35},
        {position:2,modele:'IronWolf',etat:'ok',temperature:38},
        {position:3,modele:'',etat:'inconnu',temperature:null}]});
    if (req.url === '/admin/api/prive/diagnostic') return json({ sources: {} });
    if (req.url.startsWith('/admin/api/prive/supervision/disques')) return json({ series, points });
    if (req.url.startsWith('/admin/api/prive/appareil/')) return json({ etat: 'hors' });
    return gerer(req,res);
  });
  try {
    await new Promise(r => app.admin.listen(0,'127.0.0.1',r));
    const origine = 'http://127.0.0.1:' + app.admin.address().port;
    const profil = join(dossier, 'chrome');
    await mkdir(profil);
    const navigateur = await ouvrirChromium(chrome, profil, origine);
    const { appeler: envoyer, evaluer, erreurs, echecs } = navigateur;
    try {
      const attendre = async (expr) => {
        for (let i=0; i<100; i++) { if (await evaluer(expr)) return; await pause(35); }
        throw new Error('Élément attendu : ' + expr + ' · ' + await evaluer('document.querySelector(".journal-prive [role=status],.ios-titre-barre")?.textContent') + ' · ' + [...erreurs,...echecs].join(', '));
      };
      const session = app.auth.creerSession();
      await envoyer('Network.setCookie',{url:origine,name:app.auth.nomCookie,value:session.jeton});
      await fetch(origine+'/');
      await envoyer('Page.navigate',{url:origine+'/temoin'});
      await envoyer('Page.bringToFront');
      await envoyer('Emulation.setFocusEmulationEnabled',{enabled:true});
      await attendre('document.readyState === "complete" && !!document.querySelector("#temoin")');
      await evaluer(`(async()=>{
        const { fabriquerWidget } = await import('/app/widgets.js');
        const { iconeApp } = await import('/app/affichage.js');
        const { actualiserPastilles } = await import('/app/pastilles-appareils.js');
        const { creerFenetre } = await import('/admin/app/fenetre-reglages.js');
        const connexion = performance.getEntriesByType('resource').find(r=>r.name.includes('/app/connexion.js?v='));
        const { setCsrf } = await import(connexion?.name || '/app/connexion.js');
        setCsrf('session-de-test'); window.pagesPriveesTemoin = true;
        const modele = await (await fetch('/admin/api/disposition')).json();
        for(const [k,w] of Object.entries(modele.widgets)) if(w.config?.appareil==='imprimante') delete modele.widgets[k];
        const temoin = document.querySelector('#temoin');
        const tuile = iconeApp({label:'NetGear GS308E', icone:'/assets/icons/netgear.svg', href:'#'}, {id:'netgear'});
        tuile.dataset.biblioApp = 'netgear';
        const disques = fabriquerWidget({type:'prive-stats-disques',config:{fenetre:'24h'},label:'Disques'}, {w:4,h:6});
        const vitrine = fabriquerWidget({type:'vitrine',label:'Serveur',config:{id:'a'.repeat(24)}},{w:2,h:2});
        vitrine.style.cssText='width:144px;height:144px;position:fixed;right:0;top:0';
        temoin.append(tuile,disques,vitrine);
        disques.style.cssText='width:min(364px, 85vw);height:min(500px, 55vh);margin:14px';
        actualiserPastilles(true);
        for(const [i,nom] of ['Aster','Zèbre','Archive'].entries()) {
          modele.apps['temoin'+i]={label:nom,href:'https://example.org/'};
          modele.widgets['temoin'+i]={label:nom,type:'prive-conteneur',config:{conteneur:'temoin'+i}};
        }
        window.fenetreTemoin=creerFenetre({modele:()=>modele, privees:()=>window.pagesPriveesTemoin, ressources:()=>({icones:[]}), conteneursInfos:()=>[], conteneursConnus:()=>[], pageActuelle:()=>0, modifie:()=>false, apresFermeture(){}});
        window.nResize=0; addEventListener('resize',e=>{if(e.isTrusted) nResize++});
      })()`);
      await attendre('!!document.querySelector(".stats-mini path") && !!document.querySelector(".badge-etat")');
      if (process.env.MESURE_DISQUES) console.log('Nœuds du graphique commun',await evaluer("document.querySelector('.stats-zone').querySelectorAll('*').length"));
      assert.equal(await evaluer("document.querySelector('.stats-zone').childElementCount"), 0, 'Grand graphique caché inutile');
      await evaluer(`(async()=>{
        const {equiperFenetre}=await import('/app/fenetres.js');
        const {installerModaliteEntree}=await import('/app/modalite-entree.js');installerModaliteEntree();
        const {equipementServeur}=await import('/app/widgets-maison.js');
        const nas=equipementServeur({label:'Synology DS1813+',config:{machine:'synology'}},{w:4,h:2});
        nas.style.cssText='position:fixed;left:180px;top:0;width:330px;height:165px';document.body.append(nas);
        const dossier=document.createElement('div');dossier.className='dossier-grille';dossier.id='focus-retour-temoin';
        dossier.style.cssText='position:fixed;top:8px;left:8px;z-index:20';
        const bouton=document.createElement('button');bouton.className='app';bouton.textContent='Ouvrir';
        const tuile=document.createElement('span');tuile.className='tuile';bouton.append(tuile);dossier.append(bouton);document.body.append(dossier);
        bouton.onclick=()=>{
          const fenetre=document.createElement('dialog'), barre=document.createElement('header');fenetre.append(barre);document.body.append(fenetre);
          fenetre.addEventListener('close',()=>{fenetre.remove();bouton.focus({preventScroll:true})},{once:true});
          equiperFenetre(fenetre,barre,{id:'focus-test',titre:'Essai',source:bouton,conserver:false});
        };
      })()`);
      await attendre("document.querySelectorAll('.synology-baies .baie').length===8");
      assert.deepEqual(await evaluer(`(()=>{
        const baies=document.querySelector('.synology-baies'), cases=baies.querySelectorAll('.baie'), bulle=baies.querySelector('[role=tooltip]');
        const event=(index,mode)=>cases[index].dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:mode}));
        event(0,'mouse'); const a=bulle.querySelector('strong').textContent;
        event(1,'touch'); cases[1].dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'touch'}));
        baies.dispatchEvent(new PointerEvent('pointerleave',{pointerType:'touch'}));
        const b=!bulle.hidden && bulle.querySelector('strong').textContent;
        cases[2].focus(); const c=bulle.querySelector('strong').textContent;
        cases[3].focus(); const vide=bulle.textContent;
        baies.closest('.equipement-synology').remove();return [a,b,c,vide];
      })()`),['Baie 1 · WD Red Plus','Baie 2 · IronWolf','Baie 3 · Modèle non communiqué','Baie 4Baie vide']);
      const cliquerTemoin = await evaluer("(()=>{const r=document.querySelector('#focus-retour-temoin button').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
      for (const type of ['mousePressed','mouseReleased']) {
        await envoyer('Input.dispatchMouseEvent',{type,...cliquerTemoin,button:'left',clickCount:1});
      }
      await attendre('!!document.querySelector("dialog[open]")');
      const touche=async (key,numero)=>{
        for (const type of ['rawKeyDown','keyUp']) await envoyer('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:numero});
      };
      await touche('Escape',27);
      await attendre('!document.querySelector("dialog[open]")');
      const etatFocus=() => evaluer(`(()=>{
        const a=document.querySelector('#focus-retour-temoin button');
        return [document.documentElement.dataset.entree,a===document.activeElement,getComputedStyle(a.firstElementChild).boxShadow];
      })()`);
      assert.deepEqual(await etatFocus(),['pointeur',true,'none']);
      await touche('Tab',9);
      await evaluer("document.querySelector('#focus-retour-temoin button').focus()");
      const [modalite,focus,ombre]=await etatFocus();assert.equal(modalite,'clavier');assert.ok(focus);assert.notEqual(ombre,'none');
      await envoyer('Emulation.setTouchEmulationEnabled',{enabled:true});
      const toucher=async ({x,y})=>{
        await envoyer('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
        await envoyer('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      };
      await toucher(cliquerTemoin);
      await attendre('!!document.querySelector("dialog[open]")');
      await pause(400);
      const retour=await evaluer("(()=>{const r=document.querySelector('dialog[open] .trait-accueil').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
      await toucher(retour);
      await attendre('!document.querySelector("dialog[open]")');
      assert.deepEqual(await etatFocus(),['pointeur',true,'none']);
      await envoyer('Emulation.setTouchEmulationEnabled',{enabled:false});
      await evaluer("document.querySelector('#focus-retour-temoin').remove()");
      // Utiliser le moteur natif pour vérifier la capture, la destination et la remise en état du dialogue.
      await envoyer('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
      assert.deepEqual(await evaluer(`(async()=>{
        const {depuisIcone}=await import('/app/transition-app.js');
        const icone=document.querySelector('[data-biblio-app] .tuile'), cible=document.createElement('dialog');
        document.body.append(cible); cible.showModal();
        const native=document.startViewTransition.bind(document);
        let t; document.startViewTransition=(f)=>t=native(f);
        try {
          const entree=depuisIcone(icone,cible);
          await t.ready;
          const destination=getComputedStyle(cible).viewTransitionName;
          await t.finished;
          return [Boolean(entree), destination, !!cible.style.viewTransitionName, document.documentElement.classList.contains('transition-app')];
        } finally {delete document.startViewTransition;cible.close();cible.remove();}
      })()`),[true,'ouverture-depuis-icone',false,false]);
      assert.deepEqual(await evaluer(`(()=>{
        const dock=document.createElement('div');dock.id='dock';document.body.append(dock);
        const surface=getComputedStyle(dock).backdropFilter, commande=getComputedStyle(document.querySelector('.tuile')).backdropFilter;
        document.body.classList.add('transparence-reduite');
        const reduite=getComputedStyle(dock).backdropFilter;
        document.body.classList.remove('transparence-reduite');dock.remove();
        return [surface.includes('blur('),commande.includes('blur('),reduite];
      })()`),[true,true,'none']);
      await attendre("document.querySelector('.vitrine-valeurs').textContent.includes('18 %')");
      const contenuPublic = await evaluer(`(() => {
        const vue=document.querySelector('.vitrine');
        return [vue.textContent.includes('Processeur'), vue.textContent.includes('24 %'), !vue.querySelector('a,button')];
      })()`);
      assert.deepEqual(contenuPublic,[true,true,true]);
      const matrice=process.env.RECETTE_TOUTES_TAILLES ? tailles : [[1280,800],[430,932]];
      for (const [width,height] of matrice) {
        await envoyer('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
        for (const theme of ['light','dark']) {
          await envoyer('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:theme},{name:'prefers-reduced-motion',value:'reduce'}]});
          await evaluer('document.body.classList.toggle("sombre",matchMedia("(prefers-color-scheme: dark)").matches)');
          await pause(120);
          const anomalies = await evaluer(`(() => {
            const problemes=[];
            const dans=(a,b)=>a.left>=b.left-1 && a.right<=b.right+1 && a.top>=b.top-1 && a.bottom<=b.bottom+1;
            for(const carte of document.querySelectorAll('.stats-carte')) {
              const mini=carte.querySelector('svg'),r=mini.getBoundingClientRect();
              if(!dans(r,carte.getBoundingClientRect()) || !r.width || !r.height) problemes.push('Courbe hors carte');
              mini.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+r.width/2,pointerType:'mouse'}));
              const bulle=document.querySelector('.stats-bulle:not([popover])');
              if(!bulle || !dans(bulle.getBoundingClientRect(),carte.closest('.prive-stats').getBoundingClientRect())) problemes.push('Bulle hors widget');
              mini.dispatchEvent(new PointerEvent('pointerleave'));
              if(document.querySelector('.stats-bulle:not([popover])')) problemes.push('Bulle persistante');
            }
            const tuile=document.querySelector('[data-biblio-app] > .tuile');
            for(const px of [36,48,56,68,76]) {
              tuile.style.width=px+'px'; const t=tuile.getBoundingClientRect(), b=document.querySelector('.badge-etat').getBoundingClientRect();
              if(Math.abs(t.right-b.right)>4 || Math.abs(t.bottom-b.bottom)>4) problemes.push('Pastille de '+px+' px');
            }
            return problemes;
          })()`);
          for(const rubrique of ['apps','conteneurs']) {
            await evaluer('fenetreTemoin.ouvrir('+JSON.stringify(rubrique)+')');
            await attendre('!!document.querySelector("#reglages[open] .ios-index button")');
            if (rubrique === 'conteneurs') await attendre("document.querySelector('.ios-detail-contenu').textContent.includes('Nouvel appareil détecté')");
            const pb = await evaluer(`(() => {
              const zone=document.querySelector('.ios-detail-contenu'),index=zone.querySelector('.ios-index');
              const champ=zone.querySelector(':scope > :first-child input[type=search]'), actif=index.querySelector('button'), vide=index.querySelector('span');
              const erreurs=[];
              if(!champ || document.querySelector('.ios-onglets-ac')) erreurs.push('Recherche en tête');
              if(getComputedStyle(index).overflowY==='auto' || getComputedStyle(index).overflowY==='scroll') erreurs.push('Double défilement');
              if(getComputedStyle(actif).color===getComputedStyle(vide).color) erreurs.push('Couleurs de l’index');
              if(champ){champ.value='zzzz';champ.dispatchEvent(new Event('input',{bubbles:true}));if(zone.querySelector('.ios-index')) erreurs.push('Filtrage');}
              if(champ){champ.value='';champ.dispatchEvent(new Event('input',{bubbles:true}));}
              const dernier=zone.querySelector('.ios-index button:last-of-type'); dernier?.click();
              if(dernier && document.activeElement.id!==dernier.getAttribute('aria-controls')) erreurs.push('Saut à la lettre');
              return erreurs;
            })()`);
            anomalies.push(...pb.map(v=>rubrique+' : '+v));
            await evaluer('fenetreTemoin.fermer(false,{immediat:true})');
          }
          await evaluer("fenetreTemoin.ouvrir('journal')");
          await attendre('!!document.querySelector(".journal-lignes details")');
          await pause(320);
          if(process.env.RECETTE_CAPTURES && [430,1280].includes(width)) {
            await mkdir(process.env.RECETTE_CAPTURES,{recursive:true});
            const capture=await envoyer('Page.captureScreenshot',{format:'png'});
            await writeFile(join(process.env.RECETTE_CAPTURES,'journal-'+width+'-'+theme+'.png'),Buffer.from(capture.data,'base64'));
          }
          const journal = await evaluer(`(() => {
            const root=document.querySelector('.journal-prive'), fiche=root.querySelector('details');
            fiche.open=true;
            const champs=fiche.textContent;
            const visible=!!document.querySelector('[data-destination=journal]') && root.scrollWidth<=root.clientWidth+1;
            window.pagesPriveesTemoin=false; fenetreTemoin.rafraichir();
            const masque=!document.querySelector('.journal-prive,[data-destination=journal]');
            window.pagesPriveesTemoin=true;
            return visible && masque && champs.includes('Adresse IP') && champs.includes('Visiteur anonyme');
          })()`);
          if (!journal) anomalies.push('Journal privé');
          await evaluer('fenetreTemoin.fermer(false,{immediat:true})');
          const stable=await evaluer('nResize'); await pause(180);
          if(stable!==await evaluer('nResize')) anomalies.push('Redimensionnement spontané');
          assert.deepEqual([...anomalies,...erreurs,...echecs],[],width+'×'+height+' '+theme);
        }
      }
    } finally { await navigateur.fermer(); }
  } finally {
    app.admin.closeAllConnections();
    await new Promise(r=>app.admin.close(r));
    await rm(dossier,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
});
