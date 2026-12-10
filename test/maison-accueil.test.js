// Résumé en tête de l’écran Maison : états écrits, chargement, échec et vide.
import test from 'node:test';
import assert from 'node:assert/strict';
import './porte-socle-node.mjs';
import { installerDom } from './dom-minimal.mjs';
import { verifierReglageIpv4 } from '../modules/maison/tests/reglages-ipv4.mjs';
import { resumeAccueil } from '../modules/maison/portail/maison-accueil-modele.js';
import { dispositionCameras, hauteurDisponibleCameras } from '../modules/maison/portail/maison-pieces.js';

const { NAVIGATION_ENERGIE, vueEnergie } = await import('../modules/maison/portail/maison-energie.js');
const { ouvrirReglagesMaison } = await import('../modules/maison/portail/maison-reglages.js');

// 1er décembre 2026, 19 h à Paris.
const MAINTENANT = Date.parse('2026-12-01T18:00:00Z');
const puces = (donnees = {}) => Object.fromEntries(resumeAccueil({ maintenant: MAINTENANT, ...donnees }).map((p) => [p.id, p]));

test('le résumé garde ses quatre puces, avec chargement puis échec', () => {
  assert.deepEqual(resumeAccueil({ maintenant: MAINTENANT }).map((p) => p.id), ['lumieres', 'injoignables', 'energie', 'activite']);
  const chargement = puces();
  for (const id of ['lumieres', 'energie', 'activite']) assert.equal(chargement[id].etat, 'Chargement…', id);
  const echec = puces({ lampes: null, enedis: null, evenements: null });
  assert.equal(echec.lumieres.etat, 'Indisponibles');
  assert.equal(echec.energie.etat, 'Relevé indisponible');
  assert.equal(echec.activite.etat, 'Indisponible');
  assert.equal(echec.injoignables.masquee, true);
});

test('les lampes injoignables sont nommées et la puce disparaît quand tout répond', () => {
  const p = puces({ lampes: [{ etat: 'on' }, { etat: 'indisponible', nom: 'Douche' }, { etat: 'indisponible', nom: 'Couloir' }] });
  assert.equal(p.lumieres.etat, '1 allumée');
  assert.deepEqual([p.injoignables.titre, p.injoignables.etat, p.injoignables.masquee], ['2 injoignables', 'Douche, Couloir', false]);
  assert.equal(puces({ lampes: [{ etat: 'off' }] }).injoignables.masquee, true);
});

test('des lumières injoignables empêchent de confirmer que tout est éteint', () => {
  assert.equal(puces({ lampes: [{ etat: 'off' }] }).lumieres.etat, 'Toutes éteintes');
  assert.equal(puces({ lampes: [{ etat: 'off' }, { etat: 'indisponible' }] }).lumieres.etat, 'Aucune allumée connue');
  assert.equal(puces({ lampes: [] }).lumieres.etat, 'Aucune lumière');
});

test('l’électricité montre le dernier relevé Linky avec sa date', () => {
  const jours = [{ date: '2026-11-29', wh: 12_400 }, { date: '2026-11-30', wh: 13_135 }];
  assert.equal(puces({ enedis: { jours } }).energie.etat, 'Hier · 13,1 kWh');
  // Le jour est nommé, jamais réduit à un nombre : « dim. 29 nov. ».
  assert.equal(puces({ enedis: { jours: jours.slice(0, 1) } }).energie.etat, 'dim. 29 nov. · 12,4 kWh');
  const ancien = [{ date: '2026-11-25', wh: 9_000 }];
  assert.match(puces({ enedis: { jours: ancien } }).energie.etat, /^mer\. 25 nov\. · /);
  assert.equal(puces({ enedis: { jours, demo: true } }).energie.etat, 'Démo · Hier · 13,1 kWh');
  assert.equal(puces({ enedis: { jours, alerte: 'indisponible' } }).energie.alerte, true);
  assert.equal(puces({ enedis: { jours: [] } }).energie.etat, 'Aucun relevé');
});

test('l’activité compte les événements du jour à Paris', () => {
  const evenements = [{ quand: '2026-12-01T10:00:00Z' }, { quand: '2026-11-30T23:30:00Z' }, { quand: '2026-11-30T10:00:00Z' }, { quand: 'x' }];
  assert.equal(puces({ evenements }).activite.etat, '2 aujourd’hui');
  assert.equal(puces({ evenements: [] }).activite.etat, 'Rien aujourd’hui');
});

function installerDomMaison(t) {
  const documentAvant = globalThis.document;
  const fenetreAvant = globalThis.window;
  const { innerWidth, innerHeight } = globalThis;
  t.after(() => { Object.assign(globalThis, { document: documentAvant, window: fenetreAvant, innerWidth, innerHeight }); });
  installerDom();
  Object.assign(globalThis, { window: new EventTarget(), innerWidth: 768, innerHeight: 1024 });
  const prototype = Object.getPrototypeOf(document.createElement('div'));
  const append = prototype.append;
  prototype.append = function (...noeuds) {
    append.call(this, ...noeuds);
    for (const noeud of this.enfants) noeud.parentElement = this;
  };
  prototype.querySelector = function (selecteur) {
    return selecteur.startsWith('.') ? this.tous('line').find((n) => n.getAttribute('class')?.split(' ').includes(selecteur.slice(1))) : null;
  };
  prototype.removeAttribute = function (nom) { delete this.attributs[nom]; };
  prototype.closest = function (balise) {
    return this.tagName === balise.toUpperCase() ? this : this.parentElement?.closest(balise);
  };
  prototype.showModal = function () { this.open = true; };
  prototype.replaceWith = function (noeud) {
    const fratrie = this.parentElement.enfants;
    fratrie[fratrie.indexOf(this)] = noeud;
    noeud.parentElement = this.parentElement;
  };
  const creer = document.createElement;
  document.createElement = (balise) => Object.assign(creer(balise), { style: { setProperty() {} } });
}

test('Électricité nomme les jours sur les axes hebdomadaire et mensuel', (t) => {
  installerDomMaison(t);
  const donnees = { aujourdhui: '2026-12-01', tarifKwh: 0.2 };
  const enedis = { jours: [{ date: '2026-11-29', wh: 1200 }, { date: '2026-11-30', wh: 1450 }] };
  const attendus = {
    semaine: ['mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.', 'lun.'],
    mois: ['dim. 1 nov.', 'dim. 15 nov.', 'lun. 30 nov.'],
  };
  for (const [vue, cle] of [['bilan', 'periodeBilan'], ['conso', 'periodeLinky']]) {
    for (const [periode, axe] of Object.entries(attendus)) {
      const rendu = vueEnergie(donnees, 'jour', () => {}, '', () => {}, enedis, { ...NAVIGATION_ENERGIE, vue, [cle]: periode });
      assert.deepEqual(rendu.tous('figcaption > span').map((n) => n.textContent), axe, `${vue} ${periode}`);
    }
  }
});

test('quatre caméras fictives tiennent dans la grille après un redimensionnement de la tablette', (t) => {
  const styleAvant = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ paddingBottom: '24px' });
  t.after(() => { globalThis.getComputedStyle = styleAvant; });
  const contenu = { clientHeight: 470, offsetHeight: 470, scrollTop: 110,
    getBoundingClientRect: () => ({ height: 376, top: 40 }) };
  const grille = { getBoundingClientRect: () => ({ top: 40 + (126 - contenu.scrollTop) * 0.8 }) };
  const zone = hauteurDisponibleCameras(contenu, grille);
  assert.equal(zone, 320);
  const { lignes, hauteur, largeur } = dispositionCameras({ nombre: 4, largeur: 706, hauteur: zone });
  assert.ok(largeur >= 200);
  assert.ok(lignes * hauteur + (lignes - 1) * 16 <= zone);
  contenu.scrollTop = 0;
  assert.equal(hauteurDisponibleCameras(contenu, grille), zone);
});

test('les réglages chargés gardent un seul bouton Enregistrer et un nom de pièce entier', async (t) => {
  installerDomMaison(t);
  t.mock.method(globalThis, 'fetch', async (chemin) => {
    if (chemin === '/admin/api/prive/maison/energie') return Response.json({ tarifKwh: 0.2 });
    if (chemin === '/admin/api/prive/lumieres/aidot/etat') return Response.json({ etat: {} });
    if (chemin === '/admin/api/prive/lumieres/aidot') return Response.json({
      appareils: [{ id: 'a1', nom: 'Lampe de lecture', piece: 'Salle de séjour et coin lecture', piecePersonnalisee: true },
        { id: 'a2', nom: 'Lampe de bureau' }],
      groupes: [{ slug: 'lecture', nom: 'Lumières de lecture', piece: 'Salle de séjour et coin lecture', membres: ['a1', 'a2'] }],
    });
    assert.fail(`Lecture inattendue : ${chemin}`);
  });
  const feuilles = document.createElement('div');
  ouvrirReglagesMaison(feuilles, { scenes: [{ nom: 'Lecture' }] });
  const feuille = feuilles.tous('dialog')[0];
  for (let i = 0; i < 10 && !feuille.tous('details').length; i++) await new Promise((ok) => setImmediate(ok));
  assert.equal(feuille.tous('details').length, 2);
  assert.match(feuille.textContent, /Pièce actuelle : Salle de séjour et coin lecture/);
  assert.match(feuille.textContent, /Appairer le pont Hue/);
  assert.deepEqual(feuille.tous('button').filter((n) => /enregistrer|sauvegarder/i.test(n.textContent)).map((n) => n.textContent), ['Enregistrer']);
});

test('la recette IPv4 de Chevet peut atteindre et utiliser le bouton Enregistrer global', async (t) => {
  installerDomMaison(t);
  const prototype = Object.getPrototypeOf(document.createElement('div'));
  prototype.addEventListener = function (type, action) { (this.actions ??= {})[type] = action; };
  const ecritures = [];
  const lampe = { id: '0', nom: 'Chevet', adresseRenseignee: false };
  t.mock.method(globalThis, 'fetch', async (chemin, { method, body }) => {
    if (chemin === '/admin/api/prive/maison/energie') return Response.json({ tarifKwh: 0.2 });
    if (chemin === '/admin/api/prive/lumieres/aidot/etat') return Response.json({ etat: {} });
    if (chemin === '/admin/api/prive/lumieres/aidot') {
      if (method === 'POST') {
        ecritures.push(JSON.parse(body));
        return Response.json({ appareils: [{ ...lampe, adresseRenseignee: true }] });
      }
      return Response.json({ appareils: [lampe], groupes: [] });
    }
    assert.fail(`Requête inattendue : ${chemin}`);
  });
  const feuilles = document.createElement('div');
  ouvrirReglagesMaison(feuilles, { apresLumieres() {} });
  const feuille = feuilles.tous('dialog')[0];
  const attendre = () => new Promise((ok) => setImmediate(ok));
  await attendre();
  const adresse = feuille.tous('input').find((n) => n.getAttribute('aria-label') === 'IPv4 locale de Chevet');
  assert.ok(adresse);
  const contenu = feuille.tous('div').find((n) => n.className === 'maison-feuille-corps');
  const bouton = feuille.tous('footer > button').find((n) => n.className === 'maison-enregistrer');
  assert.ok(bouton);
  const formulaire = adresse.form = adresse.closest('form');
  formulaire.dataset = {};
  formulaire.querySelector = (selecteur) => formulaire.tous(selecteur)[0] ?? null;
  // Node simule la boîte du formulaire : les débordements réels sont mesurés dans Safari.
  formulaire.getBoundingClientRect = () => ({ left: 10, right: 200 });
  adresse.getBoundingClientRect = () => ({ left: 20, right: 164 });
  adresse.focus = () => {};
  adresse.dispatchEvent = (e) => {
    adresse.actions[e.type](e);
    if (e.bubbles) contenu.actions[e.type]({ target: adresse });
  };
  contenu.querySelectorAll = (selecteur) => {
    assert.equal(selecteur, 'form[data-modifie]');
    return contenu.tous('form').filter((n) => Object.hasOwn(n.dataset ?? {}, 'modifie'));
  };
  contenu.querySelector = (selecteur) => contenu.querySelectorAll(selecteur)[0] ?? null;
  bouton.disabled = bouton.getAttribute('disabled') !== null;
  bouton.click = () => { if (!bouton.disabled) void bouton.actions.click(); };
  feuille.querySelector = (selecteur) => selecteur === 'footer .maison-enregistrer' ? bouton
    : feuille.tous('input').find((n) => `input[aria-label="${n.getAttribute('aria-label')}"]` === selecteur);
  await verifierReglageIpv4(feuille, ecritures, attendre, assert.ok);
  assert.deepEqual(ecritures, [{ action: 'adresse', id: '0', adresse: '10.0.0.4' }]);
  assert.equal(bouton.disabled, true);
});
