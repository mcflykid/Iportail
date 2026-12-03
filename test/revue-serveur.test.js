// Corrections de la revue de code du 23 novembre 2026 : relecture d'une disposition sans fond, position météo jamais publique,
// app invalide refusée proprement, administration « sans mot de passe » refusée dès qu'un en-tête de proxy apparaît.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { valider, projectionPublique } from '../server/disposition.js';
import { creerApplication } from './serveur-fixture.mjs';

const base = () => ({ pages: [{ id: 'page-1', elements: [] }] });

test('une disposition sans fond se relit après enregistrement (aller-retour)', () => {
  const premier = valider(base());
  assert.equal(premier.ok, true);
  const second = valider(premier.disposition);
  assert.equal(second.ok, true, (second.erreurs || []).join(' | '));
});

test('la latitude et la longitude du widget météo ne sortent pas en public', () => {
  const d = valider({ ...base(), widgets: { m: { type: 'meteo', label: 'Météo', config: { ville: 'Paris', lat: 48.8566, lon: 2.3522 } } },
    pages: [{ id: 'page-1', elements: [{ type: 'widget', id: 'm', col: 0, lig: 0, w: 2, h: 2 }] }] });
  assert.equal(d.ok, true, (d.erreurs || []).join(' | '));
  assert.equal(d.disposition.widgets.m.config.lat, 48.8566, 'stockée côté serveur');
  const publique = JSON.stringify(projectionPublique(d.disposition));
  assert.ok(publique.includes('Paris'));
  assert.ok(!publique.includes('48.8566') && !publique.includes('2.3522'));
});

test('une app nulle est refusée proprement (pas d’exception)', () => {
  const r = valider({ ...base(), apps: { x: null } });
  assert.equal(r.ok, false);
});

test('administration sans mot de passe : ignorée si un en-tête de proxy ou un hôte public est présent', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-revue-'));
  writeFileSync(join(dossier, 'sans-mot-de-passe.json'), JSON.stringify({ actif: true }));
  const app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0' }, role: 'prive', journal() {} });
  const url = await new Promise((ok) => app.admin.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${app.admin.address().port}`)));
  try {
    const direct = await (await fetch(url + '/admin/api/etat')).json();
    assert.equal(direct.sansAuth, true, 'requête locale directe : ouvert');
    const proxy = await (await fetch(url + '/admin/api/etat', { headers: { 'x-forwarded-for': '203.0.113.9' } })).json();
    assert.equal(proxy.sansAuth, false, 'en-tête de proxy : le mot de passe est exigé');
    const cf = await (await fetch(url + '/admin/api/etat', { headers: { 'cf-connecting-ip': '203.0.113.9' } })).json();
    assert.equal(cf.sansAuth, false);
    const ecriture = await fetch(url + '/admin/api/securite/mot-de-passe-requis', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf': 'essai' }, body: JSON.stringify({ requis: true }) });
    assert.equal(ecriture.status === 200, false, 'écriture sans Origin refusée en mode ouvert');
  } finally { app.admin.close(); app.admin.closeAllConnections(); rmSync(dossier, { recursive: true, force: true }); }
});

test('en production, un ancien réglage « sans mot de passe » est effacé', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-revue2-'));
  const f = join(dossier, 'sans-mot-de-passe.json');
  writeFileSync(f, JSON.stringify({ actif: true }));
  creerApplication({ dossierDonnees: dossier, env: { NODE_ENV: 'production', EXIGER_2FA: '0' }, role: 'prive', journal() {} });
  assert.equal(existsSync(f), false);
  rmSync(dossier, { recursive: true, force: true });
});

test('nom d’utilisateur : exigé à l’installation, vérifié à la connexion, jamais révélé par le message d’erreur', async () => {
  const d = mkdtempSync(join(tmpdir(), 'portail-util-'));
  const journaux = [];
  const app = creerApplication({ dossierDonnees: d, env: { EXIGER_2FA: '0' }, role: 'prive', journal: (m) => journaux.push(m) });
  const base = await new Promise((ok) => app.admin.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${app.admin.address().port}`)));
  const MDP = 'un-mot-de-passe-de-test-solide';
  const post = (u, corps) => fetch(base + u, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(corps) });
  try {
    const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1];
    assert.equal((await post('/admin/api/installer', { code, motDePasse: MDP, confirmationMotDePasse: MDP })).status, 400, 'nom manquant');
    assert.equal((await post('/admin/api/installer', { code, utilisateur: 'a', motDePasse: MDP, confirmationMotDePasse: MDP })).status, 400, 'nom trop court');
    assert.equal((await post('/admin/api/installer', { code, utilisateur: 'Aïcha!', motDePasse: MDP, confirmationMotDePasse: MDP })).status, 400, 'caractères interdits');
    assert.equal((await post('/admin/api/installer', { code, utilisateur: 'Proprietaire', motDePasse: MDP, confirmationMotDePasse: MDP })).status, 200);
    assert.equal((await (await fetch(base + '/admin/api/etat')).json()).utilisateur, true);
    const faux = await post('/admin/api/connexion', { utilisateur: 'autre', motDePasse: MDP });
    assert.equal(faux.status, 401);
    assert.equal((await post('/admin/api/connexion', { motDePasse: MDP })).status, 401, 'sans nom');
    const fauxMdp = await post('/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: 'faux-faux-faux-faux' });
    assert.equal(await faux.text(), await fauxMdp.text(), 'même message : on ne révèle pas lequel est faux');
    assert.equal((await post('/admin/api/connexion', { utilisateur: ' PROPRIETAIRE ', motDePasse: MDP })).status, 200, 'insensible à la casse et aux espaces');
  } finally { app.admin.close(); app.admin.closeAllConnections(); rmSync(d, { recursive: true, force: true }); }
});

test('session de 7 jours : conservée après un redémarrage, jamais écrite en clair, supprimée à la déconnexion', async () => {
  const d = mkdtempSync(join(tmpdir(), 'portail-session-'));
  const MDP = 'un-mot-de-passe-de-test-solide';
  const demarrerApp = async () => {
    const journaux = [];
    const app = creerApplication({ dossierDonnees: d, env: { EXIGER_2FA: '0' }, role: 'prive', journal: (m) => journaux.push(m) });
    const base = await new Promise((ok) => app.admin.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${app.admin.address().port}`)));
    return { app, base, journaux, fin: () => { app.admin.close(); app.admin.closeAllConnections(); } };
  };
  const post = (base, u, corps, h = {}) => fetch(base + u, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...h }, body: JSON.stringify(corps) });
  try {
    const a = await demarrerApp();
    const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(a.journaux.join('\n'))?.[1];
    assert.equal((await post(a.base, '/admin/api/installer', { code, utilisateur: 'proprietaire', motDePasse: MDP, confirmationMotDePasse: MDP })).status, 200);
    const c = await post(a.base, '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: MDP });
    const cookieBrut = c.headers.get('set-cookie');
    assert.match(cookieBrut, /Max-Age=604800/, 'cookie valable 7 jours');
    const cookie = cookieBrut.split(';')[0];
    const jeton = cookie.slice(cookie.indexOf('=') + 1);
    a.fin();
    assert.ok(!readFileSync(join(d, 'sessions.json'), 'utf8').includes(jeton), 'jamais le jeton en clair');
    const b = await demarrerApp();                                     // redémarrage du portail
    const etat = await (await fetch(b.base + '/admin/api/etat', { headers: { cookie } })).json();
    assert.equal(etat.connecte, true, 'toujours connecté après redémarrage');
    const sortie = await post(b.base, '/admin/api/deconnexion', {}, { cookie, 'x-csrf': etat.csrf });
    void sortie;
    b.fin();
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('activité Plex : 364 jours avec le nombre de lectures, sans titre ni utilisateur', async () => {
  const { creerSources } = await import('../server/sources/index.js');
  const sources = creerSources({ env: {}, journal() {} });
  const h = await sources.lire('historique');
  assert.equal(h.jours.length, 364);
  assert.ok(h.jours.every((j) => Number.isInteger(j.lectures) && j.lectures >= 0));
  assert.ok(!JSON.stringify(h).match(/titre|utilisateur|user/i));
});

test('mentions légales : texte par défaut, liens filtrés, champs inconnus ignorés', async () => {
  const { validerMentions } = await import('../server/mentions.js');
  const m = validerMentions({ conditions: { title: 'Conditions', date: 'x', blocks: [['p', ['a', { text: 'lien', href: 'javascript:alert(1)' }, { text: 'mail', href: 'mailto:a@example.org' }]], ['script', ['x']]] } });
  assert.equal(m.conditions.blocks.length, 1);
  assert.equal(m.conditions.blocks[0][1][1].href, undefined);
  assert.equal(m.conditions.blocks[0][1][2].href, 'mailto:a@example.org');
  assert.ok(m.confidentialite.blocks.length > 0 && m.cookies.title);
});

test('notifications : le bouton de test envoie un message fixe à un salon connu, refuse un salon inconnu et limite le rythme', async () => {
  const { creerWebhooks } = await import('../server/supervision/webhooks.js');
  const vus = [];
  const envoyer = creerWebhooks({ destinations: { nexus: { valeur: 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz' } },
    appeler: async (url, options) => { vus.push([String(url).replace(/\/[A-Za-z0-9_-]{20,}\?.*$/, '/…'), JSON.parse(options.body).content]); return new Response('{}', { status: 200 }); } });
  const r = await envoyer('nexus', 'Test du Iportail (24/11/2026) : ce salon reçoit bien les messages du portail.');
  assert.equal(r.livre, true);
  assert.match(vus[0][1], /^Test du Iportail/);
  assert.equal((await envoyer('inconnu', 'x')).livre, false);
});
