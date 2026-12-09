import assert from 'node:assert/strict';
import test from 'node:test';
import { couleursActives, creerJournalDemarrage, creerJournalWidgets, expurger, valeursSensibles } from '../server/journal-technique.js';

test('le diagnostic filtre les valeurs libres et borne les refus répétés', () => {
  for (const detail of ['0', '1']) {
    const traces = [];
    let maintenant = 0;
    const diagnostic = creerJournalDemarrage({ IPORTAIL_LOG_FORMAT: 'json', ROLE: 'fixture-adresse', IPORTAIL_LOG_DETAIL: detail },
      ligne => traces.push(ligne), { horloge: () => maintenant, version: '0.2.40' });
    diagnostic.phase('migration');
    const erreur = new Error('fixture-chemin', { cause: new Error('fixture-secret') });
    diagnostic.echec(erreur);
    diagnostic.echec(erreur);
    diagnostic.evenement('fixture-jeton');
    maintenant = 60_000;
    diagnostic.echec(erreur);
    assert.equal(traces.length, 2);
    const evenement = JSON.parse(traces[0]);
    assert.deepEqual(evenement, {
      date: '1970-01-01T00:00:00.000Z', niveau: 'ERREUR', id: 'migration_bloquee',
      version: '0.2.40', role: 'invalide', phase: 'migration',
      message: 'Reprise locale interrompue. Vérifiez le volume et le coffre.',
    });
    assert.doesNotMatch(traces.join('\n'), /fixture-/);
  }
});

test('une intégration connue signale les transitions sans relayer les données de l’erreur', () => {
  const traces = [];
  const diagnostic = creerJournalDemarrage({ IPORTAIL_LOG_FORMAT: 'json', ROLE: 'prive' }, ligne => traces.push(JSON.parse(ligne)), {
    horloge: () => 0, version: '0.2.40',
  });
  const erreur = new Error('fixture-hote', { cause: Object.assign(new Error('fixture-cle'), { code: 'CERT_HAS_EXPIRED' }) });
  diagnostic.integration('fixture-nom', 'en_panne', erreur);
  diagnostic.integration('Plex', 'disponible');
  diagnostic.integration('Plex', 'en_panne', erreur);
  diagnostic.integration('Plex', 'en_panne', erreur);
  diagnostic.integration('Plex', 'disponible');
  assert.deepEqual(traces.map(({ id, integration }) => [id, integration]), [
    ['integration_disponible', 'Plex'], ['widget_tls_expire', 'Plex'], ['integration_retablie', 'Plex'],
  ]);
  assert.doesNotMatch(JSON.stringify(traces), /fixture-/);
});


test('la lecture des widgets garde ses métriques dans le journal technique structuré', () => {
  const traces = [];
  const diagnostic = creerJournalDemarrage({ IPORTAIL_LOG_FORMAT: 'json', ROLE: 'prive', IPORTAIL_LOG_DETAIL: '1' },
    ligne => traces.push(JSON.parse(ligne)), { horloge: () => 0, version: '0.2.41-dev.11' });
  const tracer = creerJournalWidgets({ detail: true, journal: () => assert.fail('Le journal libre ne doit pas recevoir l’événement.'),
    diagnostic, horloge: () => 0 });
  tracer('lecture', 125, { releve: { 'X-Releve-Age': '15', 'X-Releve-Cycle': '30' } });
  tracer('serveur', 1_250, { erreur: new Error('fixture-secret', { cause: Object.assign(new Error('fixture-host'), { code: 'ECONNREFUSED' }) }) });
  assert.deepEqual(traces.map(ligne => [ligne.id, ligne.integration, ligne.details]), [
    ['widget_lecture', 'lecture', { dureeMs: 125, etat: 'cache-frais', ageSecondes: 15 }],
    ['widget_lecture', 'serveur', { dureeMs: 1250, etat: 'échec', diagnostic: 'widget_reseau' }],
  ]);
  assert.doesNotMatch(JSON.stringify(traces), /fixture-/);
});

// #647 : messages libres, filtrage et format. Toutes les valeurs « sentinelle » sont fictives.
const SENTINELLES = {
  SYNOLOGY_PASSWORD: 'sentinelle-mdp-fictif', PLEX_TOKEN: 'sentinelle-jeton-fictif',
  SYNOLOGY_URL: 'https://nas-sentinelle.example:5001', DISCORD_WEBHOOK: 'https://discord.example/api/webhooks/sentinelle-crochet',
};

test('expurger retire adresses, liens, jetons et codes, et garde le texte utile', () => {
  const texte = 'depuis 192.168.1.20 et 2001:db8:85a3::8a2e:370:7334, matériel aa:bb:cc:dd:ee:ff, lien https://compte:mdp@nas.example/x?jeton=1, '
    + 'courriel personne@exemple.example, Authorization: Bearer abc.def, token=valeur-sentinelle, code ABCD-EFGH, secours ABCDE-FGHJK, '
    + 'opaque ' + 'Q'.repeat(30) + ', secret de config sentinelle-mdp-fictif ; à 12:30:45, version 0.2.42-dev.1, rev 12';
  const propre = expurger(texte, valeursSensibles(SENTINELLES), 1000);
  for (const fuite of ['192.168', '2001:db8', 'aa:bb', 'nas.example', 'personne@', 'abc.def', 'valeur-sentinelle', 'ABCD-EFGH', 'ABCDE-FGHJK', 'QQQQ', 'sentinelle'])
    assert.equal(propre.includes(fuite), false, fuite + ' → ' + propre);
  for (const garde of ['12:30:45', '0.2.42-dev.1', 'rev 12']) assert.ok(propre.includes(garde), garde);
  // Un code d'erreur Node reste lisible, une autre valeur de « code » est masquée.
  assert.equal(expurger('échec code=ECONNRESET, code: ABC123'), 'échec code=ECONNRESET, code=[masqué]');
  assert.equal(expurger('mot '.repeat(200)).length, 300);
});

test('les messages libres reçoivent un identifiant stable, un niveau et un texte expurgé, en normal comme en détaillé', () => {
  for (const detail of ['0', '1']) {
    const traces = [];
    const diagnostic = creerJournalDemarrage({ IPORTAIL_LOG_FORMAT: 'json', ROLE: 'prive', IPORTAIL_LOG_DETAIL: detail, ...SENTINELLES },
      (ligne, niveau) => traces.push([niveau, ligne]), { horloge: () => 0, version: '0.2.42' });
    diagnostic.message('[admin] connexion réussie');
    diagnostic.message('[admin] ⚠ Mot de passe DÉSACTIVÉ depuis 192.168.1.20');
    diagnostic.message('[catalogue] Lecture indisponible : sentinelle-jeton-fictif');
    diagnostic.message('[admin] connexion réussie');                  // même texte dans la minute : ignoré
    diagnostic.message('sans domaine');
    diagnostic.message(new Error('sentinelle-mdp-fictif'));
    const evenements = traces.map(([niveau, ligne]) => ({ niveau, ...JSON.parse(ligne) }));
    assert.deepEqual(evenements.map(e => [e.id, e.niveau]), [['journal_admin', 'INFO'], ['journal_admin', 'AVERTISSEMENT'],
      ['journal_catalogue', 'AVERTISSEMENT'], ['journal_application', 'INFO'], ['journal_application', 'INFO']]);
    assert.equal(evenements[1].message, 'Mot de passe DÉSACTIVÉ depuis [adresse]');
    assert.equal(evenements[0].phase, 'application');
    assert.doesNotMatch(traces.join('\n'), /sentinelle|192\.168/);
  }
});

test('le volume de messages libres est borné et le surplus est signalé', () => {
  const traces = [];
  let maintenant = 0;
  const diagnostic = creerJournalDemarrage({ IPORTAIL_LOG_FORMAT: 'json', ROLE: 'prive' }, ligne => traces.push(JSON.parse(ligne)), { horloge: () => maintenant, version: '0.2.42' });
  for (let i = 0; i < 150; i++) diagnostic.message('[fichiers] élément ' + i);
  assert.equal(traces.length, 120);
  maintenant = 60_000;
  diagnostic.message('[fichiers] reprise');
  assert.deepEqual(traces.slice(-2).map(e => [e.id, e.details?.ignores]), [['journal_limite', 30], ['journal_fichiers', undefined]]);
});

test('une erreur inattendue ne livre que son type et ses codes ; en mode détaillé, ses messages expurgés et ses lignes de code', () => {
  const imbriquee = new Error('échec vers https://nas-sentinelle.example avec sentinelle-mdp-fictif',
    { cause: Object.assign(new Error('sentinelle-jeton-fictif'), { code: 'ECONNREFUSED' }) });
  for (const detail of ['0', '1']) {
    const traces = [];
    creerJournalDemarrage({ IPORTAIL_LOG_FORMAT: 'json', ROLE: 'prive', IPORTAIL_LOG_DETAIL: detail, ...SENTINELLES }, ligne => traces.push(ligne),
      { horloge: () => 0, version: '0.2.42' }).inattendue(imbriquee);
    const [evenement] = traces.map(l => JSON.parse(l));
    assert.equal(evenement.id, 'erreur_inattendue');
    assert.equal(evenement.niveau, 'ERREUR');
    assert.match(evenement.message, /IPORTAIL_LOG_DETAIL=1/);
    assert.deepEqual(evenement.details.codes, ['ECONNREFUSED']);
    assert.equal('pile' in evenement.details, detail === '1');
    // Mode détaillé : messages de l'erreur et de sa cause, expurgés ; mode normal : aucun message.
    assert.deepEqual(evenement.details.messages, detail === '1' ? ['échec vers [lien] avec [masqué]', '[masqué]'] : undefined);
    if (detail === '1') assert.ok(evenement.details.pile.some(l => /^journal-technique\.test\.js:\d+$/.test(l)));
    assert.doesNotMatch(traces.join('\n'), /sentinelle/);
  }
});

test('le format texte est le défaut : une ligne lisible par événement, alignée, avec les champs utiles en fin de ligne', () => {
  const traces = [];
  const diagnostic = creerJournalDemarrage({ ROLE: 'prive', IPORTAIL_LOG_COULEUR: '0', IPORTAIL_LOG_DETAIL: '1', ...SENTINELLES },
    ligne => traces.push(ligne), { horloge: () => 0, version: '0.2.42' });
  diagnostic.evenement('demarrage');
  diagnostic.message('[admin] connexion réussie depuis 192.168.1.20');
  diagnostic.integration('Plex', 'en_panne', Object.assign(new Error('sentinelle-jeton-fictif'), { code: 'ECONNREFUSED' }));
  diagnostic.memoire('memoire_releve', { rssMo: 182 });
  diagnostic.evenement('migration_reprise_verifiee');
  diagnostic.inattendue(Object.assign(new Error('ligne 1\nligne 2 \u001b[31m sentinelle-mdp-fictif'), { code: 'ENOENT' }));
  const heure = '1970-01-01T00:00:00Z';   // date UTC ISO 8601, sans fuseau local ni ambiguïté
  assert.deepEqual(traces.slice(0, 5), [
    `${heure} INFO          [demarrage] Démarrage d’Iportail.  version=0.2.42 role=prive id=demarrage`,
    `${heure} INFO          [application] connexion réussie depuis [adresse]  id=journal_admin`,
    `${heure} AVERTISSEMENT [integration] Vérifiez que le service écoute et que son port est accessible depuis le conteneur.  integration=Plex id=widget_reseau`,
    `${heure} INFO          [memoire] Relevé de la mémoire.  rssMo=182 id=memoire_releve`,
    `${heure} DETAIL        [migration] Reprise locale vérifiée.  id=migration_reprise_verifiee`,
  ]);
  // Erreur : une seule ligne, sans pile brute ni caractère de contrôle, valeurs expurgées.
  assert.equal(traces.length, 6);
  assert.match(traces[5], /^1970-01-01T00:00:00Z ERREUR {8}\[configuration\] Erreur inattendue .* type=Error codes=ENOENT messages="ligne 1 ligne 2 +\[31m \[masqué\]" pile=journal-technique\.test\.js:\d+/);
  for (const ligne of traces) assert.doesNotMatch(ligne, /sentinelle|192\.168|\u001b|\n|    at /);
});

test('les couleurs ANSI suivent IPORTAIL_LOG_COULEUR, NO_COLOR et FORCE_COLOR ; le JSON n’en a jamais', () => {
  assert.equal(couleursActives({}), true);
  assert.equal(couleursActives({ NO_COLOR: '1' }), false);
  assert.equal(couleursActives({ NO_COLOR: '' }), true);
  assert.equal(couleursActives({ FORCE_COLOR: '0' }), false);
  assert.equal(couleursActives({ NO_COLOR: '1', IPORTAIL_LOG_COULEUR: '1' }), true);
  assert.equal(couleursActives({ FORCE_COLOR: '1', IPORTAIL_LOG_COULEUR: '0' }), false);
  const lignes = (env) => {
    const traces = [];
    const diagnostic = creerJournalDemarrage({ ROLE: 'prive', IPORTAIL_LOG_DETAIL: '1', ...env }, ligne => traces.push(ligne),
      { horloge: () => 0, version: '0.2.42' });
    for (const id of ['demarrage', 'proxy_confiance_absente', 'configuration_invalide', 'migration_reprise_verifiee']) diagnostic.evenement(id);
    return traces;
  };
  const [info, avertissement, erreur, detail] = lignes({});
  assert.match(info, /\u001b\[36mINFO {9}\u001b\[0m/);
  assert.match(avertissement, /\u001b\[1;33mAVERTISSEMENT\u001b\[0m/);
  assert.match(erreur, /\u001b\[1;31mERREUR {7}\u001b\[0m/);
  assert.match(detail, /^\u001b\[90m[^\u001b]+\u001b\[0m$/);
  assert.doesNotMatch(lignes({ NO_COLOR: '1' }).join('\n'), /\u001b/);
  const json = lignes({ IPORTAIL_LOG_FORMAT: 'json', IPORTAIL_LOG_COULEUR: '1' });
  assert.doesNotMatch(json.join('\n'), /\u001b/);
  assert.deepEqual(json.map(l => JSON.parse(l).id), ['demarrage', 'proxy_confiance_absente', 'configuration_invalide', 'migration_reprise_verifiee']);
});

// #647 : un nom d’hôte, d’appareil ou de compte n’est ni un lien ni une adresse, mais c’est une donnée d’intégration.
test('expurger masque noms d’hôte, noms d’appareil et de compte, en gardant la cause et les noms de fichiers', () => {
  const cas = [
    ['getaddrinfo ENOTFOUND nas-fictif.exemple.test', 'getaddrinfo ENOTFOUND [hôte]'],
    ['getaddrinfo ENOTFOUND nas-fictif', 'getaddrinfo ENOTFOUND [hôte]'],
    ['connect ECONNREFUSED nas-fictif.exemple.test:8883', 'connect ECONNREFUSED [hôte]'],
    ['Host: broker.exemple.test. is not in the cert\'s altnames: DNS:autre.exemple.test',
      'Host=[masqué] is not in the cert\'s altnames: DNS:[hôte]'],
    ['connexion de user=jean-fictif sur serveur=salon-fictif', 'connexion de user=[masqué] sur serveur=[masqué]'],
    ['imprimante : Kobra-Salon, sn=ABC1234567', 'imprimante=[masqué], sn=[masqué]'],
    ['Erreur dans journal-technique.js:12 pour la version 0.2.43', 'Erreur dans journal-technique.js:12 pour la version 0.2.43'],
  ];
  for (const [entree, attendu] of cas) assert.equal(expurger(entree), attendu, entree);
});
