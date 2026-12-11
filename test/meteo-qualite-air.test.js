import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerQualiteAir } from '../server/sources/qualite-air.js';
import { viaMemoire } from './maison-http-memoire.mjs';
import { creerApplication } from './serveur-fixture.mjs';

test('la source fixe refuse une destination résolue en boucle locale', async () => {
  let resolutions = 0, connexions = 0;
  const lire = creerQualiteAir({
    https: () => { connexions++; throw new Error('Connexion inattendue'); },
    resoudre: async () => { resolutions++; return [{ address: '127.0.0.1', family: 4 }]; },
  });
  assert.equal(await lire({ lat: 12, lon: 34 }), null);
  assert.equal(resolutions, 1);
  assert.equal(connexions, 0);
});

test('la source valide l’indice courant et partage sa collecte par position', async () => {
  let appels = 0;
  const lire = creerQualiteAir({ appeler: async (adresse, options) => {
    appels++;
    assert.equal(options.redirect, 'error');
    const url = new URL(adresse);
    assert.equal(url.origin, 'https://air-quality-api.open-meteo.com');
    assert.equal(url.searchParams.get('current'), 'european_aqi');
    const indice = url.searchParams.get('latitude') === '12' ? 0 : '0';
    return Response.json({ current: { european_aqi: indice } });
  } });
  const position = { lat: 12, lon: 34 };
  assert.deepEqual(await Promise.all([lire(position), lire(position)]), [0, 0]);
  assert.equal(appels, 1);
  assert.equal(await lire({ ...position, lat: 13 }), null);
  assert.equal(await lire({ ...position, lat: 91 }), null);
  assert.equal(appels, 2);
});

test('la route publique sert seulement l’indice et le nom de la ville configurée', async (t) => {
  const dossierDonnees = mkdtempSync(join(tmpdir(), 'meteo-air-'));
  t.after(() => rmSync(dossierDonnees, { recursive: true, force: true }));
  const disposition = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  const meteo = Object.values(disposition.widgets).find(w => w.type === 'meteo');
  Object.assign(meteo.config, { ville: 'Ville fictive', lat: 12, lon: 34 });
  const fichierDefaut = join(dossierDonnees, 'defaut.json');
  writeFileSync(fichierDefaut, JSON.stringify(disposition));
  const app = creerApplication({ dossierDonnees, fichierDefaut, role: 'public', env: {}, journal() {},
    appelerMeteo: async adresse => {
      const url = new URL(adresse);
      assert.equal(url.searchParams.get('latitude'), '12');
      assert.equal(url.searchParams.get('longitude'), '34');
      return Response.json({ current: { european_aqi: 24 } });
    } });
  const r = await viaMemoire(app.publique, '/api/modules/meteo/air?latitude=56');
  assert.equal(r.statut, 200);
  assert.deepEqual(JSON.parse(r.corps), { ville: 'Ville fictive', indice: 24 });
});
