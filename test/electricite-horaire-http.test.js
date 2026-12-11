import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { identifiantVitrine } from '../server/vitrine.js';
import { viaMemoire } from './maison-http-memoire.mjs';
import { creerApplication } from './serveur-fixture.mjs';

test('Lot Électricité · lectures privées hors cache et projection Vitrine limitée aux champs publics', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'electricite-horaire-'));
  const courbe = { date: '2026-03-29', points: [{ heure: '03:00', finEcoulee: 120, w: 200 }, { heure: '03:30', w: 600 }], intervalleMinutes: 30 };
  const enedis = { courbe, semaine: [courbe], jours: [{ date: courbe.date, wh: 100 }], tarifs: { hp: 0.3, hc: 0.2 } };
  const app = creerApplication({ modulesActifs: ['maison'], role: 'prive', dossierDonnees: dossier, env: {}, journal() {},
    sourcesPrivees: { lire: async () => enedis } });
  t.after(async () => {
    app.admin.close();
    await app.supervision.arreter();
    await app.arreterModules();
    await rm(dossier, { recursive: true, force: true });
  });
  const disposition = app.stockage.lire();
  const id = 'electricite-horaire-essai';
  const widget = disposition.widgets[id] = { type: 'prive-appareil', label: 'Électricité', config: { appareil: 'enedis', variante: 'enedis-heures' } };
  disposition.pages.find((p) => !p.prive).elements.push({ id, type: 'widget', col: 0, lig: 0, w: 4, h: 2 });
  const vitrine = await viaMemoire(app.admin, '/api/vitrine/' + identifiantVitrine(id, widget));
  assert.equal(vitrine.statut, 200);
  assert.deepEqual(JSON.parse(vitrine.corps), { lignes: [
    { nom: 'Énergie · hier', valeur: '100 Wh' }, { nom: 'Énergie · 30 jours', valeur: '100 Wh' },
  ], points: [200, 600] });
  const session = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const routes = ['/admin/api/prive/enedis', '/admin/api/prive/maison/energie'];
  for (const route of routes) {
    assert.equal((await viaMemoire(app.admin, route)).statut, 401);
    const reponse = await viaMemoire(app.admin, route, { headers: { cookie } });
    assert.equal(reponse.statut, 200);
    assert.equal(reponse.entetes['cache-control'], 'no-store');
    if (route.endsWith('/enedis')) assert.deepEqual(JSON.parse(reponse.corps).courbe, courbe);
  }
  const { csrf } = app.auth.session({ headers: { cookie }, passif: true });
  assert.equal((await viaMemoire(app.admin, '/admin/api/prive/securite/verrouiller', {
    method: 'POST', headers: { cookie, origin: 'http://127.0.0.1:18081', 'x-csrf': csrf },
  })).statut, 200);
  for (const route of routes) {
    const reponse = await viaMemoire(app.admin, route, { headers: { cookie } });
    assert.equal(reponse.statut, 423);
    assert.equal(reponse.entetes['cache-control'], 'no-store');
    assert.deepEqual(JSON.parse(reponse.corps), { erreur: 'Session verrouillée' });
  }
});
