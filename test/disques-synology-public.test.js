// Baies du Synology sur la route PUBLIQUE /api/widget/disques/synology (décision du propriétaire : seuls les widgets de baies
// Serveur et Synology peuvent être publics). Le portail est un seul conteneur : la route lit le DSM par un lecteur à elle,
// avec sa propre session ; il n'y a pas d'instantané intermédiaire.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerApplication } from './serveur-fixture.mjs';
import { creerSources } from '../server/sources/index.js';

const ENV = { SYNOLOGY_URL: 'https://dsm.example.test:5001', SYNOLOGY_USERNAME: 'compte-fictif', SYNOLOGY_PASSWORD: 'mot-fictif' };
const succes = (data) => Response.json({ success: true, data });
const DISQUES = { disks: [
  { id: 'sata1', name: 'Drive 1', model: 'ST4000VN008', status: 'normal', temp: 36 },
  { id: 'sata2', name: 'Drive 2', model: 'WD40EFRX', status: 'normal', temp: 38 },
  { id: 'sata3', name: 'Drive 3', model: 'NAS 192.0.2.7', status: 'warning', temp: 41 },
] };

// DSM simulé : l'attente (login) et la panne (lecture) sont réglables.
function dsm({ attenteLogin = 0, panne = false, appels = [] } = {}) {
  const etat = { attenteLogin, panne, appels };
  const appeler = async (url, opt) => {
    const attendre = (ms) => new Promise((resoudre, rejeter) => {
      const t = setTimeout(resoudre, ms);
      opt.signal.addEventListener('abort', () => { clearTimeout(t); rejeter(new Error('délai dépassé')); }, { once: true });
    });
    if (url.pathname.endsWith('/auth.cgi')) {
      etat.appels.push('login');
      await attendre(etat.attenteLogin);
      return succes({ sid: 'session-test-64' });
    }
    etat.appels.push('lecture');
    if (etat.panne) throw new Error('DSM injoignable');
    assert.equal(opt.headers.Cookie, 'id=session-test-64');
    return succes(DISQUES);
  };
  return Object.assign(appeler, { etat });
}

async function publique(t, sources) {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-disques-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const app = creerApplication({ dossierDonnees: dossier, journal() {}, env: ENV, sources });
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  t.after(() => new Promise((resoudre) => app.publique.close(resoudre)));
  return 'http://127.0.0.1:' + app.publique.address().port;
}

test('route publique : les baies du Synology sont lues et ne contiennent ni secret, ni adresse, ni modèle, ni température', async (t) => {
  const base = await publique(t, creerSources({ env: ENV, appelerDsm: dsm(), journal() {} }));
  const reponse = await fetch(base + '/api/widget/disques/synology');
  assert.equal(reponse.status, 200);
  const texte = await reponse.text();
  const json = JSON.parse(texte);
  assert.equal(json.demo, false);
  // Pastilles d'état seulement : ni modèle ni température en public (le détail reste sur la route privée).
  assert.deepEqual(json.baies, [{ numero: 1, etat: 'ok' }, { numero: 2, etat: 'ok' }, { numero: 3, etat: 'attention' }]);
  for (const interdit of ['session-test-64', 'mot-fictif', 'compte-fictif', 'dsm.example.test', '192.0.2.7', 'ST4000VN008', 'WD40EFRX']) {
    assert.ok(!texte.includes(interdit), interdit + ' ne doit pas sortir');
  }
});

test('route publique : une connexion DSM plus lente qu’une lecture n’empêche pas les baies', async (t) => {
  // Connexion 300 ms, délai de lecture 100 ms : la connexion a son propre délai (avant, le délai court de la lecture la bornait aussi).
  const faux = dsm({ attenteLogin: 300 });
  const base = await publique(t, creerSources({ env: ENV, appelerDsm: faux, journal() {}, delaisDsm: { delaiConnexion: 2000, delaiLecture: 100 } }));
  const reponse = await fetch(base + '/api/widget/disques/synology');
  assert.equal(reponse.status, 200);
  assert.equal((await reponse.json()).baies.length, 3);
  assert.deepEqual(faux.etat.appels, ['login', 'lecture']);
});

test('route publique : dernier relevé servi 10 minutes pendant une panne DSM, puis 503 ; la panne est journalisée sans secret', async (t) => {
  let maintenant = Date.parse('2026-11-25T12:00:00Z');
  const faux = dsm();
  const journal = [];
  const sources = creerSources({ env: ENV, appelerDsm: faux, journal: (m) => journal.push(m), horloge: () => maintenant });
  const base = await publique(t, sources);
  assert.equal((await fetch(base + '/api/widget/disques/synology')).status, 200);
  faux.etat.panne = true;
  maintenant += 120_000;   // relevé périmé (120 s) : renouvellement en arrière-plan qui échoue, relevé précédent servi
  const stale = await fetch(base + '/api/widget/disques/synology');
  assert.equal(stale.status, 200);
  assert.equal((await stale.json()).baies.length, 3);
  await new Promise((resoudre) => setTimeout(resoudre, 20));
  assert.ok(journal.some((m) => /Synology · widget_indisponible/.test(m)));
  assert.ok(!journal.join('\n').includes('mot-fictif'));
  maintenant += 11 * 60_000;   // plus de 10 minutes sans relevé valide : jamais d'état périmé
  assert.equal((await fetch(base + '/api/widget/disques/synology')).status, 503);
  faux.etat.panne = false;
  // Échecs ralentis (§ 5.5) : après ce deuxième échec, l’attente double avant la relecture suivante.
  maintenant += 120_000;
  assert.equal((await fetch(base + '/api/widget/disques/synology')).status, 503);
  maintenant += 120_000;
  assert.equal((await fetch(base + '/api/widget/disques/synology')).status, 200);
});

test('route publique : un DSM qui ne répond jamais donne 503 sans rien révéler', async (t) => {
  const base = await publique(t, creerSources({ env: ENV, journal() {}, delaisDsm: { delaiConnexion: 50, delaiLecture: 50 },
    appelerDsm: dsm({ attenteLogin: 5000 }) }));
  const reponse = await fetch(base + '/api/widget/disques/synology');
  assert.equal(reponse.status, 503);
  assert.ok(!(await reponse.text()).includes('dsm.example'));
});
