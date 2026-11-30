import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { verifierMiseEnLigne } from '../outils/recette/verifier-mise-en-ligne.mjs';

test('la recette détecte les écarts publics et SSH sans les recopier', async (t) => {
  let mode = 'normal';
  const s = createServer((req,res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png' };
    const e = (code, type, texte) => res.writeHead(code, {
      'content-type': types[type], 'cache-control': mode === 'cdnetfond' && path.startsWith('/app/') ? 'public, max-age=14400' : 'no-store', 'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex', 'x-content-type-options': 'nosniff',
      ...(mode === 'csp' ? {} : { 'content-security-policy': "default-src 'none'; script-src 'self'; frame-ancestors 'none'" }),
    }).end(texte);
    if (!['GET','HEAD'].includes(req.method)) return e(405,'json','{}');
    if (path === '/') return e(200,'html','<link href="/app/style.css?v=1234abcd"><script src="/app/main.js?v=1234abcd"></script>');
    if (path === '/health') return e(200,'json','{"ok":true}');
    if (path === '/api/disposition') return e(200,'json',JSON.stringify({ pages:[], dock:[], apps:{}, reglages:{ fond:mode === 'cdnetfond' ? {mode:'image',chemin:'/assets/fond/fond.png'} : '/assets/fond/fond.png' },
      widgets:mode==='prive'?{ demo:{type:'prive-test'} }:{} }));
    if (path === '/app/main.js') return e(200,'js',"import './dom.js';");
    if (path === '/app/dom.js') return e(200,'js','');
    if (path === '/app/style.css') return e(200,'css','');
    if (path.startsWith('/assets/')) return e(200,'png','');
    if (path.startsWith('/admin/')) return e(mode==='admin'?200:401,'json','{}');
    if (mode==='partages' && path.startsWith('/partage/')) return e(200,'html','');
    if (mode==='partages' && path.startsWith('/share/')) return e(410,'html','');
    return e(404,'json','{}');
  });
  await new Promise((resolve) => s.listen(0,'127.0.0.1',resolve));
  t.after(() => { s.closeAllConnections(); s.close(); });
  const adresse='http://127.0.0.1:'+s.address().port;
  mode='cdnetfond';
  assert.equal((await verifierMiseEnLigne({adresse})).ok,true);
  mode='normal';
  const lireServeur=async()=>({portail:true,redemarrages:true,image:true,precedent:true,piles:true,cloudflare:true,disque:true,secret:'factice-prive'});
  const normal=await verifierMiseEnLigne({adresse,version:'1234abcd',lireServeur});
  assert.equal(normal.ok,true,JSON.stringify(normal));
  assert.doesNotMatch(JSON.stringify(normal),/factice-prive|127\.0\.0\.1/);
  assert.equal((await verifierMiseEnLigne({adresse,version:'1234abce'})).ok,false);
  for(mode of ['prive','admin','csp']) assert.equal((await verifierMiseEnLigne({adresse})).ok,false,mode);
  mode='partages';
  assert.equal((await verifierMiseEnLigne({adresse,partages:true})).ok,true);
  assert.equal((await verifierMiseEnLigne({adresse})).ok,false);
  assert.equal((await verifierMiseEnLigne({adresse,partages:true,lireServeur:async()=>({portail:false})})).ok,false);
});
