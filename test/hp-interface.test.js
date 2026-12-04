import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';

class Element extends EventTarget {
  enfants = [];
  attributs = {};
  classList = { contains: () => false };

  constructor(tag) {
    super();
    this.tag = tag;
  }

  setAttribute(nom, valeur) { this.attributs[nom] = valeur; }
  append(...enfants) { this.enfants.push(...enfants); }
  replaceChildren(...enfants) { this.enfants = enfants; }
  showModal() { this.open = true; }
  lister() { return [this, ...this.enfants.filter((e) => e instanceof Element).flatMap((e) => e.lister())]; }
  querySelector(selecteur) {
    if (selecteur === '.hp-etat i') return this.lister().find((e) => e.className === 'hp-etat').enfants[0];
    return this.lister().find((e) => e.tag === selecteur);
  }
}

test('HP garde ses niveaux si la route appareil tombe en panne après ouverture', async (t) => {
  const fichier = new URL('../distribution/hp/portail/hp.js', import.meta.url);
  const dom = new URL('../web/public/dom.js', import.meta.url).href;
  const fenetres = 'data:text/javascript,export function equiperFenetre() {} export function restaurerFenetre() { return false }';
  const code = (await readFile(fichier, 'utf8')).replace('/app/dom.js', dom).replace('/app/fenetres.js', fenetres);
  const { ouvrirHP } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

  globalThis.document = {
    body: new Element('body'),
    head: new Element('head'),
    querySelector: () => null,
    createElement: (tag) => new Element(tag),
    createElementNS: (_espace, tag) => new Element(tag),
  };
  t.after(() => { delete globalThis.document; });

  const valeurs = [{ libelle: 'Encre N.', valeur: 87 }, { libelle: 'Encre coul', valeur: 52 }];
  let appareilEnPanne = false;
  let serviceEnPanne = false;
  t.mock.method(globalThis, 'fetch', async (route) => {
    if (route === '/admin/api/prive/appareil/hp') {
      return Response.json({}, { status: appareilEnPanne ? 503 : 200 });
    }
    assert.equal(route, '/admin/api/prive/service/imprimante');
    return serviceEnPanne ? Response.json({}, { status: 503 }) : Response.json({ valeurs });
  });

  const dialogue = await ouvrirHP({ autorise: () => true });
  const niveaux = () => dialogue.lister().filter((e) => e.tag === 'progress').map((e) => e.attributs.value);
  const statut = dialogue.lister().find((e) => e.className === 'hp-statut');
  const actualiser = dialogue.lister().find((e) => e.className === 'hp-actualiser');
  await setImmediate();
  assert.deepEqual(niveaux(), ['87', '52']);

  appareilEnPanne = true;
  actualiser.dispatchEvent(new Event('click'));
  await setImmediate();
  assert.deepEqual(niveaux(), ['87', '52']);
  assert.equal(statut.textContent, '');

  serviceEnPanne = true;
  actualiser.dispatchEvent(new Event('click'));
  await setImmediate();
  assert.deepEqual(niveaux(), []);
  assert.equal(statut.textContent, 'Lecture momentanément indisponible');
});
