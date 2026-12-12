import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';

class Element extends EventTarget {
  enfants = [];
  attributs = {};
  dataset = {};
  classList = { contains: () => false, add() {} };

  constructor(tag) {
    super();
    this.tag = tag;
  }

  setAttribute(nom, valeur) {
    this.attributs[nom] = valeur;
    if (nom.startsWith('data-')) this.dataset[nom.slice(5)] = valeur;
  }
  getAttribute(nom) { return this.attributs[nom] ?? null; }
  append(...enfants) { this.enfants.push(...enfants); }
  replaceChildren(...enfants) { this.enfants = enfants; }
  showModal() { this.open = true; }
  focus() { Element.focus = this; }
  lister() { return [this, ...this.enfants.filter((e) => e instanceof Element).flatMap((e) => e.lister())]; }
}

test('Imprimante : niveaux, alerte, panne sans faux zéro et retour de focus depuis Avancé', async (t) => {
  const fichier = new URL('../distribution/hp/portail/hp.js', import.meta.url);
  const dom = new URL('../web/public/dom.js', import.meta.url).href;
  const fenetres = 'data:text/javascript,export function equiperFenetre() {} export function restaurerFenetre() { return false }';
  const barre = 'data:text/javascript;base64,' + Buffer.from(`import { el } from '${dom}';
    export const actionBarre = (nom, _i, onclick, classe) => el('button', { 'aria-label': nom, classe, onclick });
    export const equiperBarreApp = (n, { titre, debut, fin }) => { n.append(...debut, titre, ...fin); return n; };`).toString('base64');
  // La porte du socle réunit ici dom.js et les deux doublures.
  const socle = 'data:text/javascript;base64,' + Buffer.from(`export * from '${dom}'; export * from '${fenetres}'; export * from '${barre}';`).toString('base64');
  const code = (await readFile(fichier, 'utf8')).replace('/app/socle.js', socle);
  const { ouvrirHP } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

  globalThis.document = {
    body: new Element('body'), head: new Element('head'), querySelector: () => null,
    createElement: (tag) => new Element(tag), createElementNS: (_espace, tag) => new Element(tag),
  };
  t.after(() => { delete globalThis.document; });

  let valeurs = [{ libelle: 'État', valeur: 'Au repos' }, { libelle: 'Encre N.', valeur: 87 }, { libelle: 'Encre coul', valeur: 12 }];
  let enPanne = false;
  t.mock.method(globalThis, 'fetch', async (route) => {
    if (route === '/admin/api/prive/hp/historique') return Response.json({ historique: [] });
    assert.equal(route, '/admin/api/prive/service/imprimante');
    return enPanne ? Response.json({}, { status: 503 }) : Response.json({ valeurs });
  });

  const dialogue = await ouvrirHP({ autorise: () => true });
  const tous = () => dialogue.lister();
  const trouver = (classe) => tous().find((e) => e.className?.split(' ').includes(classe));
  const niveaux = () => tous().filter((e) => e.attributs.role === 'meter').map((e) => e.attributs['aria-valuenow']);
  const etat = () => trouver('hp-etat').lister().find((e) => e.tag === 'h2').textContent;
  const bouton = (nom) => tous().find((e) => e.attributs['aria-label'] === nom);
  const actualiser = async () => { bouton('Actualiser l’imprimante').dispatchEvent(new Event('click')); await setImmediate(); await setImmediate(); };
  await actualiser();
  assert.deepEqual(niveaux(), ['87', '12']);
  assert.equal(etat(), 'Prête');
  assert.match(trouver('hp-alerte').textContent, /couleur presque vide/);

  // Le bourrage annoncé par le serveur est affiché.
  valeurs = [{ libelle: 'État', valeur: 'Arrêtée' }, { libelle: 'Papier', valeur: 'Bourrage' }];
  await actualiser();
  assert.equal(etat(), 'Bourrage papier');

  valeurs = [{ libelle: 'État', valeur: 'Arrêtée' }, { libelle: 'Motif', valeur: 'Porte ouverte' },
    { libelle: 'Avertissement papier', valeur: 'Bac vide.' }];
  await actualiser();
  assert.equal(etat(), 'Erreur');
  assert.match(trouver('hp-alerte').textContent, /Porte ouverte/);
  const avertissement = tous().find((e) => e.textContent === 'Bac vide.');
  assert.equal(avertissement?.dataset.ton, 'attention');
  assert.equal(avertissement.hidden, false);
  assert.equal(trouver('hp-alertes').hidden, false);
  assert.deepEqual(trouver('hp-alertes').enfants, [trouver('hp-alerte'), avertissement]);

  valeurs = [{ libelle: 'État', valeur: 'Impression' }];
  await actualiser();
  assert.equal(etat(), 'Impression en cours');

  valeurs = [{ libelle: 'État', valeur: 'État non communiqué' }, { libelle: 'Connexion', valeur: 'En ligne' }];
  await actualiser();
  assert.equal(etat(), 'Imprimante joignable');

  valeurs = [{ libelle: 'Encre N.', valeur: 0 }, { libelle: 'Encre coul', valeur: 41 }];
  await actualiser();
  assert.equal(etat(), 'Imprimante joignable');
  assert.deepEqual(niveaux(), ['0', '41']);
  valeurs.push({ libelle: 'Dernier relevé', valeur: '10:12' });
  await actualiser();
  assert.equal(etat(), 'État inconnu', 'un niveau en cache ne prouve pas une réponse');
  valeurs.push({ libelle: 'Connexion', valeur: 'Hors ligne' });
  await actualiser();
  assert.equal(etat(), 'En veille ou éteinte');
  valeurs = [];
  await actualiser();
  assert.equal(etat(), 'État inconnu');

  enPanne = true;
  await actualiser();
  assert.deepEqual(niveaux(), [undefined, undefined], 'une panne ne fabrique pas un niveau nul');
  assert.equal(etat(), 'Lecture impossible');

  trouver('hp-rangee').dispatchEvent(new Event('click'));
  assert.equal(trouver('hp-avance').hidden, false);
  bouton('Revenir à l’imprimante').dispatchEvent(new Event('click'));
  assert.equal(trouver('hp-avance').hidden, true);
  assert.equal(Element.focus, trouver('hp-rangee'));
});
