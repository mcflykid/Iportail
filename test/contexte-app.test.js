import assert from 'node:assert/strict';
import test from 'node:test';
import { contexteApp, renouvelerContextesPrives } from '../web/public/contexte-app.js';
import { api, setCsrf } from '../web/public/connexion.js';

test('la reprise valide le mode, les choix disponibles et la destination explicite', () => {
  const options = { id: 'temoin', mode: 'plein-ecran', choix: ['Accueil', 'Section', 'Autre'], accueil: 'Accueil' };
  const contexte = contexteApp(options);
  assert.equal(contexte.ouvrir(), 'Accueil');
  contexte.retenir('Section');
  contexte.retenir({ chemin: '/fictif' });
  assert.equal(contexteApp(options).ouvrir(), 'Section');
  assert.equal(contexte.ouvrir('Autre'), 'Autre');
  assert.equal(contexte.ouvrir('Objet retiré'), 'Accueil');
  assert.equal(contexte.ouvrir(), 'Section');
  assert.equal(contexteApp({ ...options, choix: ['Accueil', 'Autre'] }).ouvrir(), 'Accueil');
  contexte.retenir('Section');
  assert.equal(contexteApp({ ...options, mode: 'fenetres' }).ouvrir(), 'Accueil');
  assert.equal(contexte.ouvrir(), 'Accueil');
});

test('le contexte privé appartient à la session et les anciennes fenêtres perdent leur accès', async (t) => {
  t.after(() => { setCsrf(null); renouvelerContextesPrives(false); });
  const options = { id: 'temoin', mode: 'plein-ecran', choix: ['Accueil', 'Public', 'Privé'], accueil: 'Accueil' };
  const publicApp = contexteApp(options);
  const priveApp = (autorise) => contexteApp({ ...options, prive: true, autorise });

  publicApp.retenir('Public');
  setCsrf('essai');
  priveApp().retenir('Privé');
  assert.equal(priveApp().ouvrir(), 'Accueil');
  setCsrf('session-fictive-A');
  const ancienne = priveApp();
  ancienne.retenir('Privé');
  setCsrf('session-fictive-A');
  assert.equal(priveApp().ouvrir(), 'Privé');
  assert.equal(priveApp(() => false).ouvrir(), 'Accueil');
  assert.equal(publicApp.ouvrir(), 'Public');

  setCsrf('session-fictive-B');
  ancienne.retenir('Privé');
  assert.equal(ancienne.ouvrir(), 'Accueil');
  assert.equal(priveApp().ouvrir(), 'Accueil');

  const sessionB = priveApp();
  sessionB.retenir('Privé');
  const requete = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 403 }));
  await api('deconnexion', { method: 'POST' });
  assert.equal(sessionB.ouvrir(), 'Privé');
  requete.mock.mockImplementation(async () => new Response(null, { status: 204 }));
  await api('deconnexion', { method: 'POST' });
  sessionB.retenir('Privé');
  assert.equal(sessionB.ouvrir(), 'Accueil');
  assert.equal(priveApp().ouvrir(), 'Accueil');
  assert.equal(publicApp.ouvrir(), 'Public');
});
