import test from 'node:test';
import assert from 'node:assert/strict';
import { debit, lireServeur, octets, rubriques, sante, tonJauge } from '../portail/serveur-modele.js';
import { duree } from '../../../web/public/durees.js';

const l = (libelle, valeur, unite, etat) => ({ libelle, valeur, ...(unite ? { unite } : {}), ...(etat ? { etat } : {}) });
const complet = () => ({ demo: false, nom: 'Serveur', mesures: [l('Processeur', 24, '%'), l('Charge 5m', 0.4), l('RAM', 61, '%'),
  l('Temp. CPU', 47, '°C', 'ok'), l('Démarrage', 1_700_000_000_000, 'date'), l('RAID', 'Normal', null, 'ok'), l('En service', 90_000, 's')],
sections: [{ titre: 'Réseau', mesures: [l('Réception', 2_400_000, 'o/s'), l('Émission', 310_000, 'o/s')] },
  { titre: 'Ventilation', mesures: [l('Ventilo 1', 1150, 'tr/min')] }],
volumes: [{ position: 1, nom: 'Données', utilise: 4e12, libre: 4e12, total: 8e12 }],
disques: [{ position: 1, modele: 'Disque fictif', temperature: 33, etat: 'ok' }] });

test('Serveur : un relevé complet donne un aperçu sain et toutes les rubriques', () => {
  const s = lireServeur(complet());
  assert.equal(s.cpu, 24);
  assert.equal(s.volumes[0].occupation, 50);
  assert.equal(sante(s).ton, 'ok');
  assert.deepEqual(rubriques(s).map((r) => r.id), ['apercu', 'activite', 'stockage', 'materiel']);
});

test('Serveur : RAID dégradé, disque et mémoire hors seuil remontent dans l’état, avec la rubrique concernée', () => {
  const d = complet();
  d.mesures = d.mesures.map((m) => m.libelle === 'RAID' ? l('RAID', 'Dégradé', null, 'erreur') : m.libelle === 'RAM' ? l('RAM', 95, '%') : m);
  d.disques[0].etat = 'attention';
  const e = sante(lireServeur(d));
  assert.equal(e.ton, 'erreur');
  assert.ok(e.causes.some((c) => c.texte === 'RAID dégradé' && c.rubrique === 'stockage'));
  assert.ok(e.causes.some((c) => /Mémoire/.test(c.texte) && c.rubrique === 'activite'));
  assert.ok(e.causes.some((c) => /Disque 1/.test(c.texte)));
});

test('Serveur : l’onglet Matériel reste accessible sans mesure instantanée', () => {
  const s = lireServeur({ demo: false, nom: 'Serveur', mesures: [l('Processeur', null, '%')] });
  assert.equal(s.cpu, null);
  assert.equal(s.temperature.valeur, null);
  assert.deepEqual(rubriques(s).map((r) => r.id), ['apercu', 'materiel']);
  assert.equal(sante(s).ton, 'inconnu');
  assert.deepEqual(lireServeur(null).volumes, []);
});

test('Serveur : les valeurs inattendues sont écartées', () => {
  const s = lireServeur({ mesures: [l('Processeur', '12', '%'), l('RAM', Infinity, '%')], volumes: [{ total: 10, utilise: 20 }, null], disques: 'x', sections: 4 });
  assert.equal(s.cpu, null);
  assert.equal(s.ram, null);
  assert.equal(s.volumes[0].occupation, null);
  assert.equal(s.disques.length, 0);
});

test('Serveur : unités et seuils', () => {
  assert.equal(octets(1_500_000), '1,5 Mo');
  assert.equal(debit(2_400_000), '2,4 Mo/s');
  assert.equal(octets(-1), null);
  assert.equal(duree(90_000), '1 j 1 h');
  assert.equal(duree(null), null);
  assert.deepEqual([50, 80, 92, null].map(tonJauge), ['ok', 'attention', 'erreur', 'inconnu']);
});

test('Serveur : une réponse sans aucune mesure exploitable donne « Relevés indisponibles », jamais un état sain', () => {
  const vide = { demo: false, nom: 'Serveur', mesures: [l('Processeur', null, '%'), l('RAM', null, '%'), l('Temp. CPU', null, '°C', 'inconnu'),
    l('RAID', null, null, 'inconnu')], sections: [], volumes: [], disques: [] };
  const e = sante(lireServeur(vide));
  assert.equal(e.ton, 'inconnu');
  assert.equal(e.titre, 'Relevés indisponibles');
  assert.equal(sante(lireServeur({})).ton, 'inconnu');
  assert.equal(lireServeur(vide).raid.etat, 'inconnu');
  // Une seule mesure connue suffit à retrouver un état lisible.
  vide.mesures[0] = l('Processeur', 10, '%');
  assert.equal(sante(lireServeur(vide)).ton, 'ok');
});

test('Serveur : deux alertes d’une même rubrique restent distinctes', () => {
  const d = complet();
  d.mesures = d.mesures.map((m) => m.libelle === 'RAM' ? l('RAM', 88, '%') : m.libelle === 'Temp. CPU' ? l('Temp. CPU', 72, '°C', 'attention') : m);
  const causes = sante(lireServeur(d)).causes.filter((c) => ['activite', 'materiel'].includes(c.rubrique));
  assert.equal(causes.length, 2);
  assert.notEqual(causes[0].texte, causes[1].texte);
});
