import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyserSortie } from '../../../server/smart/analyse.js';
import { causesSmart, dureeFonctionnement, lireSmart, phraseSmart, resume, valeurRaison } from '../portail/smart-modele.js';

const exemple = (nom) => readFileSync(new URL(`../../../test/exemples/smart/${nom}.json`, import.meta.url), 'utf8');
const reponse = (...noms) => ({ disponible: true, releve: 1_765_000_000_000,
  disques: noms.map(([fichier, nom]) => ({ ...analyserSortie(exemple(fichier), nom), releve: 1_765_000_000_000 })) });

test('Santé SMART : absente, en attente, saine ou défaillante, phrase la plus grave d’abord', () => {
  assert.equal(phraseSmart(lireSmart({ disponible: false })), 'Santé SMART non activée');
  assert.equal(phraseSmart(lireSmart(null)), 'Santé SMART non activée');
  assert.equal(phraseSmart(lireSmart({ disponible: true, releve: null, disques: [] })), 'Premier relevé en cours');
  assert.equal(phraseSmart(lireSmart({ disponible: true, releve: 5, disques: [] })), 'Aucun disque partagé');
  assert.equal(phraseSmart(lireSmart(reponse(['sata-sain', 'sda'], ['nvme', 'nvme0']))), '2 disques en bon état');
  assert.equal(phraseSmart(lireSmart(reponse(['sata-sain', 'sda'], ['usb-sans-smart', 'sdc']))), '1 / 2 en bon état');
  const panne = lireSmart(reponse(['sata-sain', 'sda'], ['sata-defaillant', 'sdb']));
  assert.equal(phraseSmart(panne), '1 disque en panne probable');
  assert.equal(resume(panne).pire, 'critique');
  assert.deepEqual(causesSmart(panne), [{ id: 'smart-sdb', ton: 'erreur', rubrique: 'sante', texte: 'Disque sdb : Autodiagnostic SMART en échec' }]);
});

test('Santé SMART : réponse hostile neutralisée', () => {
  const s = lireSmart({ disponible: true, releve: 'hier', disques: [null, { nom: '../x' }, { nom: 'sda', etat: 'pirate', modele: 'M'.repeat(300),
    raisons: [{ code: '__proto__' }, { code: 'temperature', niveau: 'x', valeur: 61 }], attributs: [{ id: 'x' }, { id: 5, nom: 7 }] }] });
  assert.equal(s.releve, null);
  assert.equal(s.disques.length, 1);
  const [d] = s.disques;
  assert.equal(d.etat, 'inconnu');
  assert.equal(d.modele.length, 64);
  assert.deepEqual(d.raisons, [{ code: 'temperature', niveau: 'attention', valeur: 61, id: null }]);
  assert.deepEqual(d.attributs.map((a) => a.nom), ['Attribut 5']);
});

test('Santé SMART : durées et valeurs lisibles', () => {
  assert.equal(dureeFonctionnement(null), null);
  assert.equal(dureeFonctionnement(30), '30 h');
  assert.equal(dureeFonctionnement(24 * 20), '20 j');
  assert.equal(dureeFonctionnement(4100), '5 mois');
  assert.equal(dureeFonctionnement(21034), '2 ans 4 mois');
  assert.equal(dureeFonctionnement(8766), '1 an');
  assert.equal(valeurRaison({ code: 'reallocations', valeur: 1840 }), '1 840 secteurs');
  assert.equal(valeurRaison({ code: 'en-attente', valeur: 1 }), '1 secteur');
  assert.equal(valeurRaison({ code: 'temperature', valeur: 58 }), '58 °C');
  assert.equal(valeurRaison({ code: 'nvme-usure', valeur: 93 }), '93 %');
  assert.equal(valeurRaison({ code: 'smart-echec', valeur: null }), null);
});

test('rubrique Santé : âge du relevé, horloges décalées comprises', async () => {
  const { age } = await import('../portail/smart-modele.js');
  assert.equal(age(null, 1000), null);
  assert.equal(age(1000, 1000), 'à l’instant');
  assert.equal(age(61_000, 1000), 'à l’instant', 'relevé daté dans le futur : jamais masqué');
  assert.equal(age(0, 5 * 60_000), 'il y a 5 min');
  assert.equal(age(0, 3 * 3_600_000 + 1), 'il y a 3 h');
});

test('rubrique Santé : l’ouverture d’office ne survit pas au retour en bon état, un choix de l’utilisateur si', async () => {
  const { memoriserOuverture, ouvertParDefaut } = await import('../portail/smart-modele.js');
  const ouverts = new Map();
  // Premier rendu d'un disque critique : le <details> créé ouvert émet « toggle » sans action de l'utilisateur.
  memoriserOuverture(ouverts, 'sdb', true, ouvertParDefaut('critique'));
  assert.equal(ouverts.get('sdb') ?? ouvertParDefaut('ok'), false, 'revenu en bon état : refermé');
  // L'utilisateur referme un disque critique, puis ouvre un disque sain : ces choix restent.
  memoriserOuverture(ouverts, 'sdb', false, ouvertParDefaut('critique'));
  memoriserOuverture(ouverts, 'sda', true, ouvertParDefaut('ok'));
  assert.deepEqual([...ouverts], [['sdb', false], ['sda', true]]);
});
