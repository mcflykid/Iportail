import assert from 'node:assert/strict';
import test from 'node:test';
import { afficheClassement } from '../web/public/visualisation.js';
import { imageSiDisponible } from '../web/public/images.js';

class Noeud extends EventTarget {
  constructor(tag) { super(); this.tag = tag; this.attributs = {}; this.retire = false; }
  setAttribute(nom, valeur) { this.attributs[nom] = valeur; }
  append() {}
  remove() { this.retire = true; }
  replaceWith(noeud) { this.remplacement = noeud; this.remove(); }
}

test('#878 : une image répondant 404 laisse le repli et n’est plus redemandée', (t) => {
  const precedent = globalThis.document;
  globalThis.document = { createElement: (tag) => new Noeud(tag) };
  t.after(() => { if (precedent) globalThis.document = precedent; else delete globalThis.document; });
  const url = '/admin/api/prive/avatar/' + 'a'.repeat(24);
  const premiere = imageSiDisponible(url, { classe: 'appareil-avatar' });
  assert.equal(premiere.attributs.src, url);
  assert.equal(imageSiDisponible(url)?.attributs.src, url, 'tant que le serveur n’a pas refusé, l’image est demandée');
  premiere.dispatchEvent(new Event('error'));
  assert.equal(premiere.retire, true, 'l’image en échec disparaît, le repli reste');
  assert.equal(imageSiDisponible(url), null, 'un identifiant refusé n’est plus redemandé au rafraîchissement suivant');
  assert.ok(imageSiDisponible('/admin/api/prive/avatar/' + 'b'.repeat(24)), 'les autres identifiants restent demandés');
});

test('#946 : une affiche absente du Classement laisse un fond neutre', (t) => {
  const precedent = globalThis.document;
  globalThis.document = { createElement: (tag) => new Noeud(tag) };
  t.after(() => { if (precedent) globalThis.document = precedent; else delete globalThis.document; });
  const imageId = 'c'.repeat(24);
  const chemin = '/admin/api/prive/widget-image/';
  const image = afficheClassement({ imageId }, chemin);
  assert.equal(image.attributs.src, chemin + imageId);
  image.dispatchEvent(new Event('error'));
  assert.equal(image.retire, true);
  for (const repli of [image.remplacement, afficheClassement({}, chemin)]) {
    assert.equal(repli.tag, 'span');
    assert.equal(repli.className, 'affiche');
    assert.deepEqual(repli.attributs, { 'aria-hidden': 'true' });
  }
  assert.equal(afficheClassement({ imageId }, chemin).tag, 'img', 'un rafraîchissement peut retenter la même affiche');
});
