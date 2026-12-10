// Cadre, états et gabarits de widgets dessinés par le socle (docs/etude/architecture-modules.md, § 5.3 ; fiche #883),
// et chargement unique d’une feuille d’app (fiche #889). Doublures DOM minimales, sans navigateur.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import './porte-socle-node.mjs';
import { lireManifestesModules, widgetsDesModules } from '../server/prive/modules.js';
import { definirModules, definirWidgetsModules } from '../web/public/modules-apps.js';
import { carteVarianteServeur } from '../web/public/widgets-serveurs.js';

class Element {
  constructor(localName) {
    Object.assign(this, { localName, children: [], attributs: {}, ecouteurs: {}, dataset: {}, isConnected: false, textContent: '' });
  }
  get childElementCount() { return this.children.length; }
  get className() { return this.attributs.class ?? ''; }
  set className(v) { this.attributs.class = v; }
  get classList() {
    return {
      add: (...c) => { this.className = [this.className, ...c].join(' ').trim(); },
      remove: (c) => { this.className = this.className.split(' ').filter((nom) => nom !== c).join(' '); },
    };
  }
  setAttribute(nom, valeur) { this.attributs[nom] = String(valeur); }
  getAttribute(nom) { return this.attributs[nom] ?? null; }
  removeAttribute(nom) { delete this.attributs[nom]; }
  append(...enfants) { this.children.push(...enfants); }
  replaceChildren(...enfants) { this.children = enfants; }
  contientTexte() { return this.textContent + this.children.map((n) => n.contientTexte()).join(''); }
  contains(n) { return n === this || this.children.some((enfant) => enfant.contains(n)); }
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
const { creerGroupeMinuteurs, el } = await import('../web/public/dom.js');
const { monter: monterAppleTV } = await import('../modules/appletv/portail/widgets/appletv.js');
const manifeste = lireManifestesModules(new URL('../modules/', import.meta.url).pathname);
const widgets = widgetsDesModules(manifeste, ['freebox', 'appletv']);
const feuille = (chemin) => readFileSync(new URL('../modules/' + chemin, import.meta.url), 'utf8');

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

test('Freebox Appareils en petit garde ses compteurs et charge son style dès l’accueil', (t) => {
  definirModules(['freebox']);
  definirWidgetsModules(widgets);
  t.after(() => { definirModules([]); definirWidgetsModules({}); });
  globalThis.requestAnimationFrame = (f) => f();
  t.after(() => { delete globalThis.requestAnimationFrame; });
  const carte = carteVarianteServeur({ type: 'prive-appareil', label: 'Appareils',
    config: { machine: 'freebox', variante: 'freebox-appareils' } }, { w: 2, h: 2, apercu: true }, String);
  const [liste] = carte.children[1].children[0].children;
  assert.deepEqual(liste.children.map((ligne) => ligne.children.map((cellule) => cellule.textContent)),
    [['En ligne', 11], ['Wi-Fi', 7], ['Ethernet', 4]].map((ligne) => ligne.map(String)));
  const lien = liens.find((n) => n.getAttribute('href') === widgets.freebox.feuille);
  assert.ok(lien, 'la feuille déclarée du module est chargée sans ouvrir l’app');
  lien.ecouteurs.load[0]();
  const css = feuille('freebox/portail/widgets/freebox.css');
  assert.match(css, /\[data-variante="freebox-appareils"\]\[data-format="petit"\] \.serveur-corps\s*\{[^}]*align-content:\s*stretch/);
});

test('Apple TV moyen conserve Veille, Au repos et le nom de l’app dans sa carte dédiée', { timeout: 2000 }, async (t) => {
  assert.equal(widgets.appletv.feuille, '/app/modules/appletv/widgets/appletv.css');
  t.mock.method(globalThis, 'fetch', async (chemin) => {
    assert.equal(chemin, '/admin/api/prive/service/appletv');
    return Response.json({ valeurs: [
      { libelle: 'Statut', valeur: 'Veille' }, { libelle: 'En cours', valeur: 'Au repos' }, { libelle: 'App', valeur: 'Lecteur fictif' },
    ] });
  });
  let afficher;
  const rendu = new Promise((resolve) => { afficher = resolve; });
  const remplacer = Element.prototype.replaceChildren;
  t.mock.method(Element.prototype, 'replaceChildren', function (...enfants) {
    remplacer.call(this, ...enfants);
    if (this.className === 'appareil-corps') afficher(this.contientTexte());
  });
  const minuteurs = creerGroupeMinuteurs();
  t.after(minuteurs.arreter);
  const garde = setTimeout(() => {}, 2000);
  t.after(() => clearTimeout(garde));
  const carte = new Element('article');
  carte.isConnected = true;
  minuteurs.construire(() => monterAppleTV(carte, {}, { w: 4, h: 2 }));
  assert.match(carte.className, /\bwidget-appletv\b/);
  assert.equal(carte.dataset.format, 'moyen');
  assert.equal(await rendu, 'VeilleAu reposAppLecteur fictif');
  assert.match(feuille('appletv/portail/widgets/appletv.css'),
    /\.widget-appletv\[data-format="moyen"\] \.appareil-corps\s*\{[^}]*flex:\s*1/);
});
