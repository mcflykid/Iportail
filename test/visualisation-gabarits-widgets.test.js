// Cadre, états et gabarits de widgets dessinés par le socle (docs/etude/architecture-modules.md, § 5.3 ; fiche #883),
// et chargement unique d’une feuille d’app (fiche #889). Doublures DOM minimales, sans navigateur.
import assert from 'node:assert/strict';
import test from 'node:test';

class Element {
  constructor(localName) { Object.assign(this, { localName, children: [], attributs: {}, ecouteurs: {}, isConnected: false, textContent: '' }); }
  get className() { return this.attributs.class ?? ''; }
  set className(v) { this.attributs.class = v; }
  get classList() { return { add: (...c) => { this.className = [this.className, ...c].join(' ').trim(); } }; }
  setAttribute(nom, valeur) { this.attributs[nom] = String(valeur); }
  getAttribute(nom) { return this.attributs[nom] ?? null; }
  removeAttribute(nom) { delete this.attributs[nom]; }
  append(...enfants) { this.children.push(...enfants); }
  replaceChildren(...enfants) { this.children = enfants; }
  addEventListener(type, f) { (this.ecouteurs[type] ??= []).push(f); }
  remove() { this.isConnected = false; }
  get style() { return { setProperty() {} }; }
}
const liens = [];
globalThis.document = {
  createElement: (nom) => new Element(nom), createElementNS: (_, nom) => new Element(nom),
  head: { append: (lien) => { lien.isConnected = true; liens.push(lien); } }, addEventListener() {},
  querySelector: (sel) => liens.find((l) => l.isConnected && sel === `link[href="${l.attributs.href ?? l.href}"]`) ?? null,
};
const { attendreListe, cadreWidget, etatWidget, montrerEtat, remplirListe } = await import('../web/public/visualisation.js');
const { chargerFeuille } = await import('../web/public/feuilles.js');
const { el } = await import('../web/public/dom.js');

test('le cadre est la carte de verre commune, l’app n’y ajoute que sa classe et son contenu', () => {
  const cadre = cadreWidget('actu', el('p'));
  assert.equal(cadre.localName, 'article');
  assert.equal(cadre.className, 'carte verre-reflet actu');
  assert.equal(cadre.children.length, 1);
});

test('les états : chargement, vide, erreur avec « Réessayer » seulement si l’app sait relancer, et ok', () => {
  const etat = etatWidget('x-etat');
  assert.equal(etat.attributs.role, 'status');
  assert.equal(etat.textContent, 'Chargement…');
  assert.equal(etat.hidden, false);
  montrerEtat(etat, 'vide');
  assert.equal(etat.textContent, 'Aucune donnée');
  montrerEtat(etat, 'erreur', { texte: 'Indisponible' });
  assert.equal(etat.children.length, 0, 'sans relance, pas de bouton');
  let relances = 0;
  montrerEtat(etat, 'erreur', { reessayer: () => { relances += 1; } });
  const bouton = etat.children.find((e) => e instanceof Element);
  assert.equal(bouton.textContent, 'Réessayer');
  bouton.onclick?.() ?? bouton.ecouteurs.click?.[0]();
  assert.equal(relances, 1);
  montrerEtat(etat, 'ok', { texte: '' });
  assert.equal(etat.hidden, true, 'rien à dire : l’état disparaît');
});

test('le gabarit liste réserve ses lignes, puis montre les éléments ou une seule ligne vide', () => {
  const liste = el('ul');
  attendreListe(liste, 3, () => el('li', { classe: 'attente' }));
  assert.equal(liste.attributs['aria-busy'], 'true');
  assert.equal(liste.children.length, 3);
  remplirListe(liste, ['a', 'b'], (texte) => el('li', { texte }));
  assert.deepEqual(liste.children.map((li) => li.textContent), ['a', 'b']);
  assert.equal(liste.attributs['aria-busy'], undefined);
  remplirListe(liste, [], () => null, { vide: 'Aucun article', classeVide: 'x-vide' });
  assert.deepEqual(liste.children.map((li) => [li.className, li.textContent]), [['x-vide', 'Aucun article']]);
});

test('une feuille d’app n’est ajoutée qu’une fois, même demandée deux fois avant son chargement', async () => {
  const a = chargerFeuille('/app/modules/x/x.css'), b = chargerFeuille('/app/modules/x/x.css');
  assert.equal(a, b);
  assert.equal(liens.length, 1);
  liens[0].ecouteurs.load[0]();
  await a;
});
