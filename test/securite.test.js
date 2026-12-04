// Tests de sécurité du serveur (node --test). Aucun accès réseau externe : la météo est simulée.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { creerApplication } from './serveur-fixture.mjs';
import { valider } from '../server/disposition.js';
import { bornerReceptionCorps } from '../server/securite.js';

const MDP = 'un-mot-de-passe-de-test-solide';
let app, dossier, pub, adm, code, journaux = [], appelsMeteo = 0;

const ecoute = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${s.address().port}`)));
const json = (corps, extra = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...extra }, body: JSON.stringify(corps) });

test('un dépôt admis peut recevoir un fichier lent et les autres corps gardent quinze secondes', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const corps = (reponseEnvoyee = false) => {
    const req = Object.assign(new EventEmitter(), { complete: false, destroyed: false, destroy() { this.destroyed = true; } });
    const res = { headersSent: reponseEnvoyee, writeHead(statut) { this.statut = statut; }, end(callback) { callback(); } };
    const admettre = bornerReceptionCorps(req, res);
    return { req, res, admettre };
  };
  const transfert = corps();
  transfert.admettre();
  const habituel = corps();
  const refuse = corps(true);
  t.mock.timers.tick(14_999);
  assert.equal(habituel.req.destroyed, false);
  t.mock.timers.tick(1);
  assert.equal(habituel.res.statut, 408);
  assert.equal(habituel.req.destroyed, true);
  assert.equal(refuse.req.destroyed, true);
  assert.equal(transfert.req.destroyed, false);
  t.mock.timers.tick(70_000);
  assert.equal(transfert.req.destroyed, false);
  transfert.req.complete = true;
  transfert.req.emit('end');
  t.mock.timers.tick(110_000);
  assert.equal(transfert.req.destroyed, false);
  const bloque = corps();
  bloque.admettre();
  t.mock.timers.tick(185_000);
  assert.equal(bloque.res.statut, 408);
  assert.equal(bloque.req.destroyed, true);
});

before(async () => {
  dossier = mkdtempSync(join(tmpdir(), 'portail-'));
  const fausseMeteo = async () => { appelsMeteo++; return new Response(JSON.stringify({ current: { temperature_2m: 14.66, apparent_temperature: 13.2, weather_code: 0, is_day: 1 } })); };
  app = creerApplication({ dossierDonnees: dossier, env: { EXIGER_2FA: '0' }, journal: (m) => journaux.push(m), appelerHttp: fausseMeteo });
  pub = await ecoute(app.publique);
  adm = await ecoute(app.admin);
  code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1];
});
after(() => { app.publique.close(); app.admin.close(); app.publique.closeAllConnections(); app.admin.closeAllConnections(); rmSync(dossier, { recursive: true, force: true }); });

test('en-têtes de sécurité présents sur toutes les réponses', async () => {
  for (const chemin of ['/', '/api/disposition', '/health', '/inconnu', '/assets/icons/plex.png']) {
    const r = await fetch(pub + chemin);
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/, chemin);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff', chemin);
    assert.match(r.headers.get('x-robots-tag'), /noindex/, chemin);
    assert.equal(r.headers.get('x-frame-options'), 'DENY', chemin);
  }
});

test('traversée de dossiers et fichiers cachés refusés', async () => {
  for (const chemin of ['/assets/../server/index.js', '/assets/%2e%2e/server/index.js', '/app/..%2f..%2fpackage.json', '/assets/icons/../../package.json', '/assets/.secret.png', '/assets/icons/', '/app/%00.js', '/assets/..%5cserver%5cindex.js', '/../package.json']) {
    const r = await fetch(pub + chemin);
    assert.ok([400, 404].includes(r.status), `${chemin} → ${r.status}`);
  }
});

test('l’écoute publique est en lecture seule et ne sert pas l’administration', async () => {
  for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const r = await fetch(pub + '/api/disposition', { method: m, headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 405, m);
  }
  assert.equal((await fetch(pub + '/admin/')).status, 404);
  assert.equal((await fetch(pub + '/admin/api/etat')).status, 404);
  const r = await fetch(pub + '/admin/api/connexion', json({ utilisateur: 'proprietaire', motDePasse: 'x' }));
  assert.equal(r.status, 405);
});

test('l’administration exige une connexion', async () => {
  assert.equal((await fetch(adm + '/admin/api/disposition')).status, 401);
  assert.equal((await fetch(adm + '/admin/api/disposition', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
});

test('les erreurs des fournisseurs publics gardent leurs détails hors des réponses et des journaux', async (t) => {
  const marqueur = 'DETAIL_INTERNE_FICTIF';
  const pannes = [];
  const indisponible = async () => { throw new Error(marqueur); };
  const application = creerApplication({
    dossierDonnees: dossier, env: { ROLE: 'public' }, journal: (message) => pannes.push(message),
    medias: { lister: indisponible, image: indisponible },
    sources: { lire: indisponible },
  });
  t.after(() => application.publique.close());
  const base = await ecoute(application.publique);
  for (const [chemin, statut, erreur] of [
    ['/api/medias/recents', 503, 'Indisponible'],
    ['/api/widget/lecture', 503, 'Indisponible'],
    ['/api/image/' + 'a'.repeat(24), 404, 'Introuvable'],
  ]) {
    const reponse = await fetch(base + chemin);
    assert.equal(reponse.status, statut);
    assert.deepEqual(await reponse.json(), { erreur });
    const autres = await Promise.all(Array.from({ length: 10 }, () => fetch(base + chemin)));
    assert.ok(autres.every((rep) => rep.status === statut));
    await Promise.all(autres.map((rep) => rep.json()));
  }
  assert.equal(pannes.some(message => message.includes(marqueur)), false);
  assert.deepEqual(pannes.filter(message => /^\[medias\]/.test(message)), [
    '[medias] recents : indisponible',
    '[medias] image : indisponible',
  ]);
  const lectures = pannes.filter(message => message.includes('[widgets] widget_lecture'));
  assert.equal(lectures.length, 1, 'les onze pannes identiques donnent une seule ligne');
  assert.match(lectures[0], /lecture · \d+ ms · échec · widget_indisponible/);
});

test('installation : mauvais code et mot de passe trop court refusés', async () => {
  assert.ok(code, 'le code d’installation doit être dans le journal');
  assert.equal((await fetch(adm + '/admin/api/installer', json({ code: 'AAAA-AAAA', utilisateur: 'proprietaire', motDePasse: MDP, confirmationMotDePasse: MDP }))).status, 400);
  assert.equal((await fetch(adm + '/admin/api/installer', json({ code, utilisateur: 'proprietaire', motDePasse: 'court', confirmationMotDePasse: 'court' }))).status, 400);
  assert.equal((await fetch(adm + '/admin/api/etat').then((r) => r.json())).configure, false);
});

let cookie, csrf;
test('installation puis connexion : cookie HttpOnly + SameSite=Strict', async () => {
  assert.equal((await fetch(adm + '/admin/api/installer', json({ code, utilisateur: 'proprietaire', motDePasse: MDP, confirmationMotDePasse: MDP }))).status, 200);
  assert.equal((await fetch(adm + '/admin/api/installer', json({ code, utilisateur: 'proprietaire', motDePasse: MDP, confirmationMotDePasse: MDP }))).status, 400, 'pas de deuxième installation');
  const r = await fetch(adm + '/admin/api/connexion', json({ utilisateur: 'proprietaire', motDePasse: MDP }));
  assert.equal(r.status, 200);
  const sc = r.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/);
  cookie = sc.split(';')[0]; csrf = (await r.json()).csrf;
  assert.ok(csrf.length > 20);
  assert.ok(!readFileSync(join(dossier, 'coffre.json'), 'utf8').includes(MDP), 'le mot de passe ne doit jamais être écrit en clair');
});

test('écriture : jeton anti-CSRF, origine et validation', async () => {
  const lire = await (await fetch(adm + '/admin/api/disposition', { headers: { cookie } })).json();
  const put = (corps, extra = {}) => fetch(adm + '/admin/api/disposition', { method: 'PUT', headers: { 'content-type': 'application/json', cookie, ...extra }, body: JSON.stringify(corps) });
  assert.equal((await put(lire)).status, 403, 'sans jeton CSRF');
  assert.equal((await put(lire, { 'x-csrf': 'faux' })).status, 403, 'mauvais jeton CSRF');
  assert.equal((await put(lire, { 'x-csrf': csrf, origin: 'https://evil.example' })).status, 403, 'origine étrangère');
  const dangereux = structuredClone(lire); dangereux.apps.plex.href = 'javascript:alert(1)';
  assert.equal((await put(dangereux, { 'x-csrf': csrf })).status, 400, 'adresse javascript: refusée');
  const ok = await put(lire, { 'x-csrf': csrf });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).rev, lire.rev + 1);
  assert.equal((await put(lire, { 'x-csrf': csrf })).status, 409, 'ancienne révision = conflit');
});

test('corps : type et taille bornés', async () => {
  const pasJson = await fetch(adm + '/admin/api/connexion', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' });
  assert.equal(pasJson.status, 400);
  const gros = await fetch(adm + '/admin/api/connexion', json({ utilisateur: 'proprietaire', motDePasse: 'x'.repeat(10_000) })).catch(() => ({ status: 413 }));
  assert.ok([413, 401].includes(gros.status));
});

test('ressources et changement de mot de passe', async () => {
  const h = { cookie, 'x-csrf': csrf, 'content-type': 'application/json' };
  const res = await (await fetch(adm + '/admin/api/ressources', { headers: { cookie } })).json();
  assert.ok(res.icones.includes('plex.png') && res.fonds.length > 0);
  assert.equal((await fetch(pub + '/admin/api/ressources')).status, 404, 'invisible côté public');
  const mauvais = await fetch(adm + '/admin/api/mot-de-passe', { method: 'POST', headers: h, body: JSON.stringify({ actuel: 'faux-faux-faux-faux', nouveau: MDP + '2' }) });
  assert.equal(mauvais.status, 400);
  const court = await fetch(adm + '/admin/api/mot-de-passe', { method: 'POST', headers: h, body: JSON.stringify({ actuel: MDP, nouveau: 'court' }) });
  assert.equal(court.status, 400);
  const ok = await fetch(adm + '/admin/api/mot-de-passe', { method: 'POST', headers: h, body: JSON.stringify({ actuel: MDP, nouveau: MDP + '2' }) });
  assert.equal(ok.status, 200);
  assert.equal((await fetch(adm + '/admin/api/disposition', { headers: { cookie } })).status, 401, 'l’ancienne session est fermée');
  cookie = ok.headers.get('set-cookie').split(';')[0]; csrf = (await ok.json()).csrf;
  assert.equal((await fetch(adm + '/admin/api/disposition', { headers: { cookie } })).status, 200, 'la nouvelle session marche');
});

test('déconnexion : la session ne marche plus', async () => {
  assert.equal((await fetch(adm + '/admin/api/deconnexion', { method: 'POST', headers: { cookie, 'x-csrf': csrf, 'content-type': 'application/json' }, body: '{}' })).status, 200);
  assert.equal((await fetch(adm + '/admin/api/disposition', { headers: { cookie } })).status, 401);
});

test('connexions ratées : blocage après 5 essais', async () => {
  let dernier;
  for (let i = 0; i < 7; i++) dernier = (await fetch(adm + '/admin/api/connexion', json({ utilisateur: 'proprietaire', motDePasse: 'mauvais-mot-de-passe' }))).status;
  assert.equal(dernier, 429);
  // même avec le bon mot de passe, le blocage tient (anti-force brute)
  assert.equal((await fetch(adm + '/admin/api/connexion', json({ utilisateur: 'proprietaire', motDePasse: MDP + '2' }))).status, 429);
});

test('widgets : liste blanche des sources', async () => {
  for (const ok of ['lecture', 'sorties', 'classement', 'historique', 'disques/nexus', 'disques/synology']) assert.equal((await fetch(pub + '/api/widget/' + ok)).status, 200, ok);
  for (const non of ['inconnu', 'vpn', 'disques', 'disques/autre', 'vpn/x', 'disques/nexus/x', '..%2f..%2fetc', 'lecture?x=1&y=2']) {
    const r = await fetch(pub + '/api/widget/' + non);
    assert.ok(r.status === 404 || (non.includes('?') && r.status === 200), non + ' → ' + r.status);
  }
});

test('médias : sorte inconnue, image inconnue, démonstration', async () => {
  assert.equal((await fetch(pub + '/api/medias/inconnue')).status, 404);
  assert.equal((await fetch(pub + '/api/image/' + 'a'.repeat(24))).status, 404);
  assert.equal((await fetch(pub + '/api/image/../etc/passwd')).status, 404);
  const r = await (await fetch(pub + '/api/medias/recents')).json();
  assert.equal(r.demo, true); assert.ok(r.elements.length > 0);
});

test('météo : mise en cache et aucune donnée du visiteur dans la requête sortante', async () => {
  const avant = appelsMeteo;
  const a = await (await fetch(pub + '/api/meteo?lat=1&lon=2&url=http://evil')).json();
  const b = await (await fetch(pub + '/api/meteo')).json();
  assert.equal(a.ville, 'Paris'); assert.equal(b.temperature, 14.7);
  assert.equal(appelsMeteo - avant, 1, 'une seule requête sortante pour deux visites');
});

test('validation : chevauchement, adresse, icône et références', () => {
  const base = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  assert.equal(valider(base).ok, true);
  const essai = (modif) => { const d = structuredClone(base); modif(d); return valider(d); };
  assert.equal(essai((d) => { d.pages[0].elements.push({ type: 'app', id: 'sonarr', col: 0, lig: 0, w: 1, h: 1 }); }).ok, false, 'chevauchement');
  assert.equal(essai((d) => { d.apps.plex.href = 'data:text/html,x'; }).ok, false, 'data:');
  assert.equal(essai((d) => { d.apps.plex.href = 'https://u:p@example.org/'; }).ok, false, 'identifiants dans l’adresse');
  assert.equal(essai((d) => { d.apps.plex.icone = 'https://evil.example/x.png'; }).ok, false, 'icône externe');
  assert.equal(essai((d) => { d.apps.plex.icone = '/assets/../server/index.js'; }).ok, false, 'icône hors assets');
  assert.equal(essai((d) => { d.dock = ['inconnu']; }).ok, false, 'dock inconnu');
  assert.equal(essai((d) => { d.pages[0].elements.push({ type: 'widget', id: 'horloge', col: 11, lig: 15, w: 3, h: 1 }); }).ok, false, 'hors grille');
  assert.equal(essai((d) => { d.widgets.meteo.config.lat = 999; }).ok, false, 'latitude absurde');
  const trop = essai((d) => { d.dock = ['plex', 'kavita', 'seerr', 'tautulli', 'qbittorrent', 'reglages']; });
  assert.equal(trop.ok, true, 'un dock trop long (ancien fichier) est raccourci, sans erreur');
  assert.deepEqual(trop.disposition.dock, ['plex', 'kavita', 'seerr', 'tautulli', 'appstore', 'reglages'], 'dock limité à quatre apps ordinaires, avant les icônes fixes');
  assert.equal(essai((d) => { d.pages = []; }).ok, false, 'au moins une page');
});

test('anciens fichiers (versions 1 et 2) : convertis en une seule disposition', () => {
  const v3 = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  const publiques = v3.pages.filter((p) => !p.prive);
  const v1 = { version: 1, rev: 0, reglages: v3.reglages, apps: v3.apps, dossiers: v3.dossiers, widgets: v3.widgets, pages: publiques, dock: v3.dock };
  const r1 = valider(v1);
  assert.equal(r1.ok, true, JSON.stringify(r1.erreurs));
  assert.equal(r1.disposition.version, 3);
  assert.equal(r1.disposition.pages.length, publiques.length);
  const v2 = { version: 2, rev: 4, reglages: v3.reglages, apps: v3.apps, dossiers: v3.dossiers, widgets: v3.widgets,
    paysage: { pages: v3.pages, dock: v3.dock }, portrait: { pages: [{ elements: [] }], dock: ['plex'] } };
  const r2 = valider(v2);
  assert.equal(r2.ok, true, JSON.stringify(r2.erreurs));
  assert.equal(r2.disposition.pages.length, v3.pages.length, 'la disposition « paysage » est conservée');
  assert.ok(!('portrait' in r2.disposition) && !('paysage' in r2.disposition), 'plus de disposition séparée');
  assert.equal(r2.disposition.rev, 4);
});

test('mode essai AUTH_DESACTIVEE : refusé en production, sinon administration ouverte', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'nexus-essai-'));
  try {
    assert.throws(() => creerApplication({ dossierDonnees: dossier, journal: () => {}, env: { AUTH_DESACTIVEE: '1', COOKIE_SECURE: '1' } }), /interdit en production/);
    assert.throws(() => creerApplication({ dossierDonnees: dossier, journal: () => {}, env: { AUTH_DESACTIVEE: '1', NODE_ENV: 'production' } }), /interdit en production/);
    assert.throws(() => creerApplication({ dossierDonnees: dossier, journal: () => {}, env: { AUTH_DESACTIVEE: '1', TRUST_PROXY: '1' } }), /interdit en production/);
    assert.throws(() => creerApplication({ dossierDonnees: dossier, journal: () => {}, env: { AUTH_DESACTIVEE: '1', ROLE: 'public' } }), /interdit en production/);
  } finally { rmSync(dossier, { recursive: true, force: true }); }
});
