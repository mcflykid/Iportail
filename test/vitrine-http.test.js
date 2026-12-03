import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { creerApplication } from './serveur-fixture.mjs';
import { identifiantVitrine } from '../server/vitrine.js';

function appeler(serveur, url) {
  const requete = new PassThrough();
  Object.assign(requete, { method: 'GET', url, socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1' } });
  return new Promise((resolve) => {
    let statut;
    const entetes = {};
    const reponse = {
      setHeader(nom, valeur) { entetes[nom.toLowerCase()] = valeur; },
      writeHead(code, valeurs = {}) { statut = code; for (const [nom, valeur] of Object.entries(valeurs)) this.setHeader(nom, valeur); },
      end(contenu) { resolve({ statut, entetes, donnees: contenu ? JSON.parse(contenu.toString()) : null }); },
    };
    serveur.emit('request', requete, reponse);
    requete.end();
  });
}

test('la route vitrine exige un placement public explicite, projette ses champs et ne sert pas de cache HTTP', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'vitrine-http-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  disposition.widgets['serveur-public-essai'] = { type: 'prive-appareil', label: 'NOM-PRIVE-ESSAI', config: { variante: 'synology-resume', appareil: 'synology' } };
  disposition.widgets['serveur-lent-essai'] = { type: 'prive-appareil', label: 'Serveur lent', config: { variante: 'synology-resume', appareil: 'synology' } };
  disposition.widgets['electricite-public-essai'] = { type: 'prive-appareil', label: 'Électricité', config: { appareil: 'enedis' } };
  disposition.widgets['lecture-publique-essai'] = { type: 'lecture', label: 'Lecture', config: {} };
  disposition.pages.push({ id: 'page-vitrine-essai', elements: [
    { type: 'widget', id: 'serveur-public-essai', col: 0, lig: 0, w: 2, h: 2 },
    { type: 'widget', id: 'electricite-public-essai', col: 2, lig: 0, w: 2, h: 2 },
    { type: 'widget', id: 'lecture-publique-essai', col: 4, lig: 0, w: 2, h: 2 },
    { type: 'widget', id: 'serveur-lent-essai', col: 6, lig: 0, w: 2, h: 2 }] });
  await writeFile(join(dossier, 'disposition.json'), JSON.stringify(disposition));
  const lectures = [];
  let entreeSource;
  let libererSource;
  const sourceEntree = new Promise((resolve) => { entreeSource = resolve; });
  const sourceGelee = new Promise((resolve) => { libererSource = resolve; });
  const app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: { DEV: '1', AUTH_DESACTIVEE: '1' }, journal() {},
    sourcesPrivees: { lire: async (nom, argument) => {
      lectures.push(nom);
      if (nom === 'enedis') return { demo: false, jours: [{ date: '2026-11-26', wh: 1200 }, { date: '2026-11-27', wh: 1400 }], courbe: { points: [{ w: 300 }, { w: 450 }] } };
      if (nom === 'serveur' && lectures.filter((source) => source === 'serveur').length === 2) { entreeSource(); await sourceGelee; }
      return { cpu: 37, nom: 'NOM-MACHINE-SECRET', temperature: 42, adresse: '10.0.0.4' };
    } },
  });
  try {
    const idVitrine = identifiantVitrine('serveur-public-essai', disposition.widgets['serveur-public-essai']);
    const resultat = await appeler(app.admin, `/api/vitrine/${idVitrine}`);
    assert.equal(resultat.statut, 200);
    assert.equal(resultat.entetes['cache-control'], 'no-store');
    assert.deepEqual(resultat.donnees, { lignes: [
      { nom: 'Processeur', valeur: '37 %' }, { nom: 'Température', valeur: '42 °C' },
    ] });
    assert.deepEqual(lectures, ['serveur']);
    const idElectricite = identifiantVitrine('electricite-public-essai', disposition.widgets['electricite-public-essai']);
    const electricite = await appeler(app.admin, `/api/vitrine/${idElectricite}`);
    assert.equal(electricite.statut, 200);
    assert.deepEqual(electricite.donnees, { lignes: [
      { nom: 'Énergie · hier', valeur: '1400 Wh' }, { nom: 'Énergie · 30 jours', valeur: '2600 Wh' },
    ], points: [300, 450] });
    assert.deepEqual(lectures, ['serveur', 'enedis']);
    const idLecture = identifiantVitrine('lecture-publique-essai', disposition.widgets['lecture-publique-essai']);
    assert.equal((await appeler(app.admin, `/api/vitrine/${idLecture}`)).statut, 404);
    assert.deepEqual(lectures, ['serveur', 'enedis'], 'un widget public ordinaire ne doit pas atteindre les sources privées');
    const idLent = identifiantVitrine('serveur-lent-essai', disposition.widgets['serveur-lent-essai']);
    const reponseLente = appeler(app.admin, `/api/vitrine/${idLent}`);
    await sourceEntree;
    const page = app.stockage.lire().pages.find((element) => element.id === 'page-vitrine-essai');
    page.elements = page.elements.filter((element) => element.id !== 'serveur-lent-essai');
    libererSource();
    assert.equal((await reponseLente).statut, 404, 'un placement retiré pendant la lecture source ne doit pas livrer de copie');
  } finally {
    app.admin.close();
    app.admin.closeAllConnections?.();
  }
});
