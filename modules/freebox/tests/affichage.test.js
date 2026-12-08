// Régressions d’affichage de l’app Freebox (#806), sur données fictives, avec un DOM minimal.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { creerLecteurFreeboxNatif } from '../../../server/prive/sources/freebox-native.js';
import { appelsFreebox } from '../../../server/prive/sources/freebox-complements.js';
import { installerDom } from '../../../test/dom-minimal.mjs';

installerDom();
registerHooks({ resolve: (id, contexte, suite) => id.startsWith('/app/')
  ? { url: new URL('../../../web/public/' + id.slice(5), import.meta.url).href, shortCircuit: true } : suite(id, contexte) });
const { vueDhcp, typeAppareil } = await import('../portail/dhcp.js');
const { vueRedirections } = await import('../portail/redirections.js');
const { rubriques } = await import('../portail/freebox.js');

const fiche = (vue) => Object.fromEntries(vue.tous('dl > div').map((n) => [n.enfants[0].textContent, n.enfants[1]]));

test('l’Aperçu lit la fibre comme le widget et le modèle annoncé par la box', async () => {
  const [etat] = rubriques('Aperçu', { resume: { fibre: { signal: true }, systeme: { modele: 'Freebox Delta' } } });
  const valeurs = Object.fromEntries(etat.elements.map((e) => [e.libelle, e.valeur]));
  assert.equal(valeurs.Fibre, 'Signal présent');
  assert.equal(valeurs['Fabricant / modèle'], 'Freebox Delta');

  const lecteur = creerLecteurFreeboxNatif({ FREEBOX_URL: 'http://127.0.0.1:8899', FREEBOX_APP_TOKEN: 'jeton-fictif' }, async (url) => {
    if (url.pathname === '/api_version') return Response.json({ device_type: 'FreeboxServer7,1' });
    const result = { 'login/': { challenge: 'essai' }, 'login/session/': { session_token: 'session-fictive' } }[url.pathname.slice(8)];
    return result ? Response.json({ success: true, result }) : new Response(null, { status: 404 });
  });
  assert.equal((await lecteur.lire('resume')).systeme.modele, 'Freebox Delta');
});

test('DHCP : types traduits, bail statique permanent et date insécable', () => {
  const champs = fiche(vueDhcp({ baux: [{ ip: '192.0.2.10', type: 'tablet', fixe: true, restant: 0, actualisation: 1_800_000_000 }] }));
  assert.equal(champs['Type d’appareil'].textContent, 'Tablette');
  assert.equal(champs['Bail restant'].textContent, 'Permanent');
  assert.equal(champs['Dernière actualisation'].className, 'freebox-date');
  assert.equal(typeAppareil('type-inconnu'), 'Autre appareil');
});

test('appels : un numéro recopié en nom donne le contact « Inconnu »', () => {
  const appels = appelsFreebox([
    { type: 'missed', number: '0100000000', name: '01 00 00 00 00', datetime: 1_800_000_000 },
    { type: 'accepted', number: '0200000000', name: 'Contact Fictif', datetime: 1_700_000_000 },
  ], (v) => v ?? null, true);
  assert.deepEqual(appels.map((a) => a.nom), [undefined, 'Contact Fictif']);
  const [journal] = rubriques('Appels', { details: { appels } });
  assert.deepEqual(journal.elements.map((a) => a.nom), ['Inconnu', 'Contact Fictif']);
});

test('UPnP : une durée nulle signifie « Sans limite »', () => {
  const vue = vueRedirections({ upnp: { regles: [{ protocole: 'UDP', externe: 1, local: 1, restant: 0 }] } });
  assert.equal(fiche(vue)['Temps restant'].textContent, 'Sans limite');
});

test('dans l’Aperçu, la température du disque nomme la Freebox', () => {
  const [etat] = rubriques('Aperçu', { resume: { sections: [{ mesures: [{ libelle: 'Temp. HDD', valeur: 38, unite: '°C' }] }] } });
  assert.ok(etat.elements.some((e) => e.libelle === 'Disque Freebox' && e.valeur === '38 °C'));
});

test('l’Aperçu n’alerte que sur ce qui le mérite', async () => {
  const { etatAvance } = await import('../portail/apercu.js');
  assert.deepEqual(etatAvance({ dmz: { actif: true } }), { texte: 'DMZ activée', alerte: true });
  assert.deepEqual(etatAvance({ dhcp: { actif: true }, dmz: { actif: false } }), { texte: 'Rien à signaler', alerte: false });
  assert.deepEqual(etatAvance({}), { texte: 'Indisponible', alerte: false });
});
