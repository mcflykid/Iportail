import assert from 'node:assert/strict';
import test from 'node:test';
import { creerReceptionAgora } from '../portail/reception-agora.js';

const session = {
  appid: 'a'.repeat(32), channel: 'canal-fictif', rtc_token: 'jeton-fictif', client_uid: 12, printer_uid: 13,
  encryption_mode: 'aes-128-gcm2', encryption_key: 'clef-fictive', encryption_kdf_salt: 'AAAA',
  duree_s: 30,
};

function fixture({ joindre = async () => {}, sansPiste = false } = {}) {
  const traces = [], evenements = new Map(), images = [];
  const piste = {};
  const autre = { uid: 14, hasVideo: true, videoTrack: { getMediaStreamTrack: () => ({}) } };
  const imprimante = { uid: 13, hasVideo: true, videoTrack: { getMediaStreamTrack: () => piste } };
  const client = {
    remoteUsers: sansPiste ? [autre] : [autre, imprimante],
    on: (nom, action) => evenements.set(nom, action),
    removeAllListeners: () => evenements.clear(),
    setEncryptionConfig: () => traces.push('chiffrement'),
    join: joindre,
    leave: async () => traces.push('quitter'),
    subscribe: async (utilisateur, type) => traces.push([utilisateur.uid, type]),
    publish: async () => traces.push('publier'),
  };
  const sdk = {
    setLogLevel: niveau => traces.push(['journal', niveau]),
    disableLogUpload: () => traces.push('couper les journaux'),
    createClient: options => { traces.push(options); return client; },
  };
  let premiereImage;
  const reception = creerReceptionAgora({ sdk, image(image, prete) {
    images.push(image);
    if (image) premiereImage = prete;
  }, etat: etat => traces.push(etat) });
  return { reception, traces, images, piste, evenements, decodage: () => premiereImage() };
}

// #892 : en mode « live », un spectateur (« audience ») est invisible des autres membres du canal ; l’imprimante
// n’envoie sa vidéo qu’à un membre qui se présente, comme l’app Anycubic et le client amont (rôle « host »).
test('reçoit seulement la vidéo de la Kobra et quitte sur fermeture', async () => {
  const { reception, traces, images, piste, evenements } = fixture();
  await reception.ouvrir(session);
  assert.deepEqual(traces.slice(0, 4), [['journal', 4], 'couper les journaux',
    { mode: 'live', codec: 'h264', role: 'host' }, 'chiffrement']);
  assert.ok(!traces.some(trace => trace === 'publier'), 'le lecteur ne publie jamais de piste');
  assert.deepEqual(traces.filter(trace => Array.isArray(trace) && trace[1] === 'video'), [[13, 'video']]);
  assert.equal(images.at(-1), piste);
  await reception.fermer();
  assert.equal(images.at(-1), null);
  assert.equal(traces.at(-1), 'quitter');
  assert.equal(evenements.size, 0);
});

test('la fermeture neutralise une ouverture qui arrive trop tard', async () => {
  const attente = Promise.withResolvers();
  const { reception, traces, images } = fixture({ joindre: () => attente.promise });
  const ouverture = reception.ouvrir(session);
  await reception.fermer();
  attente.resolve();
  await ouverture;
  assert.ok(traces.includes('quitter'));
  assert.ok(images.every(image => image === null));
  assert.ok(!traces.includes('direct'));
});

test('une expiration quitte Agora sans renouveler le jeton', async () => {
  const { reception, traces, evenements } = fixture();
  await reception.ouvrir(session);
  await evenements.get('token-privilege-did-expire')();
  assert.ok(traces.includes('expiree'));
  assert.ok(traces.includes('quitter'));
});

test('une session sans piste expire et libère son client', async ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { reception, traces, images, evenements } = fixture({ sansPiste: true });
  await reception.ouvrir(session);
  mock.timers.tick(20_000);
  assert.ok(traces.includes('sans_image'));
  assert.ok(traces.includes('quitter'));
  assert.deepEqual(images, [null]);
  assert.equal(evenements.size, 0);
});

test('la présence d’une piste ne suffit pas à annoncer le direct', async () => {
  const { reception, traces, decodage } = fixture();
  try {
    await reception.ouvrir(session);
    assert.ok(!traces.includes('direct'));
    decodage();
    assert.ok(traces.includes('direct'));
  } finally { await reception.fermer(); }
});

test('un échec de connexion Agora a son propre état', async () => {
  const { reception, traces } = fixture({ joindre: async () => { throw new Error('fictif'); } });
  await reception.ouvrir(session);
  assert.ok(traces.includes('ouverture_impossible'));
  assert.ok(traces.includes('quitter'));
});

test('une piste sans image décodée expire même après abonnement', async ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { reception, traces, images, decodage } = fixture();
  await reception.ouvrir(session);
  mock.timers.tick(20_000);
  decodage();
  assert.ok(traces.includes('sans_image'));
  assert.ok(!traces.includes('direct'));
  assert.equal(images.at(-1), null);
});

// #186 : une coupure réseau en plein direct libère le client ; une nouvelle ouverture repart d’une session neuve.
test('une coupure du flux en direct est signalée et une nouvelle session reprend la lecture', async () => {
  const { reception, traces, images, piste, evenements, decodage } = fixture();
  await reception.ouvrir(session);
  decodage();
  assert.equal(traces.filter(trace => trace === 'direct').length, 1);
  await evenements.get('connection-state-change')('DISCONNECTED', 'CONNECTED');
  assert.deepEqual(traces.slice(-2).toSorted(), ['interrompue', 'quitter']);
  assert.equal(images.at(-1), null, 'la vidéo coupée est retirée');
  assert.equal(evenements.size, 0, 'plus aucun écouteur sur l’ancien client');
  // Un second « DISCONNECTED » de l’ancien client ne produit plus rien.
  const avant = traces.length;
  await evenements.get('connection-state-change')?.('DISCONNECTED', 'CONNECTING');
  assert.equal(traces.length, avant);

  await reception.ouvrir({ ...session, channel: 'canal-fictif-2' });
  assert.equal(images.at(-1), piste, 'la nouvelle session reçoit la piste de la Kobra');
  decodage();
  assert.equal(traces.filter(trace => trace === 'direct').length, 2, 'le direct n’est annoncé qu’après une image décodée');
  await reception.fermer();
  assert.equal(traces.filter(trace => trace === 'quitter').length, 2);
});

// #692 : une session valide sans piste vidéo ne bloque pas la reprise. La première tentative est libérée avant
// la seconde, un seul client existe à la fois, et le direct n’est annoncé qu’après décodage de la première image.
test('une session sans piste libère son client, puis une session avec piste reprend la lecture', async () => {
  const vivants = new Set();
  let simultanes = 0;
  const traces = [], images = [];
  let premiereImage;
  const piste = {};
  function nouveauClient(utilisateur) {
    const client = {
      remoteUsers: [utilisateur], on: () => {}, removeAllListeners: () => {}, setEncryptionConfig: () => {},
      join: async () => {}, subscribe: async () => {},
      leave: async () => { vivants.delete(client); },
    };
    vivants.add(client);
    simultanes = Math.max(simultanes, vivants.size);
    return client;
  }
  const utilisateurs = [
    { uid: 13, hasVideo: true, videoTrack: undefined },
    { uid: 13, hasVideo: true, videoTrack: { getMediaStreamTrack: () => piste } },
  ];
  const sdk = { setLogLevel() {}, disableLogUpload() {}, createClient: () => nouveauClient(utilisateurs.shift()) };
  const reception = creerReceptionAgora({ sdk, image(image, prete) {
    images.push(image);
    if (image) premiereImage = prete;
  }, etat: etat => traces.push(etat) });

  await reception.ouvrir(session);
  assert.deepEqual(traces, ['sans_image']);
  assert.equal(vivants.size, 0, 'la première tentative est libérée');
  assert.deepEqual(images, [null]);

  await reception.ouvrir(session);
  assert.equal(images.at(-1), piste);
  assert.deepEqual(traces, ['sans_image'], 'aucun direct annoncé avant la première image décodée');
  premiereImage();
  assert.deepEqual(traces, ['sans_image', 'direct']);
  assert.equal(simultanes, 1, 'un seul client à la fois');
  await reception.fermer();
  assert.equal(vivants.size, 0);
});

// #892 : le Cloud ne donne pas toujours le numéro vidéo de l’imprimante ; la première vidéo publiée est alors retenue.
test('sans numéro d’imprimante, la première vidéo publiée est affichée', async () => {
  const { reception, traces, images, evenements } = fixture({ sansPiste: true });
  await reception.ouvrir({ ...session, printer_uid: null });
  assert.deepEqual(traces.filter(trace => Array.isArray(trace) && trace[1] === 'video'), [[14, 'video']]);
  assert.ok(images.at(-1));
  // Une seconde vidéo n’en remplace pas une déjà retenue.
  await evenements.get('user-published')({ uid: 15, hasVideo: true, videoTrack: { getMediaStreamTrack: () => ({}) } }, 'video');
  assert.equal(traces.filter(trace => Array.isArray(trace) && trace[1] === 'video').length, 1);
  await reception.fermer();
});

// #892 : un direct sans image s’explique d’après les étapes de l’imprimante, plutôt qu’un « Connexion… » muet.
test('les étapes de l’imprimante choisissent une explication simple', async () => {
  const { expliquerEtapes } = await import('../portail/etapes-camera.js');
  const etapes = (...paires) => paires.map(([id, etat]) => ({ id, etat }));
  const base = [['demande', 'ok'], ['session', 'ok']];
  assert.equal(expliquerEtapes(etapes(...base, ['acquittee', 'attente'], ['initialisee', 'attente'])), 'imprimante_muette');
  assert.equal(expliquerEtapes(etapes(...base, ['acquittee', 'ok'], ['initialisation_echouee', 'echec'])), 'imprimante_en_echec');
  assert.equal(expliquerEtapes(etapes(...base, ['acquittee', 'ok'], ['capture_echouee', 'echec'])), 'imprimante_en_echec');
  assert.equal(expliquerEtapes(etapes(...base, ['acquittee', 'ok'], ['envoi_demarre', 'ok'])), 'flux_bloque');
  assert.equal(expliquerEtapes(etapes(...base, ['acquittee', 'ok'], ['envoi_demarre', 'attente'])), null);
  assert.equal(expliquerEtapes(etapes(['demande', 'echec'])), null);
  for (const vide of [null, undefined, 'texte', [null, 3]]) assert.equal(expliquerEtapes(vide), null);
});
