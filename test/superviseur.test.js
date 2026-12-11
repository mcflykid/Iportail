import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { identitePortail, identiteProxy, prendreIdentite, SOCKET_FILTREE, SOCKET_MOTEUR } from '../server/identite.js';
import { construction } from '../server/docker-proxy.js';
import { EVENEMENT_PLAN, delaiRelance, exigerDossierSocket, planifierDocker, superviser } from '../server/superviseur.js';
import { creerJournalDemarrage } from '../server/journal-technique.js';
import { ARRET_ENFANT } from '../server/arret-enfant.js';

// Processus fictif : reproduit le noyau, qui retire les capacités dès que root quitte ses trois identifiants.
function processusFictif({ uid = 0, garderRoot = false, sansCapacites = false } = {}) {
  const etat = { uid, euid: uid, gid: uid, egid: uid, groupes: [uid], appels: [] };
  const permis = () => etat.euid === 0 && !sansCapacites;
  return {
    etat,
    getuid: () => etat.uid, geteuid: () => etat.euid, getgid: () => etat.gid, getegid: () => etat.egid, getgroups: () => etat.groupes,
    setgroups(g) { if (!permis()) throw new Error('EPERM'); etat.appels.push(['setgroups', g]); etat.groupes = g; },
    setgid(g) { if (!permis()) throw new Error('EPERM'); etat.appels.push(['setgid', g]); etat.gid = etat.egid = g; },
    setuid(u) {
      if (!permis() && !garderRoot) throw new Error('EPERM');
      etat.appels.push(['setuid', u]); etat.uid = etat.euid = u;
    },
  };
}
const socket = (gid, uid = 0) => () => ({ isSocket: () => true, gid, uid });

test('chaque enfant quitte root pour son compte, sans retour possible', () => {
  const portail = processusFictif();
  prendreIdentite(identitePortail(true), portail);
  assert.deepEqual(portail.etat.appels, [['setgroups', [1000, 1002]], ['setgid', 1000], ['setuid', 1000]]);
  assert.deepEqual([portail.etat.uid, portail.etat.euid, portail.etat.gid, portail.etat.egid], [1000, 1000, 1000, 1000]);

  const proxy = processusFictif();
  prendreIdentite(identiteProxy(998), proxy);
  assert.deepEqual(proxy.etat.groupes, [1002, 1001, 998]);
  assert.deepEqual([proxy.etat.uid, proxy.etat.gid], [1001, 1002]);

  // Sans lecture de Docker, le portail n’a même pas le groupe de la socket filtrée.
  assert.deepEqual(identitePortail(false).groupes, [1000]);
  // Capacités absentes (ancienne configuration en root sans SETUID/SETGID) : refus, rien ne tourne en root.
  assert.throws(() => prendreIdentite(identitePortail(false), processusFictif({ sansCapacites: true })), /EPERM/);
  // Un noyau qui laisserait revenir en root fait échouer le démarrage.
  assert.throws(() => prendreIdentite(identitePortail(false), processusFictif({ garderRoot: true })), /incomplet/);
  // Groupes obtenus différents des groupes demandés (en trop ou manquant) : refus.
  for (const obtenus of [[1000, 1002, 0], [1000]]) {
    const incomplet = processusFictif();
    incomplet.getgroups = () => obtenus;
    assert.throws(() => prendreIdentite(identitePortail(true), incomplet), /incomplet/, JSON.stringify(obtenus));
  }
});

test('le groupe de la socket du moteur ne va qu’au proxy, jamais au portail', () => {
  const plan = planifierDocker({ env: {}, uid: 0, lire: socket(998) });
  assert.equal(plan.motif, 'active');
  assert.ok(plan.proxy.groupes.includes(998));
  assert.ok(!identitePortail(true).groupes.includes(998));
  // Synology et Docker Desktop : socket root:root 0660. Le groupe 0 va au proxy seul, sans capacité.
  const racine = planifierDocker({ env: {}, uid: 0, lire: socket(0) });
  assert.equal(racine.motif, 'active');
  assert.deepEqual(racine.proxy, { uid: 1001, gid: 1002, groupes: [1002, 1001, 0] });
  assert.ok(!identitePortail(true).groupes.includes(0));
  // Socket du compte ou d’un groupe du portail : il pourrait l’ouvrir, refus.
  for (const [gid, uid] of [[1000, 0], [1002, 0], [998, 1000]]) {
    assert.equal(planifierDocker({ env: {}, uid: 0, lire: socket(gid, uid) }).motif, 'groupe_refuse', `${uid}:${gid}`);
  }
});

test('la lecture de Docker reste facultative et compatible avec les anciennes configurations', () => {
  const absente = () => { throw Object.assign(new Error('absente'), { code: 'ENOENT' }); };
  assert.deepEqual(planifierDocker({ env: {}, uid: 0, lire: absente }), { motif: 'absente', proxy: null });
  assert.equal(planifierDocker({ env: {}, uid: 0, lire: () => ({ isSocket: () => false }) }).motif, 'invalide');
  // Gardien séparé d’une ancienne installation : DOCKER_SOCKET déjà fourni, pas de proxy interne.
  assert.equal(planifierDocker({ env: { DOCKER_SOCKET: '/docker-lecture/proxy.sock' }, uid: 0, lire: socket(998) }).motif, 'externe');
  // user: 1000:1000 forcé : socket montée signalée par la table des montages, lecture désactivée avec avertissement.
  const montages = (avec) => () => `36 25 0:5 / /donnees rw - ext4 /dev/x rw\n${avec ? '40 25 0:6 /docker.sock /iportail-moteur/docker.sock ro - tmpfs tmpfs rw\n' : ''}`;
  assert.equal(planifierDocker({ env: {}, uid: 1000, lireMontages: montages(true) }).motif, 'sans_root');
  assert.equal(planifierDocker({ env: {}, uid: 1000, lireMontages: montages(false) }).motif, 'absente');
});

function scene(plan, env = { PATH: '/bin', SECRET_FICTIF: 'x' }) {
  const lances = [], minuteurs = [], sorties = [], signaux = new EventEmitter(), journal = [], messages = [];
  let instant = 0;
  const lancer = (executable, args, options) => {
    const enfant = Object.assign(new EventEmitter(), { args, options, messages: [], connected: true,
      send(message, rappel) { this.messages.push(message); rappel(); } });
    lances.push(enfant);
    return enfant;
  };
  const superviseur = superviser({ plan, env, lancer, signaux,
    journal: { evenement: (id) => journal.push(id), message: (texte) => messages.push(texte) },
    sortir: (code) => sorties.push(code), executable: 'node',
    minuteur: (f, ms) => { const m = { f, ms }; minuteurs.push(m); return m; }, annuler: (m) => { m.annule = true; },
    maintenant: () => instant });
  return { lances, minuteurs, sorties, signaux, journal, messages, superviseur, avancer: (ms) => { instant += ms; } };
}
const role = (enfant) => enfant.args[1];
const planActif = planifierDocker({ env: {}, uid: 0, lire: socket(998) });

test('le superviseur lance le proxy sous son compte, avec un environnement réduit', () => {
  const s = scene(planActif);
  assert.deepEqual(s.lances.map(role), ['proxy', 'portail']);
  const [proxy, portail] = s.lances;
  assert.deepEqual(proxy.args.slice(1), ['proxy', '998']);
  assert.equal(proxy.options.env.SECRET_FICTIF, undefined);
  assert.equal(proxy.options.env.DOCKER_PROXY_SOCKET, SOCKET_FILTREE);
  assert.equal(proxy.options.env.DOCKER_MOTEUR_SOCKET, SOCKET_MOTEUR);
  assert.equal(portail.options.env.DOCKER_SOCKET, SOCKET_FILTREE);
  assert.equal(portail.options.env.SECRET_FICTIF, 'x');
  // Sans socket : le portail seul, sans DOCKER_SOCKET.
  const seul = scene({ motif: 'absente', proxy: null });
  assert.deepEqual(seul.lances.map(role), ['portail']);
  assert.equal(seul.lances[0].options.env.DOCKER_SOCKET, undefined);
});

test('avec un proxy de socket amont, le proxy interne n’a ni socket du moteur, ni groupe de socket', () => {
  const amont = 'tcp://socket-proxy-fictif:2375';
  const absente = () => { throw Object.assign(new Error('absente'), { code: 'ENOENT' }); };
  const plan = planifierDocker({ env: { IPORTAIL_DOCKER_AMONT: ` ${amont} ` }, uid: 0, lire: absente });
  assert.deepEqual(plan, { motif: 'amont', proxy: { uid: 1001, gid: 1002, groupes: [1002] }, amont });
  assert.equal(EVENEMENT_PLAN.amont, undefined, 'le proxy interne journalise lui-même le résultat de sa sonde');
  const proxy = processusFictif();
  prendreIdentite(plan.proxy, proxy);
  assert.deepEqual([proxy.etat.uid, proxy.etat.gid, proxy.etat.groupes], [1001, 1002, [1002]]);
  // Socket du moteur encore montée : avertissement, et son groupe n’est pas donné au proxy.
  const avecSocket = planifierDocker({ env: { IPORTAIL_DOCKER_AMONT: amont }, uid: 0, lire: socket(998) });
  assert.equal(avecSocket.motif, 'amont_avec_socket');
  assert.deepEqual(avecSocket.proxy.groupes, [1002]);
  assert.equal(EVENEMENT_PLAN.amont_avec_socket, 'docker_amont_socket_montee');
  // Adresse invalide ou conteneur sans root : pas de lecture de Docker, avec un avertissement.
  for (const valeur of ['http://socket-proxy:2375', 'unix:///var/run/docker.sock', 'tcp://proxy.exemple.test:2375']) {
    assert.deepEqual(planifierDocker({ env: { IPORTAIL_DOCKER_AMONT: valeur }, uid: 0, lire: socket(998) }),
      { motif: 'amont_invalide', proxy: null }, valeur);
  }
  assert.deepEqual(planifierDocker({ env: { IPORTAIL_DOCKER_AMONT: amont }, uid: 1000 }), { motif: 'amont_sans_root', proxy: null });
  for (const motif of ['amont_invalide', 'amont_sans_root']) assert.match(EVENEMENT_PLAN[motif], /^docker_amont_/);
  // Modes existants inchangés : DOCKER_SOCKET externe reste prioritaire, une variable vide ne change rien.
  assert.equal(planifierDocker({ env: { DOCKER_SOCKET: '/docker-lecture/proxy.sock', IPORTAIL_DOCKER_AMONT: amont }, uid: 0 }).motif, 'externe');
  assert.deepEqual(planifierDocker({ env: { IPORTAIL_DOCKER_AMONT: ' ' }, uid: 0, lire: socket(998) }), planActif);
});

test('le superviseur transmet l’amont au seul proxy interne, sans la socket du moteur', () => {
  const s = scene({ motif: 'amont', proxy: identiteProxy(null), amont: 'tcp://socket-proxy-fictif:2375' });
  const [proxy, portail] = s.lances;
  assert.deepEqual(proxy.args.slice(1), ['proxy', 'amont']);
  assert.equal(proxy.options.env.DOCKER_AMONT, 'tcp://socket-proxy-fictif:2375');
  assert.equal(proxy.options.env.DOCKER_MOTEUR_SOCKET, undefined);
  assert.equal(proxy.options.env.DOCKER_PROXY_SOCKET, SOCKET_FILTREE);
  assert.equal(proxy.options.env.SECRET_FICTIF, undefined);
  assert.equal(portail.options.env.DOCKER_SOCKET, SOCKET_FILTREE);
  // Mode socket du moteur : le proxy ne reçoit pas d’amont.
  assert.equal(scene(planActif).lances[0].options.env.DOCKER_AMONT, undefined);
});

// #868 : sans la révision de l’image, le relais interne annonçait la version du paquet et le portail le croyait
// resté sur une autre image (« Relais de lecture Docker à mettre à jour »).
test('le relais interne reçoit la révision de l’image et annonce la même construction que le portail', () => {
  const env = { PATH: '/bin', SECRET_FICTIF: 'x', IPORTAIL_REVISION: '0123456789abcdef0123456789abcdef01234567' };
  for (const plan of [planActif, { motif: 'amont', proxy: identiteProxy(null), amont: 'tcp://socket-proxy-fictif:2375' }]) {
    const [proxy, portail] = scene(plan, env).lances;
    assert.equal(proxy.options.env.IPORTAIL_REVISION, env.IPORTAIL_REVISION);
    assert.equal(construction(proxy.options.env), construction(portail.options.env));
    assert.equal(proxy.options.env.SECRET_FICTIF, undefined);
  }
});

// #866 : sans le tmpfs /run/iportail-docker (ancien compose, image en lecture seule), le relais ne pouvait pas créer sa
// socket ; le journal répétait un message vague et la santé passait à « unhealthy ».
test('dossier de la socket filtrée inutilisable : lecture de Docker désactivée, avec la ligne tmpfs à reprendre', () => {
  const montages = (...lignes) => () => lignes.join('\n');
  const racine = (options) => `20 1 0:30 / / ${options} - overlay overlay ${options}`;
  const tmpfs = '30 20 0:40 / /run/iportail-docker rw,nosuid,nodev - tmpfs tmpfs rw,size=1024k,mode=750,uid=1001,gid=1002';
  const dossier = (uid = 1001, mode = 0o40750) => () => ({ isDirectory: () => true, uid, mode });
  const absent = () => { throw Object.assign(new Error('absent'), { code: 'ENOENT' }); };
  const amont = { motif: 'amont', proxy: identiteProxy(null), amont: 'tcp://socket-proxy-fictif:2375' };
  for (const plan of [planActif, amont]) {
    // Compose de la version : tmpfs monté, ou image modifiable (dossier de l’image, compte 1001).
    assert.equal(exigerDossierSocket(plan, { lire: dossier(), lireMontages: montages(racine('ro'), tmpfs) }), plan);
    assert.equal(exigerDossierSocket(plan, { lire: dossier(), lireMontages: montages(racine('rw,relatime')) }), plan);
    // Ancien compose : image en lecture seule sans tmpfs, dossier absent, ou qui n’appartient pas au relais.
    for (const [lire, lireMontages] of [[dossier(), montages(racine('ro,relatime'))], [absent, montages(racine('rw'))],
      [dossier(0), montages(racine('rw'), tmpfs)], [dossier(1001, 0o40550), montages(racine('rw'), tmpfs)],
      [() => ({ isDirectory: () => false, uid: 1001, mode: 0o100750 }), montages(racine('rw'))]]) {
      assert.deepEqual(exigerDossierSocket(plan, { lire, lireMontages }), { motif: 'dossier_socket_absent', proxy: null });
    }
  }
  // Sans relais prévu, rien n’est vérifié.
  const sansProxy = { motif: 'absente', proxy: null };
  assert.equal(exigerDossierSocket(sansProxy, { lire: absent, lireMontages: montages() }), sansProxy);
  const lignes = [];
  creerJournalDemarrage({ IPORTAIL_LOG_FORMAT: 'json' }, (ligne) => lignes.push(JSON.parse(ligne)), { version: '1.0.0' })
    .evenement(EVENEMENT_PLAN.dossier_socket_absent);
  assert.equal(lignes[0]?.id, 'docker_dossier_socket_absent');
  assert.equal(lignes[0].niveau, 'AVERTISSEMENT');
  assert.match(lignes[0].message, /tmpfs/);
  assert.match(lignes[0].message, /\/run\/iportail-docker:size=1m,uid=1001,gid=1002,mode=0750/);
});

test('un proxy qui tombe est relancé avec une attente croissante et plafonnée', () => {
  const s = scene(planActif);
  s.lances[0].emit('exit', 1);
  assert.deepEqual(s.journal, ['docker_proxy_relance']);
  assert.equal(s.minuteurs.at(-1).ms, 1000);
  s.minuteurs.at(-1).f();
  s.lances.at(-1).emit('exit', 1);
  assert.equal(s.minuteurs.at(-1).ms, 2000);
  assert.deepEqual([0, 1, 5, 6, 20].map(delaiRelance), [1000, 2000, 32_000, 60_000, 60_000]);
  // Après un service stable, l’attente repart du début.
  s.minuteurs.at(-1).f();
  s.avancer(120_000);
  s.lances.at(-1).emit('exit', 1);
  assert.equal(s.minuteurs.at(-1).ms, 1000);
  assert.deepEqual(s.sorties, []);
});

test('le message d’arrêt atteint les deux enfants quand le Compose interdit de les signaler', { timeout: 5000 }, async (t) => {
  t.mock.method(process, 'kill', () => assert.fail('le superviseur ne doit viser ni PID ni groupe'));
  const compose = readFileSync(new URL('../compose.yaml', import.meta.url), 'utf8');
  assert.match(compose, /user: "0:0"/);
  assert.match(compose, /cap_drop:\s*- ALL\s*cap_add:\s*- SETUID\s*- SETGID\s*security_opt:/);
  assert.equal(identitePortail(true).uid, 1000);
  assert.equal(planActif.proxy.uid, 1001);
  const enfants = [], erreurs = [], fermetures = [];
  const signaux = new EventEmitter();
  const sorties = new EventEmitter();
  const fin = once(sorties, 'sortie');
  const canal = new URL('../server/arret-enfant.js', import.meta.url);
  const lancer = (executable, [, role], options) => {
    const enfant = spawn(executable, ['--input-type=module', '-e', `
      import { ecouterArret, relayerArret } from ${JSON.stringify(canal.href)};
      relayerArret();
      process.channel.ref();
      ecouterArret(() => {
        process.send('fermé', () => process.exit(0));
      });
      process.send('prêt');
    `], { ...options, stdio: ['ignore', 'ignore', 'ignore', ...(Array.isArray(options.stdio) ? options.stdio.slice(3) : [])] });
    const tuer = enfant.kill.bind(enfant);
    t.after(() => { if (enfant.exitCode === null && enfant.signalCode === null) tuer('SIGKILL'); });
    enfant.kill = () => { throw Object.assign(new Error('Signal inter-UID interdit'), { code: 'EPERM' }); };
    fermetures.push(once(enfant, 'exit'));
    enfants.push({ role, enfant });
    return enfant;
  };
  superviser({ plan: planActif, signaux, lancer, sortir: (code) => sorties.emit('sortie', code),
    journal: { message: (texte) => erreurs.push(texte), evenement() {} } });
  assert.deepEqual(enfants.map(({ role }) => role), ['proxy', 'portail']);
  assert.ok(enfants.every(({ enfant }) => enfant.connected), 'les deux rôles ont un canal IPC');
  const recevoir = () => Promise.all(enfants.map(async ({ enfant }) => {
    const [message] = await once(enfant, 'message');
    return message;
  }));
  assert.deepEqual(await recevoir(), ['prêt', 'prêt']);
  const fermes = recevoir();
  signaux.emit('SIGTERM');
  assert.deepEqual(await fermes, ['fermé', 'fermé']);
  assert.deepEqual(await Promise.all(fermetures), [[0, null], [0, null]]);
  assert.deepEqual(await fin, [0]);
  assert.deepEqual(erreurs, []);
});

test('un arrêt reçu pendant le démarrage attend la fermeture ordonnée du portail', { timeout: 5000 }, async (t) => {
  const canal = new URL('../server/arret-enfant.js', import.meta.url);
  const demarrage = new URL('../server/application/demarrage-direct.js', import.meta.url);
  const enfant = spawn(process.execPath, ['--input-type=module', '-e', `
    import { once } from 'node:events';
    import { relayerArret } from ${JSON.stringify(canal.href)};
    import { demarrerDirectement } from ${JSON.stringify(demarrage.href)};
    relayerArret();
    process.channel.ref();
    process.send('prêt');
    // Le relais est enregistré en premier : il a traité la demande quand cette attente se termine.
    await once(process, 'message');
    await demarrerDirectement({ ROLE: 'public' }, { phase() {}, evenement() {} }, () => ({
      fermer: () => new Promise(resolve => process.send('fermé', resolve)),
    }));
  `], { env: {}, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  t.after(() => { if (enfant.exitCode === null && enfant.signalCode === null) enfant.kill('SIGKILL'); });
  const messages = [];
  enfant.on('message', (message) => messages.push(message));
  const fin = once(enfant, 'close');
  const [pret] = await once(enfant, 'message');
  assert.equal(pret, 'prêt');
  enfant.send(ARRET_ENFANT);
  assert.deepEqual(await fin, [0, null]);
  assert.deepEqual(messages, ['prêt', 'fermé']);
});

test('portail arrêté ou signal reçu : tout s’arrête, avec un délai borné', (contexte) => {
  contexte.mock.method(process, 'kill', () => assert.fail('aucun PID ni groupe ne doit être signalé, même à l’échéance'));
  const s = scene(planActif);
  const [proxy, portail] = s.lances;
  portail.emit('exit', 0);
  assert.deepEqual(proxy.messages, [ARRET_ENFANT]);
  proxy.emit('exit', 0);
  // Un portail arrêté de lui-même donne un code d’échec : Docker relance le conteneur.
  assert.deepEqual(s.sorties, [1]);

  const t = scene(planActif);
  t.signaux.emit('SIGTERM');
  assert.deepEqual(t.lances.map((e) => e.messages), [[ARRET_ENFANT], [ARRET_ENFANT]]);
  const limite = t.minuteurs.at(-1);
  assert.equal(limite.ms, 10_000);
  limite.f();
  assert.deepEqual(t.lances.map((e) => e.messages), [[ARRET_ENFANT], [ARRET_ENFANT]]);
  assert.deepEqual(t.messages, ['[superviseur] ⚠ ARRET_ENFANT_DELAI']);
  assert.deepEqual(t.sorties, [0]);
});

test('le superviseur attend encore un enfant qui se ferme 9,75 s après SIGTERM', () => {
  const s = scene(planActif);
  const [proxy, portail] = s.lances;
  s.signaux.emit('SIGTERM');
  portail.emit('exit', 0);

  // À l’instant où le proxy va sortir, exécuter le minuteur d’arrêt s’il est déjà échu.
  const limite = s.minuteurs.at(-1);
  if (limite.ms <= 9_750) limite.f();
  assert.deepEqual(s.sorties, []);
  proxy.emit('exit', 0);

  assert.deepEqual(s.sorties, [0]);
  assert.deepEqual(s.messages, []);
  assert.equal(limite.annule, true);
});

test('un refus synchrone EPERM est journalisé sans interrompre l’arrêt des autres enfants', () => {
  const s = scene(planActif);
  const [proxy, portail] = s.lances;
  proxy.send = () => { throw Object.assign(new Error('détail fictif'), { code: 'EPERM' }); };

  s.signaux.emit('SIGTERM');
  assert.deepEqual(s.messages, ['[superviseur] ⚠ EPERM']);
  assert.deepEqual(portail.messages, [ARRET_ENFANT]);
  portail.emit('exit', 0);
  assert.deepEqual(s.sorties, []);
  proxy.emit('exit', 0);
  assert.deepEqual(s.sorties, [0]);
  assert.equal(s.minuteurs.at(-1).annule, true);
});

test('des erreurs d’envoi IPC laissent le superviseur attendre les deux sorties', () => {
  const s = scene(planActif);
  const [proxy, portail] = s.lances;
  proxy.send = (_message, rappel) => rappel(Object.assign(new Error('détail fictif'), { code: 'EPIPE' }));
  portail.send = (_message, rappel) => rappel(Object.assign(new Error('autre détail fictif'), { code: 'ERR_IPC_CHANNEL_CLOSED' }));

  s.signaux.emit('SIGTERM');
  assert.deepEqual(s.messages, ['[superviseur] ⚠ EPIPE', '[superviseur] ⚠ ERR_IPC_CHANNEL_CLOSED']);
  assert.deepEqual(s.sorties, []);
  proxy.emit('exit', 0);
  assert.deepEqual(s.sorties, []);
  portail.emit('exit', 0);
  assert.deepEqual(s.sorties, [0]);
  assert.equal(s.minuteurs.at(-1).annule, true);
});

test('un canal fermé ne dispense pas d’attendre la sortie de l’enfant ou l’échéance', () => {
  const s = scene(planActif);
  s.lances[0].connected = false;
  s.signaux.emit('SIGTERM');
  assert.deepEqual(s.lances.map((e) => e.messages), [[], [ARRET_ENFANT]]);
  assert.deepEqual(s.sorties, []);
  s.lances[1].emit('exit', 0);
  assert.deepEqual(s.sorties, []);
  s.minuteurs.at(-1).f();
  assert.deepEqual(s.messages, ['[superviseur] ⚠ ARRET_ENFANT_DELAI']);
  assert.deepEqual(s.sorties, [0]);
});

test('un portail qui ne démarre pas déclenche l’arrêt en échec', () => {
  const s = scene({ proxy: null });
  const [portail] = s.lances;
  portail.emit('error', Object.assign(new Error('détail fictif'), { code: 'ENOENT' }));
  portail.emit('close', -2);
  assert.deepEqual(s.messages, ['[superviseur] ⚠ ENOENT']);
  assert.deepEqual(s.sorties, [1]);
});
