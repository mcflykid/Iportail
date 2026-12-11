import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { creerApplication } from '../server/index.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { CLE_DISPOSITION } from '../server/prive/disposition-coffre.js';

const exemple = nom => new URL('./exemples/volume-historique/' + nom, import.meta.url);
const droits = fichier => statSync(fichier).mode & 0o777;

async function adresse(serveur) {
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  return 'http://127.0.0.1:' + serveur.address().port;
}

async function fermer(app) {
  for (const serveur of [app.publique, app.admin]) {
    if (!serveur?.listening) continue;
    const fin = once(serveur, 'close');
    serveur.close();
    serveur.closeAllConnections();
    await fin;
  }
  await app.supervision?.arreter();
  await app.arreterModules();
}

const environnement = dossier => ({ DATA_DIR: dossier, DEV: '1', EXIGER_2FA: '0' });
const demarrer = (dossier, role) => creerApplication({
  env: environnement(dossier), role, journal() {},
  actualites: { async telecharger() { throw new Error('Flux fictif hors ligne'); } },
});

test('un ancien volume garde ses données et projections sous les trois rôles après reprise de la disposition', async t => {
  const temporaire = mkdtempSync(join(tmpdir(), 'iportail-historique-'));
  t.after(() => rmSync(temporaire, { recursive: true, force: true }));
  const volume = mkdtempSync(join(temporaire, 'volume-'));
  const disposition = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));
  disposition.rev = 47;
  disposition.apps.plex.label = 'Médiathèque fictive';
  writeFileSync(join(volume, 'disposition.json'), JSON.stringify(disposition), { mode: 0o600 });
  const mentions = join(volume, 'mentions-legales.json');
  writeFileSync(mentions, readFileSync(exemple('mentions-legales.json')), { mode: 0o600 });

  const outil = fileURLToPath(new URL('../outils/importer-opml.mjs', import.meta.url));
  const importerOuExporter = (action, fichier) => {
    const resultat = spawnSync(process.execPath, ['--input-type=module', '-e',
      'process.umask(0o077); await import(process.argv[1])', outil, action, fichier],
    { env: { DATA_DIR: volume }, encoding: 'utf8', timeout: 5000 });
    assert.equal(resultat.status, 0, resultat.stderr);
    return resultat.stdout;
  };
  assert.equal(importerOuExporter('import', fileURLToPath(exemple('flux.opml'))), '1 abonnement(s) traité(s).\n');
  const exporte = join(temporaire, 'export.opml');
  assert.equal(importerOuExporter('export', exporte), 'Abonnements exportés.\n');
  assert.deepEqual(readFileSync(exporte), readFileSync(exemple('flux.opml')));

  assert.equal(droits(volume), 0o700);
  assert.equal(droits(join(volume, 'actualites')), 0o700);
  for (const f of [exporte, mentions, join(volume, 'disposition.json'), join(volume, 'actualites', 'actualites.sqlite')]) {
    assert.equal(droits(f), 0o600);
  }
  const inventaire = () => readdirSync(volume, { recursive: true }).sort();
  const fichiers = inventaire();
  const lireFichiers = () => fichiers.filter(nom => statSync(join(volume, nom)).isFile())
    .map(nom => readFileSync(join(volume, nom)));
  const avantPublic = lireFichiers();
  const publicSeul = demarrer(volume, 'public');
  try {
    const base = await adresse(publicSeul.publique);
    const lire = async chemin => {
      const r = await fetch(base + chemin);
      assert.equal(r.status, 200);
      return r.json();
    };
    const recue = await lire('/api/disposition');
    assert.equal(recue.apps.plex.label, 'Médiathèque fictive');
    assert.equal(recue.pages.some(p => p.prive), false);
    assert.equal((await lire('/api/mentions-legales')).conditions.title, 'Conditions du portail fictif');
    const refusee = await fetch(base + '/admin/api/disposition');
    assert.equal(refusee.status, 404);
    await refusee.body.cancel();
    assert.deepEqual(inventaire(), fichiers, 'le rôle public ne crée aucun fichier');
    assert.deepEqual(lireFichiers(), avantPublic, 'le rôle public ne modifie aucun fichier');
  } finally { await fermer(publicSeul); }

  let cookie;
  for (const role of ['prive', 'unique']) {
    const app = demarrer(volume, role);
    try {
      const base = await adresse(app.admin);
      const route = base + '/admin/api/disposition';
      const refusee = await fetch(route);
      assert.equal(refusee.status, 401);
      await refusee.body.cancel();
      cookie ??= app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
      const headers = { Cookie: cookie };
      const reponse = await fetch(route, { headers });
      assert.equal(reponse.status, 200);
      assert.equal(reponse.headers.get('cache-control'), 'no-store');
      const recue = await reponse.json();
      assert.equal(recue.rev, 47);
      assert.equal(recue.apps.plex.label, 'Médiathèque fictive');
      assert.ok(recue.pages.some(p => p.prive));
      const ecriture = await fetch(route, { method: 'PUT', headers: { ...headers, Origin: base }, body: '{}' });
      assert.equal(ecriture.status, 403);
      await ecriture.body.cancel();
    } finally { await fermer(app); }
  }
  assert.deepEqual(inventaire(), [
    '.migration', '.migration/transition.sqlite', '.migration/verrou.sqlite', 'actualites', 'actualites/actualites.sqlite', 'coffre.cle', 'coffre.json', 'disposition.json', 'fonds',
    'mentions-legales.json', 'meteo-public.cle', 'sauvegardes', 'sessions.json',
  ]);
  for (const nom of ['.migration/transition.sqlite', 'coffre.cle', 'coffre.json', 'disposition.json', 'mentions-legales.json', 'meteo-public.cle', 'sessions.json']) {
    assert.equal(droits(join(volume, nom)), 0o600, nom);
  }
  assert.equal(droits(join(volume, '.migration')), 0o700);
  assert.equal(droits(join(volume, '.migration', 'verrou.sqlite')), 0o600);
  assert.equal(droits(join(volume, 'fonds')), 0o700);
  assert.equal(droits(join(volume, 'sauvegardes')), 0o700);
  const coffre = creerCoffre({ dossier: volume, env: {}, lectureStricte: true });
  assert.deepEqual(Buffer.from(coffre.lire(CLE_DISPOSITION), 'base64'), Buffer.from(JSON.stringify(disposition)));
});
