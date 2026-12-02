import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from '../../server/index.js';
import { CODE_IGNOREE, navigateurExige } from '../navigateur.mjs';

const cache=join(homedir(),'Library/Caches/ms-playwright');
const installations=await readdir(cache).catch(()=>[]);
const chemins=[process.env.CHROMIUM_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', ...installations.filter(n=>/^chromium-\d+$/.test(n)).sort().reverse().map(n=>join(cache,n,
    'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'))].filter(Boolean);
let chrome;
for(const chemin of chemins) { try { await access(chemin,1); chrome=chemin; break; } catch { /* candidat suivant */ } }
if(!chrome) {
  if (process.env.RECETTE_SANS_NAVIGATEUR === '1' && !navigateurExige()) {
    console.log('IGNORÉE · Banc des interfaces : RECETTE_SANS_NAVIGATEUR=1, rien n’a été vérifié (Chromium indisponible).');
    process.exitCode = CODE_IGNOREE;
  } else {
    console.error('ÉCHEC · Banc des interfaces : Chromium indisponible, CHROMIUM_BIN permet de préciser son chemin.');
    process.exitCode = 1;
  }
} else {
  const travail=await mkdtemp(join(tmpdir(),'nexus-banc-'));
  const donnees=join(travail,'donnees'), fichiers=join(travail,'fichiers');
  const captureDir=new URL('../../docs/captures-banc/',import.meta.url);
  await mkdir(captureDir,{recursive:true});
  await mkdir(join(fichiers,'Dossier de démonstration'),{recursive:true});
  await writeFile(join(fichiers,'Notes de démonstration.txt'),'Contenu fictif pour l’éditeur de texte.');
  const app=creerApplication({ dossierDonnees:donnees, role:'prive', env:{ AUTH_DESACTIVEE:'1', FICHIERS_RACINE:fichiers }, journal() {} });
  const gerer=app.admin.listeners('request')[0];
  app.admin.removeListener('request',gerer);
  const js=await readFile(new URL('mesurer.js',import.meta.url));
  app.admin.on('request',(req,res)=>{
    if(req.url==='/__mesure.js') return res.writeHead(200,{'Content-Type':'text/javascript'}).end(js);
    if(req.url==='/admin/api/prive/scenes') return res.writeHead(200,{'Content-Type':'application/json'}).end('{"elements":[{"id":"lecture","nom":"Soirée de démonstration"}]}');
    if(req.url==='/api/partage/AAAAAAAAAAAAAAAAAAAAAA/info') return res.writeHead(200,{'Content-Type':'application/json'}).end('{"nom":"Dossier de démonstration","protege":true,"acces":false,"type":"dossier"}');
    if(req.url==='/api/meteo') return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({ville:'Ville fictive',temperature:18}));
    return gerer(req,res);
  });
  let navigateur, socket;
  try {
    await new Promise((resolve)=>app.admin.listen(0,'127.0.0.1',resolve));
    const origine='http://127.0.0.1:'+app.admin.address().port;
    navigateur=spawn(chrome,['--headless','--disable-background-networking','--disable-extensions','--no-first-run',
      '--remote-debugging-port=0','--user-data-dir='+travail+'/chrome','about:blank'],{stdio:'ignore'});
    let fichier;
    for(let essai=0;essai<80&&!fichier;essai++) {
      fichier=await readFile(join(travail,'chrome','DevToolsActivePort'),'utf8').catch(()=>null);
      if(!fichier) await pause(100);
    }
    if(!fichier) throw new Error('Chromium ne démarre pas');
    const port=Number(fichier.split('\n')[0]);
    const [page]=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    socket=new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{ socket.addEventListener('open',resolve,{once:true}); socket.addEventListener('error',reject,{once:true}); });
    let id=0, compte={console:0,externe:0};
    const attentes=new Map();
    const appeler=(method,params={})=>new Promise((resolve,reject)=>{
      const no=++id;
      const limite=setTimeout(()=>{ attentes.delete(no); reject(new Error('Délai navigateur')); },8000);
      attentes.set(no,{resolve,reject,limite}); socket.send(JSON.stringify({id:no,method,params}));
    });
    socket.addEventListener('message',({data})=>{
      const r=JSON.parse(data);
      const attente=attentes.get(r.id);
      if(attente){ clearTimeout(attente.limite); attentes.delete(r.id); if(r.error) attente.reject(new Error(r.error.message)); else attente.resolve(r.result); }
      if(r.method==='Runtime.exceptionThrown') compte.console++;
      if(r.method==='Log.entryAdded' && r.params.entry.level==='error') compte.console++;
      if(r.method==='Fetch.requestPaused'){
        const url=r.params.request.url;
        const permis=url.startsWith(origine+'/')||/^(data|blob):/.test(url);
        if(!permis) compte.externe++;
        void appeler(permis?'Fetch.continueRequest':'Fetch.failRequest',{requestId:r.params.requestId,...(permis?{}:{errorReason:'BlockedByClient'})}).catch(()=>{});
      }
    });
    for(const d of ['Page','Runtime','DOM','CSS','Log','Fetch','Accessibility']) await appeler(d+'.enable');
    const evaluer=async(expression)=>{
      const r=await appeler('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
      if(r.exceptionDetails) throw new Error('Scénario non exécuté');
      return r.result.value;
    };
    const clic=(texte,zone='dialog[open]')=>`[...document.querySelectorAll(${JSON.stringify(zone+' button')})].find(e=>e.textContent.trim()===${JSON.stringify(texte)})?.click()`;
    const fichiersOuverts=`(async()=>{localStorage.removeItem('nexus-fichiers-vue');await import('/app/dom.js').then(({el})=>document.head.append(el('link',{rel:'stylesheet',href:'/app/modules/fichiers/fichiers.css'})));await (await import('/app/modules/fichiers/fichiers.js')).ouvrirFichiers()})()`;
    const bibliotheque=`(async()=>{const m=await import('/app/affichage.js'); const vue=document.querySelector('.bibliotheque');
      const pages=document.querySelector('#pages'); if(vue){pages.scrollTo({left:Number(vue.dataset.bibliotheque)*pages.clientWidth,behavior:'instant'});m.majPoints()}})()`;
    const ouvrirReglages=`document.querySelector('[data-systeme=reglages],[data-dock=reglages]')?.click()`;
    const scenarios=[
      ['accueil','/',null,null],
      ['plex','/',`(async()=>{const {rendreLecture}=await import('/app/widget-lecture.js');const {el}=await import('/app/dom.js');const g=document.querySelector('main');
        g.replaceChildren(el('article',{classe:'carte lecture-ios t-grand'},rendreLecture({lectures:[
        {titre:'Film de démonstration',sousTitre:'Un sous-titre',progression:30,etat:'lecture'},
        {titre:'Deuxième film',progression:60,etat:'pause'}]},'grand',0,()=>{})));})()`,'.lecture-ios .lec-nav'],
      ['fichiers-editeur','/',`(async()=>{await ${fichiersOuverts}; await new Promise(r=>setTimeout(r,130));
        [...document.querySelectorAll('.fi-plus')].find(e=>e.closest('.fi-ligne')?.textContent.includes('Notes'))?.click();${clic('Modifier','.fi-menu')}})()`,'.fi-editeur'],
      ['fichiers-liste','/',fichiersOuverts,'.fichiers-fenetre'],
      ...[['icones','Icônes'],['colonnes','Colonnes'],['selection','Sélectionner'],['corbeille','Corbeille'],['partages','Partages']]
        .map(([n,t])=>['fichiers-'+n,'/',`(async()=>{await ${fichiersOuverts}; await new Promise(r=>setTimeout(r,100)); ${clic(t)}})()`,'.fichiers-fenetre']),
      ...['Pièces','Caméras','Appareils','Réglages'].map((t,i)=>['maison-'+i,'/',`(async()=>{await (await import('/app/modules/maison/maison.js')).ouvrirMaison({autorise:()=>true});${clic(t)}})()`,'.maison-fenetre']),
      ...['general','accessibilite','apparence','notifications','accueil','apps','conteneurs'].map(p=>[
        'reglages-'+p,'/',`(async()=>{${ouvrirReglages}; await new Promise(r=>setTimeout(r,250));document.querySelector('#reglages [data-destination="${p}"]')?.click()})()`,
        '#reglages:not([hidden]) .ios-detail-contenu']),

      ['editeur','/',`(async()=>{const {el}=await import('/app/dom.js'); document.head.append(el('link',{rel:'stylesheet',href:'/admin/app/editeur.css'}));
        const disposition=await (await fetch('/admin/api/disposition')).json();
        (await import('/admin/app/editeur.js')).lancerEditeur({disposition,demarrerEnEdition:true,surFin(){},verrouiller(){}});})()`,'.edition'],
      ['bibliotheque','/',bibliotheque,'.bibliotheque-active'],
      ['bibliotheque-alphabetique','/',`(async()=>{await ${bibliotheque};const champ=document.querySelector('.biblio-recherche input');
        champ?.focus(); champ?.dispatchEvent(new Event('input',{bubbles:true}));})()`,'.bibliotheque-active'],
      ['partage','/partage/AAAAAAAAAAAAAAAAAAAAAA',null,null],['ancien-lien','/share/banc-demo',null,null],
    ];
    const configurations=[
      [360,'light',false,false,false,1.4],[768,'dark',false,true,true,.85],
      [1024,'light',true,false,true,1.4],[1440,'dark',true,true,false,.85],
    ];
    const rapport=[];
    for(const [largeur,theme,contraste,transparence,mouvement,texte] of configurations) {
      await appeler('Emulation.setDeviceMetricsOverride',{width:largeur,height:900,deviceScaleFactor:1,mobile:false});
      await appeler('Emulation.setEmulatedMedia',{features:[
        {name:'prefers-color-scheme',value:theme},{name:'prefers-contrast',value:contraste?'more':'no-preference'},
        {name:'prefers-reduced-transparency',value:transparence?'reduce':'no-preference'},
        {name:'prefers-reduced-motion',value:mouvement?'reduce':'no-preference'},
      ]});
      if(process.env.BANC_LARGEUR && Number(process.env.BANC_LARGEUR)!==largeur) continue;
      for(const [nom,route,ouvrir,attendu] of scenarios) {
        if(process.env.BANC_VUE && !nom.startsWith(process.env.BANC_VUE)) continue;
        compte={console:0,externe:0};
        try {
          await appeler('Page.navigate',{url:origine+route});
          await pause(120);
          const {frameTree}=await appeler('Page.getFrameTree');
          const {styleSheetId}=await appeler('CSS.createStyleSheet',{frameId:frameTree.frame.id});
          const appliquer=`(await import('/app/affichage.js')).appliquerAccessibilite(${JSON.stringify({
            tailleTexte:Math.round(texte*100),contraste,transparenceReduite:transparence,animations:mouvement})})`;
          if(route==='/') await evaluer('(async()=>{'+appliquer+'})()');
          const ajuster='html { --echelle-texte:'+texte+' !important; }';
          await appeler('CSS.setStyleSheetText',{styleSheetId,text:ajuster});
          if(ouvrir) await evaluer(ouvrir);
          if(route==='/') await evaluer('(async()=>{'+appliquer+'})()');
          await pause(145);
          if(attendu && !(await evaluer(`Boolean(document.querySelector(${JSON.stringify(attendu)}))`))) {
            if(nom==='editeur' && await evaluer("Boolean(document.querySelector('.avis')?.textContent.includes('Agrandissez la fenêtre'))")) {
              rapport.push({nom,largeur,theme,texte,contraste,transparence,mouvement,anomalies:[],note:'Édition indisponible sur cette grille, message attendu présent.'});
              continue;
            }
            throw new Error('Vue non atteinte');
          }
          const {anomalies,textes,styles}=await evaluer("import('/__mesure.js').then(m=>m.mesurer())");
          const pictos=await appeler('Accessibility.getFullAXTree');
          for(const n of pictos.nodes) if(!n.ignored&&['button','link','tab'].includes(n.role?.value)&&!n.name?.value) anomalies.push({type:'nom AX absent',element:n.role.value});
          if(await evaluer("Boolean(document.querySelector('dialog[open]'))")){
            for(let k=0;k<4;k++){
              await appeler('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
              await appeler('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
              const f=await evaluer("({ dedans: !!document.activeElement?.closest('dialog[open]'), visible: document.activeElement?.matches(':focus-visible') })");
              if(!f.dedans||!f.visible){ anomalies.push({type:'focus au clavier à vérifier',element:'dialog'}); break; }
            }
          }
          await appeler('CSS.setStyleSheetText',{styleSheetId,text:ajuster+' * { -webkit-text-fill-color: transparent !important; text-shadow:none !important; }'});
          const fond=await appeler('Page.captureScreenshot',{format:'png'});
          const ratios=await evaluer(`import('/__mesure.js').then(m=>m.mesurerContraste("data:image/png;base64,${fond.data}",${JSON.stringify(textes)}))`);
          await appeler('CSS.setStyleSheetText',{styleSheetId,text:ajuster});
          anomalies.push(...ratios);
          if(styles) anomalies.push({type:'attributs style à relire',element:'page',mesure:styles});
          if(compte.console) anomalies.push({type:'erreur navigateur',element:'page',mesure:compte.console});
          if(compte.externe) anomalies.push({type:'requête externe bloquée',element:'page',mesure:compte.externe});
          const uniques=[...new Map(anomalies.map((a)=>[a.type+'|'+a.element,a])).values()];
          const entree={nom,largeur,theme,texte,contraste,transparence,mouvement,anomalies:uniques};
          if(uniques.length && largeur===360) {
            const capture=await appeler('Page.captureScreenshot',{format:'jpeg',quality:68});
            entree.capture=nom+'-'+largeur+'.jpg';
            await writeFile(new URL(entree.capture,captureDir),Buffer.from(capture.data,'base64'));
          }
          rapport.push(entree);
        } catch (e) { rapport.push({nom,largeur,theme,incomplet:e.message}); }
      }
    }
    await writeFile(process.env.BANC_SORTIE || new URL('releve.json',captureDir),JSON.stringify(rapport,null,2)+'\n');
    console.log(JSON.stringify({cas:rapport.length,incomplets:rapport.filter(r=>r.incomplet).length,anomalies:rapport.reduce((n,r)=>n+(r.anomalies?.length??0),0)}));
    if(rapport.some(r=>r.incomplet||r.anomalies?.length)) process.exitCode=1;
  } finally {
    socket?.close(); navigateur?.kill(); app.admin.closeAllConnections(); await new Promise((resolve)=>app.admin.close(resolve));
    await rm(travail,{recursive:true,force:true,maxRetries:4,retryDelay:100});
  }
}
