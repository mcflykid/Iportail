import test from 'node:test';
import assert from 'node:assert/strict';
import { grouperLumieresParPiece, libelleEtatLumiere, reglerCurseur, resumeLumieres, filtrerLumieres, planScene } from '../web/public/maison-modele.js';

test('regroupe les lumières dans leurs pièces et garde les pièces inconnues à part', () => {
  const resultat = grouperLumieresParPiece([
    { id: 'light.a', nom: 'Chevet', piece: 'Chambre', etat: 'on' },
    { id: 'light.b', nom: 'Plafond', piece: 'Salon', etat: 'off' },
    { id: 'light.c', nom: 'Lampe', piece: '', etat: 'off' },
  ]);
  assert.deepEqual(resultat.map((piece) => piece.nom), ['Chambre', 'Salon', 'Autres']);
  assert.deepEqual(resultat[0].lampes.map((lampe) => lampe.id), ['light.a']);
});

test('décrit clairement les états et limite les curseurs aux bornes permises', () => {
  assert.equal(libelleEtatLumiere({ etat: 'on', luminosite: 80 }), 'Allumée · 80 %');
  assert.equal(libelleEtatLumiere({ etat: 'indisponible' }), 'Indisponible');
  assert.equal(reglerCurseur(125, 1, 100), 100);
  assert.equal(reglerCurseur(-4, 2000, 6500), 2000);
});

import { creerGroupesMaison, commanderLumiere } from '../server/prive/sources/lumieres.js';

test('les groupes Maison ne gardent que des membres connus et ne révèlent pas leur liste dans la réponse', () => {
  const a = 'hue:01234567-89ab-cdef-0123-456789abcdef', b = 'hue:11234567-89ab-cdef-0123-456789abcdef';
  const lampes = [
    { id: a, nom: 'A', piece: 'Salon', etat: 'on', luminosite: 60, capacites: { luminosite: true, blanc: false, couleur: false } },
    { id: b, nom: 'B', piece: 'Salon', etat: 'off', luminosite: null, capacites: { luminosite: true, blanc: false, couleur: false } },
  ];
  const groupes = creerGroupesMaison(lampes, [
    { slug: 'salon-lampes', nom: 'Lampes du salon', piece: 'Salon', membres: [a, b] },
    { slug: 'inconnu', nom: 'Groupe invalide', piece: 'Salon', membres: ['hue:21234567-89ab-cdef-0123-456789abcdef'] },
  ]);
  assert.equal(groupes.length, 3);
  const groupe = groupes.at(-1);
  assert.deepEqual({ id: groupe.id, nom: groupe.nom, piece: groupe.piece, etat: groupe.etat, capacites: groupe.capacites }, {
    id: 'groupe:salon-lampes', nom: 'Lampes du salon', piece: 'Salon', etat: 'on',
    capacites: { luminosite: true, blanc: false, couleur: false },
  });
  assert.equal(Object.hasOwn(groupe, 'membres'), false);
});

test('une commande de groupe valide et transmet l’action à chacun des membres connus', async () => {
  const a = 'hue:01234567-89ab-cdef-0123-456789abcdef', b = 'hue:11234567-89ab-cdef-0123-456789abcdef';
  const lampes = [
    { id: a, etat: 'on', luminosite: 60, capacites: { luminosite: true, blanc: false, couleur: false } },
    { id: b, etat: 'on', luminosite: 40, capacites: { luminosite: true, blanc: false, couleur: false } },
  ];
  const liste = creerGroupesMaison(lampes, [{ slug: 'tous', nom: 'Toutes', piece: 'Salon', membres: [a, b] }]);
  const appels = [];
  await commanderLumiere({ HOMEASSISTANT_URL: 'https://ha.example.invalid', HOMEASSISTANT_TOKEN: 'ancien-jeton-fictif' }, 'groupe:tous', 'luminosite', 75, liste,
    () => assert.fail('aucun appel REST HA attendu'), { commander: async (...args) => appels.push(args) });
  assert.deepEqual(appels, [[a, 'luminosite', 75], [b, 'luminosite', 75]]);
});

test('un groupe natif peut déléguer à Hue et à AiDot sans révéler les identifiants des membres', async () => {
  const hueId = 'hue:01234567-89ab-cdef-0123-456789abcdef';
  const aidotId = 'aidot:abc123';
  const lampes = [
    { id: hueId, etat: 'off', capacites: { luminosite: true, blanc: false, couleur: false } },
    { id: aidotId, etat: 'off', capacites: { luminosite: true, blanc: false, couleur: false } },
  ];
  const liste = creerGroupesMaison(lampes, [{ slug: 'mixte', nom: 'Mixte', piece: 'Salon', membres: [hueId, aidotId] }]);
  const hueAppels = [], aidotAppels = [];
  await commanderLumiere({}, 'groupe:mixte', 'basculer', undefined, liste, () => assert.fail('aucun appel REST HA attendu'),
    { commander: async (...args) => hueAppels.push(args) }, { commander: async (...args) => aidotAppels.push(args) });
  assert.deepEqual(hueAppels, [[hueId, 'allumer', undefined]]);
  assert.deepEqual(aidotAppels, [[aidotId, 'allumer', undefined]]);
});

test('lit MAISON_GROUPES du Proxy en JSON borné et refuse une valeur trop longue', async () => {
  const { lireConfigurationGroupes } = await import('../server/prive/sources/lumieres.js');
  const config = [{ slug: 'chambre', nom: 'Chambre', piece: 'Chambre', membres: ['light.a', 'light.b'] }];
  assert.deepEqual(await lireConfigurationGroupes({ MAISON_GROUPES: JSON.stringify({ MAISON_GROUPES: config }) }), config);
  assert.deepEqual(await lireConfigurationGroupes({ MAISON_GROUPES: ' '.repeat(16 * 1024 + 1) }), []);
});

test('crée les groupes depuis les lampes Hue même sans base Home Assistant', async () => {
  const hueId1 = 'hue:01234567-89ab-cdef-0123-456789abcdef';
  const hueId2 = 'hue:11234567-89ab-cdef-0123-456789abcdef';
  const { creerLumieres } = await import('../server/prive/sources/lumieres.js');
  const lire = creerLumieres({ MAISON_GROUPES: JSON.stringify([{ slug: 'salon', nom: 'Lampes du salon', piece: 'Salon', membres: [hueId1, hueId2] }]) }, {
    lampes: async () => [hueId1, hueId2].map((id) => ({ id, nom: id, etat: 'off', luminosite: null, capacites: { luminosite: true, blanc: false, couleur: false } })),
  });
  assert.equal((await lire()).at(-1).id, 'groupe:salon');
});

test('un groupe refuse une capacité non commune avant toute commande', async () => {
  const a = 'hue:01234567-89ab-cdef-0123-456789abcdef', b = 'hue:11234567-89ab-cdef-0123-456789abcdef';
  const lampes = [
    { id: a, etat: 'on', luminosite: 60, capacites: { luminosite: true, blanc: false, couleur: false } },
    { id: b, etat: 'on', luminosite: 40, capacites: { luminosite: false, blanc: false, couleur: false } },
  ];
  const liste = creerGroupesMaison(lampes, [{ slug: 'mixte', nom: 'Mixte', piece: 'Salon', membres: [a, b] }]);
  let appels = 0;
  await assert.rejects(commanderLumiere({ HOMEASSISTANT_URL: 'http://127.0.0.1:8123', HOMEASSISTANT_TOKEN: 'test' }, 'groupe:mixte', 'luminosite', 70, liste,
    async () => { appels += 1; return new Response(null, { status: 200 }); }), { statut: 400 });
  assert.equal(appels, 0);
});

test('pastilles : le résumé compte les états et le filtre isole chaque catégorie', () => {
  const lampes = [{ id: 'a', etat: 'on' }, { id: 'b', etat: 'off' }, { id: 'c', etat: 'indisponible' }, { id: 'd', etat: 'on' }];
  assert.deepEqual(resumeLumieres(lampes), { toutes: 4, allumees: 2, eteintes: 1, indisponibles: 1 });
  assert.deepEqual(filtrerLumieres(lampes, 'allumees').map((l) => l.id), ['a', 'd']);
  assert.deepEqual(filtrerLumieres(lampes, 'eteintes').map((l) => l.id), ['b']);
  assert.deepEqual(filtrerLumieres(lampes, 'indisponibles').map((l) => l.id), ['c']);
  assert.equal(filtrerLumieres(lampes).length, 4);
});

test('scènes : seulement les changements utiles, jamais sur une lumière indisponible', () => {
  const lampes = [{ id: 'a', etat: 'on', capacites: { luminosite: true }, luminosite: 100 }, { id: 'b', etat: 'off', capacites: { luminosite: true }, luminosite: 100 },
    { id: 'c', etat: 'indisponible' }, { id: 'd', etat: 'off' }];
  const forme = (plan) => plan.map((c) => `${c.lampe.id}:${c.action}${c.valeur ?? ''}`);
  assert.deepEqual(forme(planScene('eteindre', lampes)), ['a:basculer']);
  assert.deepEqual(forme(planScene('allumer', lampes)), ['b:basculer', 'd:basculer']);
  assert.deepEqual(forme(planScene('soiree', lampes)), ['a:luminosite30', 'b:basculer', 'b:luminosite30', 'd:basculer']);
  assert.deepEqual(planScene('soiree', [{ id: 'x', etat: 'on', capacites: { luminosite: true }, luminosite: 30 }]), []);
});
