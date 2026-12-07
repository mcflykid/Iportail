import assert from 'node:assert/strict';
import test from 'node:test';
import { ACTION_ECLAIRAGE, ACTION_VENTILATION, ACTION_VITESSE, CIBLES_CHAUFFE, FAMILLES_CONSIGNE, consignePossible, libelleValeur,
  limiteConsigne, modeChauffe, valeurChauffe, valeurOption }
  from '../portail/consignes.js';

const imprimante = 'a'.repeat(32);

function etat({ phase = 'au_repos', fraicheur = 'fraiche', actives = true, disponible = true,
  repos = {}, impression = {} } = {}) {
  return {
    commandes_actives: actives,
    etat: disponible ? 'disponible' : 'indisponible',
    imprimante,
    machine: { statut: { valeur: phase, fraicheur } },
    limites_chauffe: { repos, impression },
  };
}

const bornesRepos = { target_nozzle_temp: [180, 320], target_hotbed_temp: [0, 120] };
const bornesProjet = { target_nozzle_temp: [200, 260], target_hotbed_temp: [50, 100] };

test('la chauffe suit les bornes annoncées au repos et pendant une impression', () => {
  const repos = etat({ repos: bornesRepos });
  assert.equal(modeChauffe(repos), 'repos');
  assert.deepEqual(limiteConsigne(repos, 'chauffer', 'buse'), [180, 320]);
  assert.equal(consignePossible(repos, 'buse', 220), true);
  assert.equal(consignePossible(repos, 'buse', 179), false);
  assert.equal(consignePossible(repos, 'buse', 321), false);
  assert.equal(consignePossible(repos, 'plateau', 0), true);

  const impression = etat({ phase: 'en_cours', repos: bornesRepos, impression: bornesProjet });
  assert.equal(modeChauffe(impression), 'impression');
  assert.deepEqual(limiteConsigne(impression, 'chauffer', 'plateau'), [50, 100]);
  assert.equal(consignePossible(impression, 'buse', 220), true);
  assert.equal(consignePossible(impression, 'buse', 265), false);
  assert.equal(modeChauffe(etat({ phase: 'en_pause' })), 'impression');
});

test('une limite inconnue n’est jamais remplacée par une valeur par défaut', () => {
  const vide = etat();
  assert.equal(limiteConsigne(vide, 'chauffer', 'buse'), null);
  assert.equal(consignePossible(vide, 'buse', 0), false);
  assert.equal(limiteConsigne(etat({ repos: { target_nozzle_temp: [180] } }), 'chauffer', 'buse'), null);
  assert.equal(limiteConsigne(etat({ repos: { target_nozzle_temp: [300, 200] } }), 'chauffer', 'buse'), null);
  assert.equal(limiteConsigne(etat({ repos: { target_nozzle_temp: [-1, 200] } }), 'chauffer', 'buse'), null);
  assert.equal(limiteConsigne(etat({ repos: { target_nozzle_temp: [180.5, 220] } }), 'chauffer', 'buse'), null);
  assert.equal(limiteConsigne(vide, 'chauffer', 'autre'), null);
});

test('la chauffe reste fermée hors ligne, sans état frais ou sans commandes', () => {
  assert.equal(modeChauffe(etat({ fraicheur: 'ancienne', repos: bornesRepos })), null);
  assert.equal(modeChauffe(etat({ actives: false, repos: bornesRepos })), null);
  assert.equal(modeChauffe(etat({ disponible: false, repos: bornesRepos })), null);
  assert.equal(modeChauffe(etat({ phase: 'prechauffage', repos: bornesRepos })), null);
  assert.equal(modeChauffe(etat({ phase: 'nivellement', repos: bornesRepos })), null);
  assert.equal(modeChauffe({ ...etat({ repos: bornesRepos }), imprimante: '' }), null);
  assert.equal(consignePossible(etat({ actives: false, repos: bornesRepos }), 'buse', 220), false);
});

test('la saisie reste un entier court, borné par les limites annoncées', () => {
  assert.equal(valeurChauffe('220'), 220);
  assert.equal(valeurChauffe(' 0 '), 0);
  assert.equal(valeurChauffe(''), null);
  assert.equal(valeurChauffe('-20'), null);
  assert.equal(valeurChauffe('22,5'), null);
  assert.equal(valeurChauffe('1e2'), null);
  assert.equal(valeurChauffe('1000'), null);
  assert.equal(valeurChauffe(null), null);
  assert.equal(consignePossible(etat({ repos: bornesRepos }), 'buse', '220'), false);
  assert.equal(consignePossible(etat({ repos: bornesRepos }), 'buse', 220.5), false);
});

test('les deux cibles gardent chacune leur limite annoncée', () => {
  assert.deepEqual(Object.keys(CIBLES_CHAUFFE), ['buse', 'plateau']);
  assert.equal(CIBLES_CHAUFFE.buse.champLimite, 'target_nozzle_temp');
  assert.equal(CIBLES_CHAUFFE.plateau.champLimite, 'target_hotbed_temp');
  const resultat = etat({ repos: { target_hotbed_temp: [0, 120] } });
  assert.equal(consignePossible(resultat, 'plateau', 60), true);
  assert.equal(consignePossible(resultat, 'buse', 60), false);
});

test('un relevé absent ne fait jamais échouer la décision', () => {
  assert.equal(modeChauffe(undefined), null);
  assert.equal(modeChauffe({}), null);
  assert.equal(limiteConsigne(null, 'chauffer', 'buse'), null);
  assert.equal(consignePossible({}, 'buse', 220), false);
});

test('la ventilation ne propose que les ventilateurs déclarés, dans leurs bornes', () => {
  const resultat = { ...etat(), limites_ventilation: { repos: { fan_speed_pct: [0, 100] },
    impression: { fan_speed_pct: [20, 80] } } };
  assert.deepEqual(limiteConsigne(resultat, ACTION_VENTILATION, 'piece'), [0, 100]);
  assert.equal(limiteConsigne(resultat, ACTION_VENTILATION, 'caisson'), null);
  assert.equal(limiteConsigne(resultat, ACTION_VENTILATION, 'buse'), null);
  assert.equal(consignePossible(resultat, 'piece', 100, ACTION_VENTILATION), true);
  assert.equal(consignePossible(resultat, 'piece', 101, ACTION_VENTILATION), false);
  // Une cible de chauffe ne lit jamais les bornes de ventilation, et inversement.
  assert.equal(consignePossible(resultat, 'piece', 40), false);
  const impression = { ...resultat, machine: { statut: { valeur: 'en_cours', fraicheur: 'fraiche' } } };
  assert.equal(consignePossible(impression, 'piece', 10, ACTION_VENTILATION), false);
  assert.equal(consignePossible(impression, 'piece', 20, ACTION_VENTILATION), true);
});

test('l’éclairage n’admet que allumer ou éteindre, au repos comme en impression', () => {
  const bornes = { light_status: [0, 1] };
  const resultat = { ...etat(), limites_eclairage: { repos: bornes, impression: bornes } };
  assert.equal(consignePossible(resultat, 'lumiere', 1, ACTION_ECLAIRAGE), true);
  assert.equal(consignePossible(resultat, 'lumiere', 0, ACTION_ECLAIRAGE), true);
  assert.equal(consignePossible(resultat, 'lumiere', 2, ACTION_ECLAIRAGE), false);
  assert.equal(consignePossible(resultat, 'lumiere', 1, ACTION_VENTILATION), false);
  const impression = { ...resultat, machine: { statut: { valeur: 'en_pause', fraicheur: 'fraiche' } } };
  assert.equal(consignePossible(impression, 'lumiere', 1, ACTION_ECLAIRAGE), true);
  // Sans bornes publiées par le lecteur, rien n’est inventé.
  assert.equal(consignePossible(etat(), 'lumiere', 1, ACTION_ECLAIRAGE), false);
  const famille = FAMILLES_CONSIGNE[ACTION_ECLAIRAGE];
  const nombre = (valeur, unite) => valeur + unite;
  assert.equal(libelleValeur(famille, 1, nombre), 'allumé');
  assert.equal(libelleValeur(famille, 0, nombre), 'éteint');
  assert.equal(libelleValeur(FAMILLES_CONSIGNE[ACTION_VENTILATION], 40, nombre), '40 %');
});

test('la vitesse ne propose que les modes annoncés, et seulement pendant une impression', () => {
  const modes = [{ valeur: 0, libelle: 'Silencieux' }, { valeur: 2, libelle: 'Sport' }];
  const resultat = { ...etat({ phase: 'en_cours' }), modes_vitesse: modes,
    limites_vitesse: { repos: {}, impression: { print_speed_mode: [0, 2] } } };
  assert.deepEqual(limiteConsigne(resultat, ACTION_VITESSE, 'mode'), [0, 2]);
  assert.equal(consignePossible(resultat, 'mode', 2, ACTION_VITESSE), true);
  assert.equal(consignePossible(resultat, 'mode', 1, ACTION_VITESSE), false);
  assert.equal(consignePossible(resultat, 'mode', 2), false, 'la chauffe ne lit pas les modes');
  // Au repos, ou avec une liste invalide, aucun mode n’est admis.
  assert.equal(consignePossible({ ...resultat, machine: { statut: { valeur: 'au_repos', fraicheur: 'fraiche' } } }, 'mode', 2, ACTION_VITESSE), false);
  for (const liste of [[], [0, 0], ['2'], 2]) {
    assert.equal(limiteConsigne({ ...resultat, limites_vitesse: { impression: { print_speed_mode: liste } } }, ACTION_VITESSE, 'mode'), null);
  }
  const famille = FAMILLES_CONSIGNE[ACTION_VITESSE];
  assert.deepEqual(famille.interrupteur.map(option => valeurOption(resultat, option)), [0, null, 2]);
  assert.equal(libelleValeur(famille, 2, String, resultat), 'sport');
  assert.equal(famille.etatReleve({ machine: { mode_vitesse_libelle: { valeur: 'Standard' } } }), 'standard');
  assert.equal(famille.etatReleve({}), null);
});
