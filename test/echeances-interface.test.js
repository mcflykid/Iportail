import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lire = (fichier) => readFileSync(new URL(fichier, import.meta.url), 'utf8');
const moduleJs = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');

class Element extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag;
    this.enfants = [];
    this.attributs = {};
    this.textContent = '';
  }
  setAttribute(cle, valeur) { this.attributs[cle] = valeur; }
  getAttribute(cle) { return this.attributs[cle]; }
  append(...enfants) { this.enfants.push(...enfants); }
  replaceChildren(...enfants) { this.enfants = enfants; }
  hasChildNodes() { return this.enfants.length > 0; }
  lister() { return [this, ...this.enfants.flatMap((e) => e.lister())]; }
}

test('le panneau utilise les résultats enregistrés, puis les deux actions explicites', async (t) => {
  const integrateur = lire('../web/admin/fenetre-reglages.js');
  // Rubrique de premier niveau (groupe « Sécurité et données ») depuis la refonte du 8/12/2026.
  assert.match(integrateur, /\['echeances', '[a-z]+', '[a-z]+', 6\]/);
  assert.match(integrateur, /echeances: \(\) => \[reglagesEcheances\(\)\]|echeances\(\) \{ return \[reglagesEcheances\(\)\]; \}/);
  const dom = new URL('../web/public/dom.js', import.meta.url).href;
  const connexion = new URL('../web/public/connexion.js', import.meta.url).href;
  const seuils = new URL('../web/public/seuils.js', import.meta.url).href;
  const composants = moduleJs(lire('../web/public/composants-ios.js').replace('/app/dom.js', dom).replace('/app/seuils.js', seuils));
  const panneau = moduleJs(lire('../web/admin/echeances-reglages.js').replace('/app/dom.js', dom)
    .replace('/app/connexion.js', connexion).replace('./composants-ios.js', composants));
  const precedent = globalThis.document;
  globalThis.document = Object.assign(new EventTarget(), { createElement: (tag) => new Element(tag) });
  t.after(() => {
    if (precedent) globalThis.document = precedent;
    else delete globalThis.document;
  });

  const appels = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    appels.push([options.method, url.replace('/admin/api/prive/echeances', '')]);
    return Response.json({ acces: [{ nom: 'Certificat DSM', etat: 'bientot', echeance: '2027-02-15T02:00:00Z',
      action: 'Renouveler dans DSM et confirmer la nouvelle empreinte.' }] });
  });

  const { reglagesEcheances } = await import(panneau);
  const racine = reglagesEcheances();
  const trouve = (critere) => racine.lister().find(critere);
  const prochainTour = () => new Promise((resoudre) => setImmediate(resoudre));
  await prochainTour();
  assert.deepEqual(appels, [['GET', '']]);
  assert.ok(trouve((e) => e.textContent.includes('À renouveler · 15 février 2027')));
  assert.ok(trouve((e) => e.textContent.includes('confirmer la nouvelle empreinte')));

  const bouton = trouve((e) => e.tag === 'button' && e.lister().some((n) => n.textContent === 'Revérifier maintenant'));
  bouton.dispatchEvent(new Event('click'));
  assert.equal(bouton.disabled, true);
  await prochainTour();
  assert.equal(trouve((e) => e.attributs.role === 'status').textContent, 'Vérification terminée.');
  assert.equal(trouve((e) => e.tag === 'form' || e.attributs.type === 'date'), undefined);   // plus de saisie de dates
  assert.deepEqual(appels, [['GET', ''], ['POST', '/verifier']]);
});
