import assert from 'node:assert/strict';
import test from 'node:test';
import { ControleCommandes } from '../commandes.mjs';
import { PRE, PREPARATIONS, ECRITURES, LECTURES } from '../contrat-routes.mjs';

const session = 'a'.repeat(64), imprimante = 'b'.repeat(32), preuve = 'c'.repeat(32);
const choix = { axe: 'x', sens: 1, pas: 15 };

test('les axes ne sont accessibles que par préparation et confirmation en écriture', () => {
  for (const action of ['deplacer', 'origine', 'liberer-moteurs']) {
    const route = 'commandes/' + action + '/preparer';
    assert.equal(PREPARATIONS.get(route), action);
    assert.ok(ECRITURES.has(PRE + route));
    assert.ok(!LECTURES.has(PRE + route));
  }
});

test('la préparation conserve le déplacement exact et le ticket ne sert qu’une fois pour sa session', async () => {
  const ordres = [];
  const c = new ControleCommandes({ actif: true, lireEtat: async () => ({ imprimante, preuve }),
    noter: async () => {}, transmettre: async ordre => { ordres.push(ordre); return 'acceptee'; } });
  for (const invalide of [{ ...choix, axe: 'u' }, { ...choix, pas: -1 }, { ...choix, sens: 2 }, { ...choix, force: true }]) {
    await assert.rejects(c.preparer('deplacer', session, invalide), { code: 'confirmation_invalide' });
  }
  const demande = { ...choix };
  const ticket = await c.preparer('deplacer', session, demande);
  demande.pas = 50;
  assert.equal(ordres.length, 0);
  await assert.rejects(c.executer(ticket.jeton, 'f'.repeat(64)), { code: 'confirmation_invalide' });
  assert.equal(await c.executer(ticket.jeton, session), 'acceptee');
  assert.deepEqual(ordres[0].choix, choix);
  await assert.rejects(c.executer(ticket.jeton, session), { code: 'confirmation_invalide' });
});

test('un changement de cible ou de preuve annule l’ordre avant transmission', async () => {
  let cible = { imprimante, preuve };
  const c = new ControleCommandes({ actif: true, lireEtat: async () => cible, noter: async () => {},
    transmettre: async () => assert.fail('ordre interdit') });
  const ticket = await c.preparer('origine', session, { axe: 'xyz' });
  cible = { imprimante: '1'.repeat(32), preuve };
  assert.equal(await c.executer(ticket.jeton, session), 'rejetee');
});

test('capture PNG locale refusée sans image et zoom borné', async () => {
  const { capturerImage, reglerZoom } = await import('../portail/image-camera.js');
  assert.equal(await capturerImage({ readyState: 1, videoWidth: 0, videoHeight: 0 }), null);
  assert.equal(reglerZoom(100, -1), 100);
  assert.equal(reglerZoom(100, 1), 125);
  assert.equal(reglerZoom(200, 1), 200);
  assert.equal(reglerZoom(175, 0), 100);
});

test('la vue refuse les mouvements hors course, sans origine ou sur un ancien relevé', async () => {
  const { motifAxe } = await import('../portail/regles-appareil.js');
  const etat = { commandes_actives: true, etat: 'disponible', machine: { statut: { valeur: 'au_repos', fraicheur: 'fraiche' } },
    appareil: { axes: true, references: ['x'], position: { x: 240 } } };
  assert.match(motifAxe(etat, 'deplacer', choix), /course/i);
  assert.equal(motifAxe(etat, 'deplacer', { ...choix, pas: 1 }), '');
  assert.match(motifAxe(etat, 'deplacer', { ...choix, axe: 'z' }), /origine/i);
  etat.machine.statut.fraicheur = 'ancienne';
  assert.ok(motifAxe(etat, 'origine', { axe: 'xyz' }));
});

test('Appareil présente le retour de la machine, ses consignes et les réglages IA effectivement lus', async () => {
  const { installerDom } = await import('../../../test/dom-minimal.mjs');
  const { registerHooks } = await import('node:module');
  installerDom();
  const hooks = registerHooks({ resolve: (id, contexte, suite) => id.startsWith('/app/')
    ? { url: new URL('../../../web/public/' + id.slice(5), import.meta.url).href, shortCircuit: true }
    : suite(id, contexte) });
  try {
    const { creerAppareil } = await import('../portail/appareil.js');
    const vue = creerAppareil({ sessionAtelier: {}, autorise: () => true, nomImprimante: () => 'Imprimante de test',
      consignes: {}, boutonsCommande: {} });
    const m = valeur => ({ valeur, fraicheur: 'fraiche' });
    const etat = { commandes_actives: true, etat: 'disponible', imprimante,
      machine: { statut: m('au_repos'), buse_c: m(21), consigne_buse_c: m(0), eclairage: m('allume') },
      appareil: { resultat: 'incertain', ia: { amas: { active: true, sensibilite: 1, reaction: 'pause' },
        objets: { active: false, sensibilite: 0 } } } };
    vue.afficher(etat);
    vue.dialogue.open = true;
    vue.afficher(etat);
    assert.match(vue.dialogue.textContent, /21 °C/);
    assert.match(vue.dialogue.textContent, /Consigne de buse0 °C/);
    assert.match(vue.dialogue.textContent, /ÉclairageAllumé/);
    assert.match(vue.dialogue.textContent, /Amas · activé, sensibilité moyenne/);
    assert.match(vue.dialogue.textContent, /Mettre en pause/);
    assert.match(vue.dialogue.textContent, /incertain/);
    assert.ok(vue.dialogue.tous('button').find(b => b.textContent === 'X +').disabled);
  } finally { hooks.deregister(); }
});

test('une capture utilise la trame vidéo reçue et demande un PNG aux dimensions de la source', async t => {
  const { installerDom } = await import('../../../test/dom-minimal.mjs');
  installerDom();
  const { capturerImage } = await import('../portail/image-camera.js');
  const video = { videoWidth: 640, videoHeight: 480, readyState: 2, hidden: false };
  const image = new Blob(['image de test'], { type: 'image/png' });
  let dessinee;
  const toile = { getContext: () => ({ drawImage: (...args) => { dessinee = args; } }),
    toBlob: (fin, mime) => { assert.equal(mime, 'image/png'); fin(image); } };
  t.mock.method(document, 'createElement', balise => { assert.equal(balise, 'canvas'); return toile; });
  assert.equal(await capturerImage(video), image);
  assert.deepEqual(dessinee, [video, 0, 0]);
  assert.deepEqual([toile.width, toile.height], [640, 480]);
  assert.equal(await capturerImage({ ...video, videoWidth: 8192, videoHeight: 8192 }), null);
});
