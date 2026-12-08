// Régressions d’affichage de l’app Freebox (#806), sur données fictives, avec un DOM minimal.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { creerLecteurFreeboxNatif } from '../../../server/prive/sources/freebox-native.js';
import { installerDom } from '../../../test/dom-minimal.mjs';

installerDom();
registerHooks({ resolve: (id, contexte, suite) => id.startsWith('/app/')
  ? { url: new URL('../../../web/public/' + id.slice(5), import.meta.url).href, shortCircuit: true } : suite(id, contexte) });
const { rubriques } = await import('../portail/freebox.js');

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
