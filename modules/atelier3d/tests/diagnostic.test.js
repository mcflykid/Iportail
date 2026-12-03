import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { diagnostiquer } from '../../../outils/recette/diagnostic-atelier3d.mjs';
import { cas } from '../../../test/exemples/diagnostic-atelier3d.mjs';

const lire = nom => diagnostiquer(cas[nom]);
const boitier = nom => lire(nom).ace.boitiers[0];

test('simule une session valide sans assimiler l’absence de rapport à une absence d’ACE', () => {
  const rapport = lire('session-valide');
  assert.deepEqual(rapport.etapes_session, ['valide']);
  assert.equal(rapport.catalogue.etat, 'lu');
  assert.equal(rapport.machine.etat, 'rapport_manquant');
  assert.equal(boitier('session-valide').etat, 'rapport_manquant');
  assert.equal(lire('kobra-sans-ace').ace.etat, 'kobra_sans_ace');
});

test('simule au plus une reprise après un refus de session sans données', () => {
  const echec = lire('session-refusee');
  assert.deepEqual(echec.etapes_session, ['valide', 'session_refusee', 'session_refusee']);
  assert.deepEqual(echec.catalogue, { etat: 'bloque_session', code: 10001 });
  const succes = lire('reconnexion');
  assert.deepEqual(succes.etapes_session, ['valide', 'session_refusee', 'valide']);
  assert.equal(succes.catalogue.etat, 'lu');
  const contradictoire = diagnostiquer({
    ...cas.reconnexion,
    tentatives: [
      { ...cas.reconnexion.tentatives[0], catalogue: { http: 200, corps: { code: 10001, data: [] } } },
      cas.reconnexion.tentatives[1],
    ],
  });
  assert.deepEqual(contradictoire.etapes_session, ['valide']);
  assert.equal(contradictoire.catalogue.etat, 'catalogue_refuse');
});

test('reconnaît la limite d’échange et arrête la simulation de la session', () => {
  const rapport = lire('echange-limite');
  assert.deepEqual(rapport.etapes_session, ['echange_limite']);
  assert.equal(rapport.catalogue.etat, 'non_tente');
});

test('distingue un refus HTTP 200/51000, une liste vide et une enveloppe invalide', () => {
  const rapport = lire('catalogue-refuse');
  assert.deepEqual(rapport.catalogue, { etat: 'catalogue_refuse', code: 51000 });
  assert.deepEqual(lire('catalogue-refuse-null').catalogue, rapport.catalogue);
  assert.equal(rapport.machine.etat, 'non_tentee');
  assert.equal(rapport.instantane_precedent.etat, 'archive');
  assert.equal(rapport.instantane_precedent.ace.boitiers[0].fraicheur, 'ancienne');
  assert.equal(lire('catalogue-vide').catalogue.etat, 'catalogue_vide');
  assert.equal(lire('catalogue-invalide').catalogue.etat, 'catalogue_invalide');
});

test('associe les rapports au modèle constructeur et à l’identifiant de la machine', () => {
  assert.equal(lire('selection-modele').machine.etat, 'kobra_introuvable');
  const rapport = lire('telemetrie-fraiche');
  assert.equal(rapport.machine.valeurs.statut, 'au_repos');
  assert.equal(rapport.machine.fraicheur, 'fraiche');
  assert.equal(boitier('telemetrie-fraiche').age_s, 10);
  assert.equal(boitier('ace-autre-machine').etat, 'rapport_manquant');
});

test('qualifie séparément l’âge et la complétude, sans fusionner une ancienne mesure', () => {
  const partiel = boitier('ace-partiel');
  assert.equal(partiel.etat, 'partiel');
  assert.equal(partiel.fraicheur, 'fraiche');
  assert.deepEqual(partiel.valeurs, { temperature_c: null, humidite_pct: 0 });
  const ancien = boitier('ace-ancien');
  assert.equal(ancien.etat, 'complet');
  assert.equal(ancien.fraicheur, 'ancienne');
  assert.equal(ancien.age_s, 300);
  assert.deepEqual(boitier('ace-apres-reception'), boitier('telemetrie-fraiche'));
  assert.equal(boitier('horodatage-manquant').fraicheur, 'inconnue');
  assert.equal(boitier('horodatage-manquant').age_s, null);
});

test('tolère les champs nuls ou omis dans les rapports partiels', () => {
  const rapport = boitier('donnees-manquantes');
  assert.equal(rapport.etat, 'donnees_manquantes');
  assert.deepEqual(rapport.valeurs, { temperature_c: null, humidite_pct: null });
});

test('sépare un profil absent ou illisible du matériel MQTT manquant', () => {
  for (const [nom, etat] of [['profil-absent', 'materiel_client_absent'], ['profil-invalide', 'profil_invalide']]) {
    const rapport = lire(nom);
    assert.equal(rapport.materiel_client.etat, etat);
    assert.deepEqual(rapport.etapes_session, []);
    assert.equal(rapport.catalogue.etat, 'non_tente');
  }
  assert.equal(lire('mqtt-absent').materiel_client.mqtt, 'absent');
  assert.equal(lire('mqtt-absent').catalogue.etat, 'lu');
  assert.equal(boitier('mqtt-absent').etat, 'rapport_manquant');
});

test('la CLI exécute seulement les fixtures intégrées et marque chaque résultat', () => {
  const commande = ['outils/recette/diagnostic-atelier3d.mjs'];
  const run = spawnSync(process.execPath, commande, { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const sorties = JSON.parse(run.stdout);
  assert.deepEqual(Object.keys(sorties), Object.keys(cas));
  for (const rapport of Object.values(sorties)) {
    assert.equal(rapport.simulation, true);
    assert.equal(rapport.source, 'fixture');
    assert.doesNotMatch(JSON.stringify(rapport), /external_shelves|sessionValide|请求过于频繁|humidité_brute/);
  }

  const invalide = spawnSync(process.execPath, [...commande, '/profil/cloud.json'], { encoding: 'utf8' });
  assert.equal(invalide.status, 2);
  assert.equal(invalide.stdout, '');
  assert.match(invalide.stderr, /Usage/);
  assert.doesNotMatch(invalide.stderr, /\/profil\/cloud.json/);
});
