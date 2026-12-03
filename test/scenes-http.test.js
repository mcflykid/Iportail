import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';

test('scènes de Maison : liste et activation réservées à l’administration, jeton anti-CSRF exigé, erreurs sobres', async (t) => {
  const donnees = await mkdtemp(join(tmpdir(), 'nexus-scenes-'));
  const appels = [];
  const app = creerApplication({ dossierDonnees: donnees, env: { DEV: '1', AUTH_DESACTIVEE: '1' }, journal() {},
    sourcesPrivees: { lire: async (nom, arg) => {
      appels.push([nom, arg]);
      if (nom === 'scenes') return { elements: [{ id: 'bonne-nuit', nom: 'Bonne nuit' }] };
      if (nom === 'scenes-activer') { if (arg === 'bonne-nuit') return { ok: true }; throw Object.assign(new Error('x'), { statut: arg === 'occupee' ? 409 : 404 }); }
      throw new Error('inattendu');
    } } });
  const ecouter = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + s.address().port)));
  const [admin, pub] = await Promise.all([ecouter(app.admin), ecouter(app.publique)]);
  t.after(async () => { await app.supervision.arreter(); await Promise.all([app.admin, app.publique].map((s) => new Promise((r) => { s.close(r); s.closeAllConnections(); }))); await rm(donnees, { recursive: true, force: true }); });
  const poste = (corps, csrf = 'essai') => fetch(admin + '/admin/api/prive/scenes/activer', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF': csrf }, body: JSON.stringify(corps) });

  const liste = await fetch(admin + '/admin/api/prive/scenes');
  assert.equal(liste.status, 200); assert.equal(liste.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await liste.json(), { elements: [{ id: 'bonne-nuit', nom: 'Bonne nuit' }] });
  assert.equal((await poste({ id: 'bonne-nuit' }, 'faux')).status, 403);                  // sans le bon jeton : refusé, rien n'est lancé
  assert.equal(appels.filter(([n]) => n === 'scenes-activer').length, 0);
  assert.equal((await poste({ id: 'bonne-nuit' })).status, 200);
  const inconnue = await poste({ id: 'inconnue' });
  assert.equal(inconnue.status, 404); assert.deepEqual(await inconnue.json(), { erreur: 'refus' });      // pas de détail interne
  assert.equal((await poste({ id: 'occupee' })).status, 409);
  // Rien de tout cela n'existe sur l'écoute publique.
  assert.equal((await fetch(pub + '/admin/api/prive/scenes')).status === 200, false);
  assert.equal((await fetch(pub + '/admin/api/prive/scenes/activer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 405);
});
