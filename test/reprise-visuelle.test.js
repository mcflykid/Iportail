// Un seul onglet, des données fictives et les composants du portail servis en local.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { presenterVitrine } from '../server/vitrine.js';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const tailles = [[1920,1080],[1280,800],[1024,768],[1080,1920],[768,1024],[699,1777],[430,932],
  [1600,600],[1000,900],[900,1000],[759,1024],[760,1024],[899,1000],[900,800],[1399,900],[1400,900]];
const chrome = await chromiumPourTests();
test('Disques, pastilles et recherche alphabétique dans les deux thèmes', { skip: !chrome }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-ecran-'));
  const app = creerApplication({ modulesActifs: ['airvpn', 'freebox', 'synology', 'serveur'], dossierDonnees: dossier, env: { AUTH_DESACTIVEE: '1', SERVEUR_NOM: 'Orion' }, role: 'prive', annoncesLan: {lire:()=>['imprimante'], arreter(){}}, journal() {} });
  const gerer = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gerer);
  const series = ['SanDisk', 'Disque de secours', 'Disque de travail', 'Archive'].map(nom => ({ nom, unite: 'o/s' }));
  const points = Array.from({ length: 8 }, (_, i) => ({ date: Date.UTC(2026,10,24,i), valeurs: [23841,454322,89999999,675432].map(v => v * (i + 1)) }));
  let lecturesEtat = 0;
  let synologyEnPanne = false;
  app.admin.on('request', (req, res) => {
    const json = data => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    if (req.url === '/temoin') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/app/infobulles-disques.css"><link rel="stylesheet" href="/app/modules/synology/widgets/synology.css"><link rel="stylesheet" href="/admin/app/fenetre-reglages.css"><body><main id="temoin"></main></body></html>');
    if (req.url === '/api/vitrine/' + 'a'.repeat(24)) return json(presenterVitrine({type:'prive-conteneur'}, {cpuPct:18,memoirePct:24}));
    if (synologyEnPanne && req.url === '/admin/api/prive/serveur/synology/baies') return res.writeHead(503).end();
    if (req.url.startsWith('/admin/api/prive/serveur/synology')) return json({
      titre:'Synology DS1813+', mesures:[], disques:[
        {position:1,modele:'WD Red Plus',etat:'ok',temperature:35},
        {position:2,modele:'IronWolf',etat:'attention',temperature:0},
        {position:3,modele:'',etat:'inconnu',temperature:null}]});
    if (req.url === '/admin/api/prive/diagnostic') return json({ sources: {} });
    if (req.url.startsWith('/admin/api/prive/supervision/disques')) return json({ series, points, nomServeur: 'Orion' });
    if (req.url.startsWith('/admin/api/prive/supervision/')) return json({ series: [], points: [], nomServeur: 'Orion' });
    if (req.url === '/admin/api/prive/conteneurs-resume') return json({ demo: true, elements: [], nomServeur: 'Orion' });
    if (req.url.startsWith('/admin/api/prive/appareil/')) {
      lecturesEtat++;
      return json({ etat: req.url.endsWith('/freebox') ? 'ok' : 'hors-ligne' });
    }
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
      if (process.env.MESURE_CSS) {
        await envoyer('DOM.enable');
        await envoyer('CSS.enable');
        await envoyer('CSS.startRuleUsageTracking');
      }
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
        const tuileVerte = iconeApp({label:'Box de test', icone:'/assets/icons/netgear.svg', href:'#'}, {id:'freebox'});
        tuileVerte.dataset.biblioApp = 'freebox';
        const disques = fabriquerWidget({type:'prive-stats-disques',config:{fenetre:'24h'},label:'Disques'}, {w:4,h:6});
        const vitrine = fabriquerWidget({type:'vitrine',label:'Serveur',config:{id:'a'.repeat(24)}},{w:2,h:2});
        vitrine.style.cssText='width:144px;height:144px;position:fixed;right:0;top:0';
        temoin.append(tuile,tuileVerte,disques,vitrine);
        disques.style.cssText='width:min(364px, 85vw);height:min(500px, 55vh);margin:14px';
        for (let i=0;i<5;i++) actualiserPastilles(true, { freebox:'freebox', netgear:'netgear' });
        for(const [i,nom] of ['Aster','Zèbre','Archive'].entries()) {
          modele.apps['temoin'+i]={label:nom,href:'https://example.org/'};
          modele.widgets['temoin'+i]={label:nom,type:'prive-conteneur',config:{conteneur:'temoin'+i}};
        }
        window.fenetreTemoin=creerFenetre({modele:()=>modele, privees:()=>window.pagesPriveesTemoin, ressources:()=>({icones:[]}), conteneursInfos:()=>[], conteneursConnus:()=>[], pageActuelle:()=>0, modifie:()=>false, apresFermeture(){}});
        window.nResize=0; addEventListener('resize',e=>{if(e.isTrusted) nResize++});
      })()`);
      await attendre('!!document.querySelector(".stats-mini path") && !!document.querySelector(".badge-etat.rouge") && !!document.querySelector(".badge-etat.vert")');
      assert.deepEqual(await evaluer(`(() => {
        const logo = document.createElement('article');
        logo.className = 'carte';
        logo.innerHTML = '<header><h3><img class="ctr-icone" alt=""></h3></header>';
        document.body.append(logo);
        const tailles = {
          logoImage: getComputedStyle(logo.querySelector('img')).width,
          iconeApp: getComputedStyle(document.querySelector('.vitrine h3'), '::before').width,
        };
        logo.remove();
        return tailles;
      })()`), { logoImage: '18px', iconeApp: '18px' },
      'les logos d’en-tête qui restent gardent leur taille');
      assert.deepEqual(await evaluer(`(async () => {
        const { fabriquerWidget } = await import('/app/widgets.js');
        return ['disques', 'temperatures', 'cpu', 'memoire', 'conteneurs-sante', 'reseau'].map((suffixe, i) => {
          const type = i === 4 ? 'prive-' + suffixe : 'prive-stats-' + suffixe;
          const label = ['Disques', 'Températures du serveur', 'CPU du serveur', 'Mémoire du serveur', 'Santé des conteneurs', 'Réseau du serveur'][i];
          const carte = fabriquerWidget({ type, label, config: { fenetre: '24h' } }, i < 2 ? {w:4,h:6} : {w:2,h:2});
          carte.style.cssText = 'width:' + (i < 2 ? 300 : 132) + 'px;height:172px;position:fixed;left:0;top:0';
          document.body.append(carte);
          const titre = carte.querySelector('h3 > span');
          const cadre = titre.getBoundingClientRect();
          const texte = document.createRange();
          texte.selectNodeContents(titre);
          const tient = Array.from(texte.getClientRects()).every(r => r.right <= cadre.right + 1 && r.bottom <= cadre.bottom + 1);
          const periode = carte.querySelector('.stats-periode');
          const resultat = [titre.textContent, tient, i < 2 ? periode?.textContent : null, i < 2 && !!carte.querySelector('.stats-machine')];
          carte.remove();
          return resultat;
        });
      })()`), [
        ['Disque E/S', true, '24 h', false],
        ['Disque température', true, '24 h', false],
        ['CPU', true, null, false],
        ['RAM', true, null, false],
        ['Docker', true, null, false],
        ['LAN', true, null, false],
      ]);
      await evaluer(`(async () => {
        const { fabriquerWidget } = await import('/app/widgets.js');
        const carte = fabriquerWidget({ type: 'prive-stats-memoire', label: 'RAM', config: { fenetre: '24h' } }, {w:2,h:2});
        carte.id = 'titre-hote-configure';
        // Visible quelle que soit la machine : une carte hors écran ne lit pas sa source.
        carte.style.cssText = 'width:132px;height:172px;position:fixed;left:0;top:0';
        document.querySelector('#temoin').append(carte);
      })()`);
      await attendre(`document.querySelector('#titre-hote-configure h3 > span')?.textContent === 'RAM · Orion'`);
      await evaluer(`document.querySelector('#titre-hote-configure')?.remove()`);
      await evaluer(`(async () => {
        const { fabriquerWidget } = await import('/app/widgets.js');
        const carte = fabriquerWidget({ type: 'prive-conteneurs-sante', label: 'Santé des conteneurs', config: {} }, {w:2,h:2});
        carte.id = 'titre-docker-hote';
        // Visible quelle que soit la machine : une carte hors écran ne lit pas sa source.
        carte.style.cssText = 'width:132px;height:172px;position:fixed;left:0;top:0';
        document.querySelector('#temoin').append(carte);
      })()`);
      await attendre(`document.querySelector('#titre-docker-hote h3 > span')?.textContent === 'Docker · Orion'`);
      await evaluer(`document.querySelector('#titre-docker-hote')?.remove()`);
      assert.equal(await evaluer(`(async () => {
        const { fabriquerWidget } = await import('/app/widgets.js');
        const carte = fabriquerWidget({ type: 'prive-stats-memoire', label: 'RAM - Serveur Atlas', config: { fenetre: '24h' } }, {w:2,h:2});
        const titre = carte.querySelector('h3 > span');
        const resultat = titre.textContent;
        carte.remove();
        return resultat;
      })()`), 'RAM · Atlas', 'un ancien titre avec nom enregistré conserve ce nom et adopte le séparateur compact');
      assert.equal(await evaluer(`(async () => {
        const { fabriquerWidget } = await import('/app/widgets.js');
        const carte = fabriquerWidget({ type: 'prive-stats-cpu', label: 'Supervision locale', config: { fenetre: '24h' } }, {w:2,h:2});
        const resultat = carte.querySelector('h3 > span').textContent;
        carte.remove();
        return resultat;
      })()`), 'Supervision locale', 'un nom personnalisé reste inchangé');
      assert.equal(lecturesEtat, 2, 'les nouveaux rendus partagent la dernière lecture des appareils associés');
      if (process.env.MESURE_DISQUES) console.log('Nœuds du graphique commun',await evaluer("document.querySelector('.stats-zone').querySelectorAll('*').length"));
      assert.equal(await evaluer("document.querySelector('.stats-zone').childElementCount"), 0, 'Grand graphique caché inutile');
      await evaluer(`(async()=>{
        const {equiperFenetre}=await import('/app/fenetres.js');
        const {installerModaliteEntree}=await import('/app/modalite-entree.js');installerModaliteEntree();
        const { monter } = await import('/app/modules/synology/widgets/synology.js');
        const nas = document.createElement('article');
        nas.className = 'carte verre-reflet';
        monter(nas, {label:'Synology DS1813+',config:{appareil:'synology'}},{w:4,h:2});
        nas.style.cssText='position:fixed;right:8px;top:8px;width:min(364px,calc(100vw - 16px));height:172px';document.body.append(nas);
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
      if (process.env.RECETTE_CAPTURES) {
        await evaluer("document.querySelector('.synology-baies .baie').focus()");
        await mkdir(process.env.RECETTE_CAPTURES, { recursive: true });
        const capture = await envoyer('Page.captureScreenshot', { format: 'png' });
        await writeFile(join(process.env.RECETTE_CAPTURES, 'pastille-et-infobulle.png'), Buffer.from(capture.data, 'base64'));
      }
      assert.deepEqual(await evaluer(`(()=>{
        const baies=document.querySelector('.synology-baies'), cases=baies.querySelectorAll('.baie'), bulle=baies.querySelector('[role=tooltip]');
        const lire=()=>bulle.hidden ? null : Array.from(bulle.children, e=>e.textContent);
        const event=(index,mode)=>cases[index].dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:mode}));
        event(0,'mouse'); const a=lire();
        event(1,'touch'); cases[1].dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'touch'}));
        baies.dispatchEvent(new PointerEvent('pointerleave',{pointerType:'touch'}));
        const b=lire();
        cases[2].focus(); const c=lire();
        cases[3].focus(); const vide=lire();
        cases[3].blur(); baies.closest('.equipement-synology').style.display='none';
        return [a,b,c,vide,cases[0].getAttribute('aria-label')];
      })()`),[['WD Red Plus','Bon état · 35 °C'],['IronWolf','Attention · 0 °C'],
        ['Modèle non communiqué','État inconnu · température inconnue'],['Vide'],'Baie 1 · WD Red Plus · Bon état · 35 °C']);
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
      await envoyer('Emulation.setEmulatedMedia', { features: [
        { name: 'prefers-reduced-motion', value: 'no-preference' },
        { name: 'prefers-reduced-transparency', value: 'no-preference' },
      ] });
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
            const nas=document.querySelector('.equipement-synology');
            nas.style.display='';
            const baie=nas.querySelector('.baie');
            baie.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));
            const bulleNas=document.querySelector('.bulle-disque-flottante[role=tooltip]');
            if (!bulleNas || bulleNas.hidden || getComputedStyle(bulleNas).flexDirection !== 'row' ||
              !dans(bulleNas.getBoundingClientRect(),{left:0,top:0,right:innerWidth,bottom:innerHeight})) problemes.push('Infobulle Synology '+JSON.stringify(bulleNas ? {hidden:bulleNas.hidden,dir:getComputedStyle(bulleNas).flexDirection,rect:bulleNas.getBoundingClientRect().toJSON(),width:innerWidth,height:innerHeight}:null));
            nas.style.display='none';
            for(const carte of document.querySelectorAll('.stats-carte')) {
              const mini=carte.querySelector('svg'),r=mini.getBoundingClientRect();
              if(!dans(r,carte.getBoundingClientRect()) || !r.width || !r.height) problemes.push('Courbe hors carte');
              mini.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+r.width/2,pointerType:'mouse'}));
              const bulle=document.querySelector('.stats-bulle-mini');
              if(!bulle || !dans(bulle.getBoundingClientRect(),{left:0,top:0,right:innerWidth,bottom:innerHeight})) problemes.push('Bulle hors écran');
              mini.dispatchEvent(new PointerEvent('pointerleave'));
              if(document.querySelector('.stats-bulle-mini')) problemes.push('Bulle persistante');
            }
            for (const tuile of document.querySelectorAll('[data-biblio-app] > .tuile')) {
              for(const px of [36,48,56,68,76]) {
                tuile.style.width=px+'px';
                const t=tuile.getBoundingClientRect(), pastille=tuile.querySelector('.badge-etat'), b=pastille.getBoundingClientRect();
                const rouge=pastille.classList.contains('rouge');
                if(b.right<=t.right || b.left>=t.right || b.top>=t.top || b.bottom<=t.top ||
                    Math.abs((b.top+b.bottom)/2-t.top)>7 || Math.abs((b.left+b.right)/2-t.right)>7 ||
                    pastille.textContent!==(rouge?'!':'') || pastille.getAttribute('aria-label')!==(rouge?'ne répond pas':'répond')) {
                  problemes.push((rouge?'Pastille rouge de ':'Pastille verte de ')+px+' px');
                }
              }
            }
            return problemes;
          })()`);
          await evaluer("fenetreTemoin.ouvrir('apps')");
          await attendre('!!document.querySelector("#reglages[open] .ios-gestion-apps")');
          const appsSansRubriques = await evaluer(`(() => {
            const zone = document.querySelector('.ios-gestion-apps');
            const champ = zone.querySelector('input[type=search]');
            return champ && !zone.querySelector('.ios-index, [data-vue-catalogue]');
          })()`);
          if (!appsSansRubriques) anomalies.push('Apps : recherche et liste de gestion simples');
          await evaluer('fenetreTemoin.fermer(false,{immediat:true})');
          // Refonte du 8/12/2026 : Conteneurs n’a plus d’index A-Z ; recherche et filtre en tête, aucun appareil.
          await evaluer("fenetreTemoin.ouvrir('conteneurs')");
          await attendre('!!document.querySelector("#reglages[open] .reg-conteneurs")');
          const conteneursSimples = await evaluer(`(() => {
            const zone = document.querySelector('.ios-detail-contenu');
            return !!zone.querySelector('.reg-outils input[type=search]') && !!zone.querySelector('.reg-filtre') && !zone.querySelector('.ios-index');
          })()`);
          if (!conteneursSimples) anomalies.push('conteneurs : recherche et filtre en tête, sans index');
          if (await evaluer("document.querySelector('.ios-detail-contenu').textContent.includes('Nouvel appareil détecté')")) anomalies.push('Appareil détecté dans Conteneurs');
          await evaluer('fenetreTemoin.fermer(false,{immediat:true})');
          // Appareils et services garde la liste alphabétique et son index.
          await evaluer("fenetreTemoin.ouvrir('appareils')");
          await attendre("!!document.querySelector('#reglages[open] .ios-index button') && document.querySelector('.ios-detail-contenu').textContent.includes('Nouvel appareil détecté')");
          const pb = await evaluer(`(() => {
            const zone=document.querySelector('.ios-detail-contenu'),index=zone.querySelector('.ios-index');
            const outils=zone.querySelector('.reg-outils'),champ=outils?.querySelector('input[type=search]'), actif=index.querySelector('button'), vide=index.querySelector('span');
            const erreurs=[];
            if(!champ || document.querySelector('.ios-onglets-ac') || !(outils.compareDocumentPosition(index)&Node.DOCUMENT_POSITION_FOLLOWING)) erreurs.push('Recherche en tête');
            if(getComputedStyle(index).overflowY==='auto' || getComputedStyle(index).overflowY==='scroll') erreurs.push('Double défilement');
            if(getComputedStyle(zone).scrollbarWidth!=='thin') erreurs.push('Barre épaisse');
            const limite=zone.getBoundingClientRect().left+zone.clientLeft+zone.clientWidth;
            if(index.getBoundingClientRect().right>limite+1) erreurs.push('Index dans la barre de défilement');
            if(getComputedStyle(actif).color===getComputedStyle(vide).color) erreurs.push('Couleurs de l’index');
            if(champ){champ.value='zzzz';champ.dispatchEvent(new Event('input',{bubbles:true}));if(zone.querySelector('.ios-index')) erreurs.push('Filtrage');}
            if(champ){champ.value='';champ.dispatchEvent(new Event('input',{bubbles:true}));}
            const dernier=zone.querySelector('.ios-index button:last-of-type'); dernier?.click();
            if(dernier && document.activeElement.id!==dernier.getAttribute('aria-controls')) erreurs.push('Saut à la lettre');
            return erreurs;
          })()`);
          anomalies.push(...pb.map(v=>'appareils : '+v));
          await evaluer('fenetreTemoin.fermer(false,{immediat:true})');
          await evaluer("fenetreTemoin.ouvrir('langue')");
          await attendre(`!!document.querySelector('#reglages[open] button[aria-label="Fuseau horaire : Europe/Paris"]')`);
          const region = await evaluer(`(() => {
            const bouton = document.querySelector('#reglages button[aria-label="Fuseau horaire : Europe/Paris"]');
            const dialogue = document.querySelector('#reglages');
            const rect = bouton.getBoundingClientRect(), zone = dialogue.getBoundingClientRect();
            return rect.width > 0 && rect.right <= zone.right + 1;
          })()`);
          if (!region) anomalies.push('Réglages de langue et fuseau');
          await evaluer('fenetreTemoin.fermer(false,{immediat:true})');
          await evaluer("fenetreTemoin.ouvrir('journal')");
          await attendre('!!document.querySelector(".journal-lignes button")');
          await pause(320);
          if(process.env.RECETTE_CAPTURES && [430,1280].includes(width)) {
            await mkdir(process.env.RECETTE_CAPTURES,{recursive:true});
            const capture=await envoyer('Page.captureScreenshot',{format:'png'});
            await writeFile(join(process.env.RECETTE_CAPTURES,'journal-'+width+'-'+theme+'.png'),Buffer.from(capture.data,'base64'));
          }
          const journal = await evaluer(`(() => {
            const root=document.querySelector('.journal-prive'), bouton=root.querySelector('.journal-lignes button');
            bouton.click();
            const fiche=root.querySelector('dialog[open]');
            const champs=fiche.textContent;
            fiche.close();
            const visible=!!document.querySelector('[data-destination=journal]') && root.scrollWidth<=root.clientWidth+1;
            window.pagesPriveesTemoin=false; fenetreTemoin.rafraichir();
            const masque=!document.querySelector('.journal-prive,[data-destination=journal]');
            window.pagesPriveesTemoin=true;
            return visible && masque && champs.includes('Adresse IP') && champs.includes('Mode local sans mot de passe');
          })()`);
          if (!journal) anomalies.push('Journal privé');
          await evaluer('fenetreTemoin.fermer(false,{immediat:true})');
          const stable=await evaluer('nResize'); await pause(180);
          if(stable!==await evaluer('nResize')) anomalies.push('Redimensionnement spontané');
          assert.deepEqual([...anomalies,...erreurs,...echecs],[],width+'×'+height+' '+theme);
        }
      }
      synologyEnPanne = true;
      await evaluer(`(async () => {
        const url = performance.getEntriesByType('resource').find((r) => new URL(r.name).pathname === '/app/rafraichissement.js').name;
        (await import(url)).viderSourcesPrivees();
        const { monter } = await import('/app/modules/synology/widgets/synology.js');
        const pages = document.createElement('main');
        pages.id = 'pages';
        const carte = document.createElement('article');
        carte.className = 'carte verre-reflet';
        monter(carte, { label: 'Disques · Synology', config: { source: 'synology' } }, { w: 4, h: 2 });
        carte.id = 'synology-en-panne';
        carte.style.cssText = 'position:fixed;left:8px;top:8px;width:364px;height:172px';
        document.body.append(pages);
        pages.append(carte);
      })()`);
      await attendre("document.querySelector('#synology-en-panne [role=status]')?.textContent === 'Indisponible'");
      const message = await evaluer(`(() => {
        const carte = document.querySelector('#synology-en-panne');
        const zone = carte.getBoundingClientRect();
        const titre = carte.querySelector('header').getBoundingClientRect();
        const texte = document.createRange();
        texte.selectNodeContents(carte.querySelector('[role=status]'));
        const r = texte.getBoundingClientRect();
        return {
          doublon: carte.querySelector('header').textContent.includes('Indisponible'),
          decentre: Math.abs((r.left + r.right - zone.left - zone.right) / 2) > 2 || Math.abs((r.top + r.bottom - titre.bottom - zone.bottom) / 2) > 8,
        };
      })()`);
      assert.deepEqual(message, { doublon: false, decentre: false }, 'Synology indisponible ne montre qu’un message centré');
      if (process.env.MESURE_CSS) {
        const { ruleUsage } = await envoyer('CSS.stopRuleUsageTracking');
        const utilisees = new Set(ruleUsage.filter(regle => regle.used).map(r => [r.styleSheetId, r.startOffset, r.endOffset].join(':'))).size;
        const feuillesTemoin = await evaluer(`(() => {
          const compter = (regles) => Array.from(regles).reduce((n, r) => n + Number(r.type === CSSRule.STYLE_RULE)
            + (r.styleSheet ? compter(r.styleSheet.cssRules) : r.cssRules ? compter(r.cssRules) : 0), 0);
          const noms = ['style.css', 'fenetre-reglages.css'];
          const feuilles = [...document.styleSheets].filter(s => s.href && noms.includes(new URL(s.href).pathname.split('/').at(-1)));
          return feuilles.reduce((n, s) => n + compter(s.cssRules), 0);
        })()`);
        console.log('CSS en recette :', { utilisees, reglesFeuillesTemoin: feuillesTemoin });
      }
    } finally { await navigateur.fermer(); }
  } finally {
    app.admin.closeAllConnections();
    await new Promise(r=>app.admin.close(r));
    await rm(dossier,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
});
