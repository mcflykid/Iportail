// Tests des rôles : le conteneur public est en lecture seule, sans administration ni authentification.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, utimesSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';

const defaut = () => JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
const ecoute = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${s.address().port}`)));

test('rôle public : aucune administration, aucune authentification, rien d’écrit', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-pub-'));
  const app = creerApplication({ dossierDonnees: join(dossier, 'inexistant'), env: {}, role: 'public', journal: () => {} });
  try {
    assert.equal(app.admin, null, 'pas d’écoute d’administration');
    assert.equal(app.auth, null, 'pas d’authentification');
    assert.equal(existsSync(join(dossier, 'inexistant')), false, 'aucun dossier créé');
    assert.equal(app.stockage.ecrire(defaut()).ok, false, 'écriture refusée');
    const marqueur = join(dossier, 'sans-mot-de-passe.json');
    writeFileSync(marqueur, '{"actif":true}');
    const lectureSeule = creerApplication({ dossierDonnees: dossier, env: {}, role: 'public', journal() {} });
    assert.equal(readFileSync(marqueur, 'utf8'), '{"actif":true}');
    assert.equal(lectureSeule.auth, null);
    const base = await ecoute(app.publique);
    assert.equal((await fetch(base + '/api/disposition')).status, 200);
    assert.equal((await fetch(base + '/admin/')).status, 404);
    assert.equal((await fetch(base + '/admin/api/etat')).status, 404);
  } finally { app.publique.close(); app.publique.closeAllConnections(); rmSync(dossier, { recursive: true, force: true }); }
});

test('rôle public : relit la disposition écrite par le conteneur privé, garde l’ancienne si le fichier est invalide', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-pub-'));
  const fichier = join(dossier, 'disposition.json');
  const d = defaut(); writeFileSync(fichier, JSON.stringify(d));
  const app = creerApplication({ dossierDonnees: dossier, env: {}, role: 'public', journal: () => {} });
  try {
    const base = await ecoute(app.publique);
    const lire = async () => (await fetch(base + '/api/disposition')).json();
    assert.equal((await lire()).apps.plex.label, 'Plex');
    d.apps.plex.label = 'Plex renommé'; writeFileSync(fichier, JSON.stringify(d));
    const futur = new Date(Date.now() + 5000); utimesSync(fichier, futur, futur);
    assert.equal((await lire()).apps.plex.label, 'Plex renommé', 'la modification est prise en compte');
    writeFileSync(fichier, '{ pas du json'); const plusTard = new Date(Date.now() + 10000); utimesSync(fichier, plusTard, plusTard);
    assert.equal((await lire()).apps.plex.label, 'Plex renommé', 'fichier invalide : on garde la dernière bonne version');
    const dangereux = structuredClone(d); dangereux.apps.plex.href = 'javascript:alert(1)'; writeFileSync(fichier, JSON.stringify(dangereux));
    const encorePlusTard = new Date(Date.now() + 15000); utimesSync(fichier, encorePlusTard, encorePlusTard);
    assert.equal((await lire()).apps.plex.href, 'https://plex.example.org/', 'disposition dangereuse refusée même si le fichier est modifié');
  } finally { app.publique.close(); app.publique.closeAllConnections(); rmSync(dossier, { recursive: true, force: true }); }
});

test('rôle privé : pas d’écoute publique séparée ; rôle invalide refusé', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-prv-'));
  try {
    const app = creerApplication({ dossierDonnees: dossier, env: {}, role: 'prive', journal: () => {} });
    assert.equal(app.publique, null);
    assert.ok(app.admin && app.auth);
    assert.throws(() => creerApplication({ dossierDonnees: dossier, env: {}, role: 'nimporte', journal: () => {} }), /ROLE invalide/);
  } finally { rmSync(dossier, { recursive: true, force: true }); }
});
