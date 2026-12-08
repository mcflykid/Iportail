import assert from 'node:assert/strict';
import test from 'node:test';
import { contexteApp, renouvelerContextesPrives } from '../web/public/contexte-app.js';
import { api, lireCsrf, setCsrf } from '../web/public/connexion.js';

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

test('seule la fin d’une vraie session annonce « fin-session-privee » aux lecteurs restés actifs', (t) => {
  // Node n’a pas de « window » : une cible d’événements tient lieu de page le temps du test.
  const page = new EventTarget();
  const avant = globalThis.dispatchEvent;
  globalThis.dispatchEvent = page.dispatchEvent.bind(page);
  t.after(() => { globalThis.dispatchEvent = avant; });
  let annonces = 0;
  page.addEventListener('fin-session-privee', () => {
    annonces++;
    assert.ok(!lireCsrf() || lireCsrf() === 'essai', 'l’annonce suit le retrait du jeton');
  });
  setCsrf(null);
  setCsrf('essai');
  setCsrf(null);
  assert.equal(annonces, 0, 'mode d’essai : aucune session réelle ne se termine');
  setCsrf('session-fictive-A');
  setCsrf('session-fictive-B');
  assert.equal(annonces, 0, 'un renouvellement de jeton ne coupe pas la musique');
  setCsrf(null);
  assert.equal(annonces, 1, 'déconnexion');
  setCsrf('session-fictive-C');
  setCsrf('essai');
  assert.equal(annonces, 2, 'retour au mode d’essai');
  setCsrf(null);
});
