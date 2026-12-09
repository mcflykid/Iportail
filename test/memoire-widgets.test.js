import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RELEVE } from '../web/public/dom.js';
import { creerOrdonnanceur } from '../web/public/rafraichissement.js';
import {
  BORNES, definirSessionMemoire, jetonMemoire, memoriser, oublier, relire, viderMemoirePrivee,
} from '../web/public/memoire-widgets.js';

// Stockage Web minimal, en mémoire (données fictives uniquement).
function stockageFictif() {
  const m = new Map();
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    cles: () => [...m.keys()],
  };
}

function installer() {
  globalThis.localStorage = stockageFictif();
  globalThis.sessionStorage = stockageFictif();
  definirSessionMemoire(false, true);
  viderMemoirePrivee();
}

test('un visiteur garde seulement les routes publiques, dans le stockage local', () => {
  installer();
  memoriser('/api/widget/sorties', { elements: [{ titre: 'Film fictif' }] }, { age: 30_000, cycle: 300_000 }, jetonMemoire(), 1_000_000);
  memoriser('/admin/api/prive/service/fictif', { etat: 'ok' }, null, jetonMemoire(), 1_000_000);
  assert.equal(sessionStorage.length, 0);
  assert.deepEqual(localStorage.cles(), ['iportail-memoire-widgets:/api/widget/sorties']);
  const gardee = relire('/api/widget/sorties', 1_060_000);
  assert.deepEqual(gardee.valeur, { elements: [{ titre: 'Film fictif' }] });
  assert.equal(gardee.info.age, 90_000, 'l’âge compte la mesure du serveur et le temps écoulé depuis');
  assert.equal(gardee.info.cycle, 300_000);
  assert.equal(relire('/admin/api/prive/service/fictif'), null);
});

test('une session garde tout dans le stockage de l’onglet, jamais relu par un visiteur', () => {
  installer();
  definirSessionMemoire(true);
  memoriser('/admin/api/prive/service/fictif', { etat: 'ok' }, null, jetonMemoire(), 1_000);
  memoriser('/api/meteo', { temperature: 12 }, null, jetonMemoire(), 1_000);
  assert.equal(localStorage.length, 0, 'rien de ce qu’une session reçoit ne va dans le stockage durable');
  assert.equal(sessionStorage.length, 2);
  assert.deepEqual(relire('/admin/api/prive/service/fictif', 2_000).valeur, { etat: 'ok' });
  // Déconnexion : la mémoire de session disparaît et la vue visiteur ne la lit pas.
  definirSessionMemoire(false);
  assert.equal(sessionStorage.length, 0);
  assert.equal(relire('/api/meteo', 2_000), null);
  assert.equal(relire('/admin/api/prive/service/fictif', 2_000), null);
});

test('verrouillage, changement de session et réponse tardive n’écrivent plus la mémoire de session', () => {
  installer();
  definirSessionMemoire(true);
  const avantVerrou = jetonMemoire();
  memoriser('/admin/api/prive/lumieres', { lampes: 2 }, null, avantVerrou, 1_000);
  viderMemoirePrivee();
  assert.equal(sessionStorage.length, 0);
  // Une lecture partie avant le verrouillage répond après : elle n’est pas gardée.
  memoriser('/admin/api/prive/lumieres', { lampes: 2 }, null, avantVerrou, 2_000);
  assert.equal(sessionStorage.length, 0);
  memoriser('/admin/api/prive/lumieres', { lampes: 3 }, null, jetonMemoire(), 3_000);
  assert.equal(sessionStorage.length, 1);
  // Nouvelle session sur le même onglet : l’ancienne mémoire est effacée.
  definirSessionMemoire(true, true);
  assert.equal(sessionStorage.length, 0);
  // Rechargement de l’onglet : la page repart sans session connue, puis reprend la même session.
  memoriser('/admin/api/prive/lumieres', { lampes: 4 }, null, jetonMemoire(), 4_000);
  const restant = sessionStorage.getItem('iportail-memoire-widgets:/admin/api/prive/lumieres');
  definirSessionMemoire(false);
  assert.equal(sessionStorage.length, 0, 'quitter la session efface');
  sessionStorage.setItem('iportail-memoire-widgets:/admin/api/prive/lumieres', restant);
  definirSessionMemoire(true, false);
  assert.deepEqual(relire('/admin/api/prive/lumieres', 5_000).valeur, { lampes: 4 }, 'reprendre une session ne l’efface pas');
});

test('taille, nombre, âge et échec sont bornés', () => {
  installer();
  memoriser('/api/widget/lecture', { texte: 'x'.repeat(BORNES.octets) }, null, jetonMemoire(), 1_000);
  assert.equal(localStorage.length, 0, 'une réponse trop grosse n’est pas gardée');
  memoriser('/api/widget/lecture', { etat: 'ok' }, { age: 0, cycle: 5_000, echec: true }, jetonMemoire(), 1_000);
  assert.equal(localStorage.length, 0, 'un relevé dont la dernière collecte a échoué n’est pas gardé');
  for (let i = 0; i < BORNES.entrees + 5; i++) memoriser('/api/vitrine/' + i, { i }, null, jetonMemoire(), 1_000 + i);
  assert.equal(localStorage.length, BORNES.entrees);
  assert.equal(relire('/api/vitrine/0', 2_000), null, 'les plus anciennes entrées partent en premier');
  assert.deepEqual(relire('/api/vitrine/52', 2_000).valeur, { i: 52 });
  assert.equal(relire('/api/vitrine/52', 1_052 + BORNES.age + 1), null, 'au-delà de 24 h, la valeur est oubliée');
  assert.equal(localStorage.getItem('iportail-memoire-widgets:/api/vitrine/52'), null);
  // Texte accepté mais enveloppe trop grosse une fois échappée : refusée à l’écriture, jamais orpheline.
  memoriser('/api/guillemets', { s: '"'.repeat(8_185) }, null, jetonMemoire(), 2_000);
  assert.equal(localStorage.getItem('iportail-memoire-widgets:/api/guillemets'), null);
  // Une collecte en échec efface la valeur gardée : elle ne réapparaîtra pas à la prochaine ouverture.
  memoriser('/api/vitrine/53', { i: 53 }, { age: 0, cycle: 5_000, echec: true }, jetonMemoire(), 2_000);
  assert.equal(relire('/api/vitrine/53', 2_000), null);
  oublier('/api/vitrine/54');
  assert.equal(relire('/api/vitrine/54', 2_000), null);
  localStorage.setItem('iportail-memoire-widgets:/api/abime', '{pas du json');
  assert.equal(relire('/api/abime'), null);
});

test('une même donnée n’est pas réécrite plus d’une fois par minute', () => {
  installer();
  let ecritures = 0;
  const setItem = localStorage.setItem;
  localStorage.setItem = (k, v) => { ecritures++; setItem(k, v); };
  for (const t of [0, 10_000, 30_000, 70_000]) memoriser('/api/meteo', { temperature: 12 }, null, jetonMemoire(), t);
  memoriser('/api/meteo', { temperature: 13 }, null, jetonMemoire(), 71_000);
  assert.equal(ecritures, 3);
});

test('la valeur gardée s’affiche aussitôt, puis la lecture réseau la remplace (succès ou échec)', async () => {
  let temps = 0;
  const recu = [];
  const o = creerOrdonnanceur({ maintenant: () => temps, reveiller: () => {}, minimum: () => 15_000 });
  let terminer, echouer;
  const charger = () => new Promise((ok, ko) => { terminer = ok; echouer = ko; });
  o.amorcer('/api/vitrine/0', charger, () => ({ valeur: { etat: 'ok', v: 'gardée' }, info: { age: 120_000, recu: 0, cycle: 15_000, echec: false } }));
  const a = o.abonner('/api/vitrine/0', charger, async (p) => {
    try { const v = await p; recu.push([v.v, v.etat, v[RELEVE]?.etat]); } catch (e) { recu.push(['échec', e.message]); }
  });
  a.visible(true);
  const verification = o.verifier();
  await new Promise(setImmediate);
  assert.deepEqual(recu, [['gardée', 'inconnu', 'inconnu']], 'valeur ancienne livrée avant la réponse, jamais « ok » périmé');
  assert.equal(typeof terminer, 'function', 'la lecture réseau part en même temps');
  terminer({ etat: 'ok', v: 'neuve' });
  await verification;
  assert.deepEqual(recu.at(-1), ['neuve', 'ok', undefined]);
  // Une panne n’est jamais masquée par la valeur gardée.
  temps = 20_000;
  const deuxieme = o.verifier();
  await new Promise(setImmediate);
  echouer(new Error('Panne fictive'));
  await deuxieme;
  assert.deepEqual(recu.at(-1), ['échec', 'Panne fictive']);
  // Une source déjà lue n’est pas réamorcée.
  o.amorcer('/api/vitrine/0', charger, () => assert.fail('ne relit pas la mémoire'));
});

test('une entrée corrompue ne bloque pas les écritures et disparaît à la relecture', () => {
  installer();
  const corrompue = 'iportail-memoire-widgets:/api/meteo';
  localStorage.setItem(corrompue, '{pas du JSON');
  // Nouvelle route : le tri des entrées existantes ne doit pas échouer sur l’entrée corrompue.
  memoriser('/api/widget/sorties', { elements: [] }, null, jetonMemoire(), 1_000);
  assert.ok(localStorage.getItem('iportail-memoire-widgets:/api/widget/sorties'), 'la nouvelle route est gardée');
  assert.equal(relire('/api/meteo', 2_000), null);
  assert.equal(localStorage.getItem(corrompue), null, 'l’entrée illisible est retirée');
  // Donnée interne illisible : même traitement.
  localStorage.setItem(corrompue, JSON.stringify({ t: 1_000, m: 1_000, c: null, d: '{tronqué' }));
  assert.equal(relire('/api/meteo', 2_000), null);
  assert.equal(localStorage.getItem(corrompue), null);
});
