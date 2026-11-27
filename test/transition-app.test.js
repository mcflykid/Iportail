import test from 'node:test';
import assert from 'node:assert/strict';
import { depuisIcone } from '../web/public/transition-app.js';

function element(){
  const noms=new Set();
  return {isConnected:true,getBoundingClientRect:()=>({width:48}),contains:()=>false,
    classList:{add:n=>noms.add(n),remove:n=>noms.delete(n),contains:n=>noms.has(n)},
    style:{removeProperty(){delete this.viewTransitionName;}}};
}
test('Ouverture immédiate en mouvement réduit ou sans API, lien de l’icône à la fenêtre sinon',async()=>{
  const icone=element(), fenetre=element(), corps=element(), racine=element();
  const ancien=globalThis.document, media=globalThis.matchMedia;
  try {
    globalThis.document={body:corps,documentElement:racine}; globalThis.matchMedia=()=>({matches:false});
    assert.equal(depuisIcone(icone,fenetre),null);
    let mutation;const terminee=Promise.withResolvers();
    document.startViewTransition=f=>{mutation=f;return {ready:Promise.resolve(),finished:terminee.promise,skipTransition(){}}};
    globalThis.matchMedia=()=>({matches:true});assert.equal(depuisIcone(icone,fenetre),null);assert.equal(mutation,undefined);
    globalThis.matchMedia=()=>({matches:false});assert.ok(depuisIcone(icone,fenetre));assert.ok(icone.style.viewTransitionName);
    mutation();assert.equal(icone.style.viewTransitionName,undefined);assert.equal(fenetre.style.viewTransitionName,'ouverture-depuis-icone');
    terminee.resolve();await terminee.promise;assert.equal(fenetre.style.viewTransitionName,undefined);
  } finally {
    if(ancien)globalThis.document=ancien;else delete globalThis.document;
    if(media)globalThis.matchMedia=media;else delete globalThis.matchMedia;
  }
});
