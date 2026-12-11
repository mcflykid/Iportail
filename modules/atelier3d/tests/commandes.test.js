import assert from 'node:assert/strict';
import test from 'node:test';
import { ControleCommandes } from '../commandes.mjs';

const session = 'a'.repeat(64);
const autreSession = 'b'.repeat(64);
const imprimante = 'c'.repeat(32);

function fixture(options = {}) {
  let maintenant = 100_000;
  const etat = { imprimante, tache: 7, phase: 'en_cours', luA: maintenant };
  const journal = [], transmissions = [];
  const controle = new ControleCommandes({
    actif: true, horloge: () => maintenant, lireEtat: async () => ({ ...etat }),
    noter: async entree => { journal.push(entree); },
    transmettre: async ordre => { transmissions.push(ordre); return 'acceptee'; },
    ...options,
  });
  return { controle, journal, transmissions,
    avancer: delai => { maintenant += delai; etat.luA = maintenant; },
    changer: changement => Object.assign(etat, changement) };
}

test('désactivé par défaut, action fermée et session réelle avant préparation', async () => {
  const sansConfiguration = new ControleCommandes();
  await assert.rejects(() => sansConfiguration.preparer('pause', session), { code: 'lecture_seule' });
  const { controle } = fixture();
  await assert.rejects(() => controle.preparer('restart', session), { code: 'action_inconnue' });
  await assert.rejects(() => controle.preparer('pause', 'essai'), { code: 'session_requise' });
});

test('confirmation liée à la session, à la tâche et inutilisable deux fois', async () => {
  const { controle, transmissions, changer } = fixture();
  const { jeton: ticket } = await controle.preparer('pause', session);
  await assert.rejects(() => controle.executer(ticket, autreSession), { code: 'confirmation_invalide' });
  changer({ tache: 8 });
  await assert.rejects(() => controle.executer(ticket, session), { code: 'tache_modifiee' });
  await assert.rejects(() => controle.executer(ticket, session), { code: 'confirmation_invalide' });
  assert.deepEqual(transmissions, []);
});

test('état ancien, expiration et action incompatible ne déclenchent aucun envoi', async () => {
  const { controle, transmissions, avancer, changer } = fixture();
  changer({ phase: 'en_pause' });
  await assert.rejects(() => controle.preparer('pause', session), { code: 'etat_incompatible' });
  changer({ phase: 'en_cours' });
  const { jeton: ticket } = await controle.preparer('pause', session);
  avancer(80_000);
  await assert.rejects(() => controle.executer(ticket, session), { code: 'confirmation_invalide' });
  changer({ luA: 1 });
  await assert.rejects(() => controle.preparer('pause', session), { code: 'etat_ancien' });
  assert.deepEqual(transmissions, []);
});

test('une commande en vol, rythme borné et journal explicite en cas de réponse ambiguë', async () => {
  const debut = Promise.withResolvers(), fin = Promise.withResolvers();
  let essais = 0;
  const { controle, journal, avancer } = fixture({
    transmettre: async () => { essais++; debut.resolve(); await fin.promise; throw Error('détail fictif privé'); },
  });
  const { jeton: premier } = await controle.preparer('pause', session);
  const { jeton: second } = await controle.preparer('pause', session);
  const enCours = controle.executer(premier, session);
  await debut.promise;
  await assert.rejects(() => controle.executer(second, session), { code: 'commande_en_cours' });
  fin.resolve();
  assert.equal(await enCours, 'incertaine');
  const { jeton: troisieme } = await controle.preparer('pause', session);
  await assert.rejects(() => controle.executer(troisieme, session), { code: 'frequence_limitee' });
  avancer(8000);
  assert.equal(essais, 1);
  assert.deepEqual(journal.map(ligne => ligne.resultat), ['en_cours', 'incertaine']);
  assert.doesNotMatch(JSON.stringify(journal), /détail fictif|aaaaaaaaaaaa|cccccccccccc/);
});

test('un journal indisponible bloque la transmission', async () => {
  const { controle, transmissions } = fixture({ noter: async () => { throw Error('fictif privé'); } });
  const { jeton: ticket } = await controle.preparer('pause', session);
  await assert.rejects(() => controle.executer(ticket, session), { code: 'journal_indisponible' });
  assert.deepEqual(transmissions, []);
});

test('les lancements depuis les sources et l’historique exigent la saisie et une référence', async () => {
  const reference = 'd'.repeat(32), preuve = 'e'.repeat(32);
  for (const action of ['lancer-interne', 'lancer-usb', 'reimprimer']) {
    const { controle, transmissions } = fixture({ lireEtat: async (choix, ref) => {
      assert.equal(choix, action);
      assert.equal(ref, reference);
      return { imprimante, preuve, fichier: 'Fictif.gcode', bobines: ['PLA'] };
    } });
    await assert.rejects(() => controle.preparer(action, session, '/fichiers/libre'), { code: 'confirmation_invalide' });
    const premier = await controle.preparer(action, session, reference);
    await assert.rejects(() => controle.executer(premier.jeton, session), { code: 'confirmation_invalide' });
    assert.deepEqual(transmissions, []);
    const second = await controle.preparer(action, session, reference);
    assert.equal(await controle.executer(second.jeton, session, 'PLATEAU DÉGAGÉ'), 'acceptee');
    assert.deepEqual(transmissions, [{ action, imprimante, expireA: 160_000, preuve, reference }]);
  }
});

test('le prévol transmet les avis de manque de filament sans jamais bloquer ni lancer', async () => {
  const avis = { code: 'filament_insuffisant', ace: 1, emplacement: 2, restant_g: 100, besoin_g: 125.5, relais: [3] };
  let alertes = [avis];
  const transmissions = [];
  const controle = new ControleCommandes({ actif: true,
    lireEtat: async () => ({ imprimante, preuve: 'e'.repeat(32), fichier: 'cube.gcode', bobines: ['PLA'], alertes }),
    noter: async () => {}, transmettre: async ordre => { transmissions.push(ordre); return 'acceptee'; },
  });
  assert.deepEqual((await controle.preparer('lancer', session, 'a'.repeat(32))).alertes, [avis]);
  assert.deepEqual(transmissions, []);
  // Une liste mal formée, trop longue ou chargée de champs inconnus est ignorée en bloc.
  for (alertes of [undefined, 'texte', new Array(9).fill(avis), [{ ...avis, nom: 'x' }], [{ ...avis, ace: 5 }],
    [{ ...avis, code: 'autre' }], [{ ...avis, restant_g: -1 }], [{ ...avis, relais: [1, 2, 3, 4] }], [null]]) {
    const ticket = await controle.preparer('lancer', session, 'a'.repeat(32));
    assert.deepEqual(ticket.alertes, []);
    assert.equal(ticket.fichier, 'cube.gcode');
  }
});

test('un changement de tâche pendant la journalisation bloque le départ', async () => {
  const contexte = fixture({ noter: async entree => {
    if (entree.resultat === 'en_cours') contexte.changer({ tache: 8 });
  } });
  const { jeton: ticket } = await contexte.controle.preparer('pause', session);
  assert.equal(await contexte.controle.executer(ticket, session), 'rejetee');
  assert.deepEqual(contexte.transmissions, []);
});

test('pause, reprise et arrêt se partagent la fréquence et la confirmation lie exactement l’action', async () => {
  const { controle, changer, avancer, transmissions } = fixture();
  const { jeton: pause } = await controle.preparer('pause', session);
  assert.equal(await controle.executer(pause, session), 'acceptee');
  changer({ phase: 'en_pause' });
  const { jeton: reprise } = await controle.preparer('reprise', session);
  await assert.rejects(() => controle.executer(reprise, session), { code: 'frequence_limitee' });
  avancer(6000);
  const { jeton: arret } = await controle.preparer('arreter', session);
  assert.equal(await controle.executer(arret, session), 'acceptee');
  assert.deepEqual(transmissions.map(({action}) => action), ['pause', 'arreter']);
});

// #895 : plus de mot à taper. L’arrêt reste lié à un ticket à usage unique de la même session.
test('un arrêt sans ticket valide ne touche ni au journal ni au transport', async () => {
  const { controle, journal, transmissions, avancer } = fixture();
  const { jeton } = await controle.preparer('arreter', session);
  await assert.rejects(() => controle.executer(jeton, autreSession), { code: 'confirmation_invalide' });
  await assert.rejects(() => controle.executer('f'.repeat(32), session), { code: 'confirmation_invalide' });
  avancer(60_000);
  await assert.rejects(() => controle.executer(jeton, session), { code: 'confirmation_invalide' });
  // Un ancien mot n’est plus admis, ni le mot du lancement : seul le lancement garde une saisie.
  for (const mot of ['ARRÊTER', 'PLATEAU DÉGAGÉ']) {
    const { jeton: avecMot } = await controle.preparer('arreter', session);
    await assert.rejects(() => controle.executer(avecMot, session, mot), { code: 'confirmation_invalide' });
  }
  assert.deepEqual(journal, []);
  assert.deepEqual(transmissions, []);
  const { jeton: neuf } = await controle.preparer('arreter', session);
  assert.equal(await controle.executer(neuf, session), 'acceptee');
  await assert.rejects(() => controle.executer(neuf, session), { code: 'confirmation_invalide' });
  assert.equal(transmissions.length, 1);
});

test('un lancement exige le plateau dégagé et réutilise le journal avec une preuve liée au fichier', async () => {
  const fichier = 'f'.repeat(32), preuve = 'e'.repeat(32);
  const contexte = fixture();
  const controle = contexte.controle;
  controle.lireEtat = async (action, reference) => {
    assert.equal(action, 'lancer');
    assert.equal(reference, fichier);
    return { imprimante, preuve, luA: 100_000, fichier: 'cube.gcode', bobines: ['ACE 1 · PLA'] };
  };
  const premier = await controle.preparer('lancer', session, fichier);
  assert.equal(premier.fichier, 'cube.gcode');
  await assert.rejects(() => controle.executer(premier.jeton, session), { code: 'confirmation_invalide' });
  assert.deepEqual(contexte.transmissions, []);
  assert.deepEqual(contexte.journal, []);
  const second = await controle.preparer('lancer', session, fichier);
  assert.equal(await controle.executer(second.jeton, session, 'PLATEAU DÉGAGÉ'), 'acceptee');
  assert.equal(contexte.transmissions[0].reference, fichier);
  assert.equal(contexte.transmissions[0].preuve, preuve);
  await assert.rejects(() => controle.executer(second.jeton, session, 'PLATEAU DÉGAGÉ'), { code: 'confirmation_invalide' });
});

test('le séchage exige un ticket de la même session et garde la preuve du boîtier côté serveur', async () => {
  const preuve = 'd'.repeat(32);
  const contexte = fixture({ lireEtat: async () => {
    return { imprimante, preuve, modele: 'ACE 2 Pro', temperature: 45, duree: 60 };
  } });
  const { controle, transmissions, journal } = contexte;
  const premier = await controle.preparer('secher', session, undefined, imprimante);
  assert.deepEqual(premier, { jeton: premier.jeton, imprimante, modele: 'ACE 2 Pro', temperature: 45, duree: 60 });
  await assert.rejects(() => controle.executer(premier.jeton, autreSession), { code: 'confirmation_invalide' });
  assert.deepEqual(journal, []);
  assert.deepEqual(transmissions, []);
  assert.equal(await controle.executer(premier.jeton, session), 'acceptee');
  await assert.rejects(() => controle.executer(premier.jeton, session), { code: 'confirmation_invalide' });
  assert.deepEqual(transmissions, [{ action: 'secher', imprimante, preuve, expireA: 160_000 }]);
  assert.doesNotMatch(JSON.stringify(journal), /dddddddd/);
});

test('les prévols ACE exigent la cible explicite avant toute lecture', async () => {
  let lectures = 0;
  const { controle } = fixture({ lireEtat: async () => { lectures += 1; return {}; } });
  for (const action of ['secher', 'charger', 'decharger', 'modifier-bobine']) {
    await assert.rejects(() => controle.preparer(action, session), { code: 'confirmation_invalide' });
  }
  assert.equal(lectures, 0);
});

test('la chauffe n’admet que des consignes fermées et borne chaque cible', async () => {
  const preuve = 'e'.repeat(32);
  const contexte = fixture({ lireEtat: async (_action, reference) => ({
    imprimante, preuve, etat: 'valide', tache: null, cible: reference.cible, valeur: reference.valeur,
    limite: reference.cible === 'buse' ? [0, 320] : [0, 120],
  }) });
  const { controle, transmissions } = contexte;
  for (const reference of [null, {}, { cible: 'buse' }, { cible: 'autre', valeur: 220 }, { cible: 'buse', valeur: -1 },
    { cible: 'buse', valeur: 321 }, { cible: 'plateau', valeur: 121 }, { cible: 'buse', valeur: 220, extra: 1 },
    { cible: 'buse', valeur: '220' }, { cible: 'buse', valeur: true }, { cible: 'buse', valeur: 220.5 }]) {
    await assert.rejects(() => controle.preparer('chauffer', session, reference), { code: 'confirmation_invalide' });
  }
  const buse = await controle.preparer('chauffer', session, { cible: 'buse', valeur: 220 });
  assert.equal(buse.imprimante, imprimante);
  assert.equal(Object.hasOwn(buse, 'preuve'), false);
  await assert.rejects(() => controle.executer(buse.jeton, autreSession), { code: 'confirmation_invalide' });
  assert.deepEqual(transmissions, []);
  const plateauZ = await controle.preparer('chauffer', session, { cible: 'plateau', valeur: 0 });
  assert.equal(await controle.executer(plateauZ.jeton, session), 'acceptee');
  assert.deepEqual(transmissions.at(-1),
    { action: 'chauffer', imprimante, expireA: 160_000, preuve, cible: 'plateau', valeur: 0, tache: null });
});

test('une chauffe au repos ne part pas si les limites sont inconnues ou la cible rejetée', async () => {
  const preuve = 'e'.repeat(32);
  const { controle, transmissions, journal } = fixture({ lireEtat: async (_action, reference) => ({
    imprimante, preuve, etat: reference.valeur === 220 ? 'inconnu' : 'rejet', tache: null,
  }) });
  for (const valeur of [220, 150]) {
    await assert.rejects(() => controle.preparer('chauffer', session, { cible: 'buse', valeur }), { code: 'etat_incompatible' });
  }
  await assert.rejects(() => controle.preparer('chauffer', session, { cible: 'buse', valeur: 321 }),
    { code: 'confirmation_invalide' });
  assert.deepEqual(transmissions, []);
  assert.deepEqual(journal, []);
});

test('une chauffe en tâche lie la preuve, la tâche et refuse un état relu différent', async () => {
  const preuve = 'e'.repeat(32);
  let etat = { imprimante, preuve, etat: 'valide', tache: 34, limite: [180, 260] };
  const contexte = fixture({ lireEtat: async () => ({ ...etat }) });
  const { controle, transmissions } = contexte;
  const ticket = await controle.preparer('chauffer', session, { cible: 'buse', valeur: 240 });
  etat = { ...etat, preuve: 'f'.repeat(32) };
  assert.equal(await controle.executer(ticket.jeton, session), 'rejetee');
  assert.deepEqual(transmissions, []);
  etat = { imprimante, preuve, etat: 'valide', tache: 34, limite: [180, 260] };
  const second = await controle.preparer('chauffer', session, { cible: 'buse', valeur: 240 });
  assert.equal(await controle.executer(second.jeton, session), 'acceptee');
  assert.deepEqual(transmissions, [{ action: 'chauffer', imprimante, preuve, expireA: 160_000, cible: 'buse', valeur: 240, tache: 34 }]);
});

test('la ventilation vise un ventilateur fermé, de 0 à 100 %, et exige un ticket neuf', async () => {
  const preuve = 'e'.repeat(32);
  const { controle, transmissions } = fixture({ lireEtat: async (_action, reference) => ({
    imprimante, preuve, etat: 'valide', tache: null, cible: reference.cible, valeur: reference.valeur, limite: [0, 100],
  }) });
  // Familles croisées refusées : chauffer ne vise pas un ventilateur, ventiler ne vise pas la buse.
  for (const [action, reference] of [['ventiler', { cible: 'buse', valeur: 40 }], ['chauffer', { cible: 'piece', valeur: 40 }],
    ['ventiler', { cible: 'piece', valeur: 101 }], ['ventiler', { cible: 'piece', valeur: -1 }],
    ['ventiler', { cible: 'toString', valeur: 1 }], ['ventiler', { cible: 'caisson', valeur: 50.5 }]]) {
    await assert.rejects(() => controle.preparer(action, session, reference), { code: 'confirmation_invalide' });
  }
  const ticket = await controle.preparer('ventiler', session, { cible: 'caisson', valeur: 0 });
  await assert.rejects(() => controle.executer(ticket.jeton, autreSession), { code: 'confirmation_invalide' });
  assert.equal(await controle.executer(ticket.jeton, session), 'acceptee');
  await assert.rejects(() => controle.executer(ticket.jeton, session), { code: 'confirmation_invalide' });
  assert.deepEqual(transmissions, [{ action: 'ventiler', imprimante, preuve, expireA: 160_000, cible: 'caisson', valeur: 0, tache: null }]);
});

test('l’éclairage n’accepte que 0 ou 1 sur la cible lumière, sans mot à taper', async () => {
  const preuve = 'f'.repeat(32);
  const { controle, transmissions } = fixture({ lireEtat: async (_action, reference) => ({
    imprimante, preuve, etat: 'valide', tache: null, cible: reference.cible, valeur: reference.valeur, limite: [0, 1],
  }) });
  for (const [action, reference] of [['eclairer', { cible: 'buse', valeur: 1 }], ['ventiler', { cible: 'lumiere', valeur: 1 }],
    ['eclairer', { cible: 'lumiere', valeur: 2 }], ['eclairer', { cible: 'lumiere', valeur: true }],
    ['eclairer', { cible: 'lumiere', valeur: '1' }], ['eclairer', { cible: 'lumiere', valeur: 1, canal: 1 }]]) {
    await assert.rejects(() => controle.preparer(action, session, reference), { code: 'confirmation_invalide' });
  }
  const ticket = await controle.preparer('eclairer', session, { cible: 'lumiere', valeur: 1 });
  await assert.rejects(() => controle.executer(ticket.jeton, session, 'ÉCLAIRER'), { code: 'confirmation_invalide' });
  const second = await controle.preparer('eclairer', session, { cible: 'lumiere', valeur: 0 });
  assert.equal(await controle.executer(second.jeton, session), 'acceptee');
  assert.deepEqual(transmissions, [{ action: 'eclairer', imprimante, preuve, expireA: 160_000, cible: 'lumiere', valeur: 0, tache: null }]);
});

test('la vitesse vise le seul mode, exige la même session et transmet la tâche relue', async () => {
  const preuve = '9'.repeat(32);
  const { controle, transmissions } = fixture({ lireEtat: async (_action, reference) => ({
    imprimante, preuve, etat: 'valide', tache: 34, cible: reference.cible, valeur: reference.valeur, limite: [0, 1, 2],
  }) });
  for (const [action, reference] of [['regler-vitesse', { cible: 'buse', valeur: 1 }], ['chauffer', { cible: 'mode', valeur: 1 }],
    ['regler-vitesse', { cible: 'mode', valeur: 100 }], ['regler-vitesse', { cible: 'mode', valeur: '2' }]]) {
    await assert.rejects(() => controle.preparer(action, session, reference), { code: 'confirmation_invalide' });
  }
  const ticket = await controle.preparer('regler-vitesse', session, { cible: 'mode', valeur: 2 });
  await assert.rejects(() => controle.executer(ticket.jeton, autreSession), { code: 'confirmation_invalide' });
  assert.equal(await controle.executer(ticket.jeton, session), 'acceptee');
  assert.deepEqual(transmissions, [{ action: 'regler-vitesse', imprimante, preuve, expireA: 160_000, cible: 'mode', valeur: 2, tache: 34 }]);
});

test('le chargement confirme un emplacement fermé et le déchargement ne permet pas de choisir le trajet', async () => {
  const preuve = 'd'.repeat(32);
  const contexte = fixture({ lireEtat: async (_action, choix, cible) => {
    assert.equal(cible, imprimante);
    return { imprimante, preuve, modele: 'ACE 2 Pro', emplacement: choix ?? 2, matiere: 'PLA', couleurs: ['#0C2D62'] };
  } });
  const { controle, transmissions } = contexte;
  for (const choix of ['2', 0, 5, true]) {
    await assert.rejects(() => controle.preparer('charger', session, choix, imprimante), { code: 'confirmation_invalide' });
  }
  await assert.rejects(() => controle.preparer('decharger', session, 2, imprimante), { code: 'confirmation_invalide' });
  const ticket = await controle.preparer('charger', session, 2, imprimante);
  assert.equal(ticket.emplacement, 2);
  assert.equal(Object.hasOwn(ticket, 'preuve'), false);
  await assert.rejects(() => controle.executer(ticket.jeton, autreSession), { code: 'confirmation_invalide' });
  assert.deepEqual(transmissions, []);
  const second = await controle.preparer('decharger', session, undefined, imprimante);
  assert.equal(await controle.executer(second.jeton, session), 'acceptee');
  assert.deepEqual(transmissions, [{ action: 'decharger', imprimante, expireA: 160_000, preuve, choix: null }]);
});

test('le remplacement automatique exige un ticket neuf et journalise une action sans paramètre libre', async () => {
  const preuve = 'd'.repeat(32);
  const contexte = fixture({ lireEtat: async (_action, _reference, cible) => {
    assert.equal(cible, imprimante);
    return { imprimante, preuve, modele: 'ACE 2 Pro' };
  } });
  const { controle, transmissions, journal } = contexte;
  for (const action of ['activer-relais', 'desactiver-relais']) {
  const { jeton } = await controle.preparer(action, session, undefined, imprimante);
    await assert.rejects(() => controle.executer(jeton, autreSession), { code: 'confirmation_invalide' });
    assert.equal(await controle.executer(jeton, session), 'acceptee');
    await assert.rejects(() => controle.executer(jeton, session), { code: 'confirmation_invalide' });
    assert.deepEqual(transmissions.at(-1), { action, imprimante, preuve, expireA: action === 'activer-relais' ? 160_000 : 165_000 });
    assert.equal(journal.at(-1).action, action);
    contexte.avancer(5000);
  }
  assert.equal(transmissions.length, 2);
});

test('la configuration ACE lie le profil et l’emplacement au jeton de confirmation', async () => {
  const preuve = 'd'.repeat(32);
  const choix = { emplacement: 2, profil: 'pla-blanc' };
  const { controle, transmissions } = fixture({ lireEtat: async (action, reference, cible) => {
    assert.equal(cible, imprimante);
    assert.equal(action, 'modifier-bobine');
    assert.deepEqual(reference, choix);
    return { imprimante, preuve, modele: 'ACE 2 Pro', emplacement: 2, matiere: 'PLA', couleurs: ['#FFFFFF'] };
  } });
  for (const reference of [{ ...choix, profil: 'inconnu' }, { ...choix, emplacement: 9 }, { ...choix, couleur: '#FFFFFF' }]) {
    await assert.rejects(() => controle.preparer('modifier-bobine', session, reference, imprimante), { code: 'confirmation_invalide' });
  }
  const plan = await controle.preparer('modifier-bobine', session, choix, imprimante);
  assert.deepEqual([plan.emplacement, plan.matiere, plan.couleurs], [2, 'PLA', ['#FFFFFF']]);
  await assert.rejects(() => controle.executer(plan.jeton, autreSession), { code: 'confirmation_invalide' });
  assert.equal(transmissions.length, 0);
  assert.equal(await controle.executer(plan.jeton, session), 'acceptee');
  assert.deepEqual(transmissions, [{ action: 'modifier-bobine', imprimante, preuve, choix, expireA: 160_000 }]);
});
