// Routes du journal inaltérable : effacement refusé et journalisé, feuille « Depuis votre dernière visite » par appareil.
// Données fictives uniquement.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';

const UTILISATEUR = 'administrateur-fictif';
const MOT_DE_PASSE = 'mot-de-passe-fictif-journal';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_2 like Mac OS X) Version/18.2 Mobile Safari/604.1';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36';

async function demarrer(t, role = 'prive') {
  const dossier = mkdtempSync(join(tmpdir(), 'journal-routes-'));
  let code;
  const app = creerApplication({ dossierDonnees: dossier, role, env: { EXIGER_2FA: '0' },
    journal(message) { code ??= /: ([A-Z0-9]{4}-[A-Z0-9]{4})$/.exec(message)?.[1]; } });
  const serveur = role === 'public' ? app.publique : app.admin;
  await new Promise(resolve => serveur.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    serveur.closeAllConnections();
    await new Promise(resolve => serveur.close(resolve));
    rmSync(dossier, { recursive: true, force: true });
  });
  const origine = 'http://127.0.0.1:' + serveur.address().port;
  if (role !== 'public') assert.equal((await app.auth.installer(code, MOT_DE_PASSE, UTILISATEUR)).ok, true);
  return { app, origine };
}

// Connexion complète par l’API : renvoie les cookies posés (session et repère) et le jeton CSRF.
async function connecter(origine, { agent, repere = '' } = {}) {
  const reponse = await fetch(origine + '/admin/api/connexion', { method: 'POST',
    headers: { origin: origine, 'Content-Type': 'application/json', 'user-agent': agent, ...(repere && { cookie: repere }) },
    body: JSON.stringify({ utilisateur: UTILISATEUR, motDePasse: MOT_DE_PASSE }) });
  assert.equal(reponse.status, 200);
  const poses = reponse.headers.getSetCookie();
  const valeur = nom => poses.find(c => c.startsWith(nom + '='))?.split(';')[0];
  const { csrf } = await reponse.json();
  const posé = poses.find(c => c.startsWith('iportail_repere='));
  return { session: poses[0].split(';')[0], repere: valeur('iportail_repere') || repere, poseRepere: posé, csrf };
}
const cookies = (...valeurs) => valeurs.filter(Boolean).join('; ');

test('Toute écriture vers le journal est refusée en 403 et journalisée, avec ou sans session', async t => {
  const { app, origine } = await demarrer(t);
  const route = '/admin/api/prive/journal-connexions';
  const sansSession = await fetch(origine + route, { method: 'DELETE', headers: { origin: 'https://ailleurs.example' } });
  assert.equal(sansSession.status, 403);
  assert.match((await sansSession.json()).erreur, /ne peut pas être modifié/);
  const session = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const { csrf } = await fetch(origine + '/admin/api/etat', { headers: { cookie } }).then(r => r.json());
  for (const [methode, chemin] of [['POST', route + '/purge'], ['PUT', route], ['PATCH', route + '/1'], ['DELETE', route + '?jours=7']]) {
    const r = await fetch(origine + chemin, { method: methode, headers: { origin: origine, cookie, 'X-CSRF': csrf, 'Content-Type': 'application/json' },
      body: methode === 'DELETE' ? undefined : '{}' });
    assert.equal(r.status, 403, methode + ' ' + chemin);
  }
  const vue = await fetch(origine + route + '?type=effacement', { headers: { cookie } }).then(r => r.json());
  assert.equal(vue.totaux.effacement, 5);
  assert.deepEqual([...new Set(vue.lignes.map(l => l.compte))].sort(), ['', UTILISATEUR]);
  assert.equal(vue.integrite.etat, 'intact');
  assert.equal((await fetch(origine + route + '?jours=30', { headers: { cookie } })).status, 400, 'plus de période de 30 jours');
});

test('La feuille « Depuis votre dernière visite » suit chaque appareil et un intrus ne peut pas la masquer', async t => {
  const { origine } = await demarrer(t);
  const nouveautes = c => fetch(origine + '/admin/api/prive/securite/nouveautes', { headers: { cookie: c } });
  const vu = (c, csrf, id) => fetch(origine + '/admin/api/prive/securite/nouveautes/vu', { method: 'POST',
    headers: { origin: origine, cookie: c, 'X-CSRF': csrf, 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
  // Une tentative refusée venue d’ailleurs, puis la connexion du propriétaire depuis son iPad.
  const refus = await fetch(origine + '/admin/api/connexion', { method: 'POST', headers: { origin: origine, 'Content-Type': 'application/json', 'user-agent': WINDOWS },
    body: JSON.stringify({ utilisateur: UTILISATEUR, motDePasse: 'incorrect-fictif' }) });
  assert.equal(refus.status, 401);
  const proprietaire = await connecter(origine, { agent: IPAD });
  assert.match(proprietaire.poseRepere, /^iportail_repere=[0-9a-f]{64}; HttpOnly; SameSite=Strict; Path=\/admin\/api; Max-Age=\d+/);
  const cProprietaire = cookies(proprietaire.session, proprietaire.repere);
  let vue = await nouveautes(cProprietaire).then(r => r.json());
  assert.equal(vue.appareilConnu, false);
  assert.deepEqual(vue.lignes.map(l => [l.evenement, l.appareil]), [['refus', 'Ordinateur Windows']], 'sa propre connexion est exclue');
  const texte = JSON.stringify(vue);
  for (const secret of [proprietaire.repere.split('=')[1], proprietaire.session.split('=')[1], proprietaire.csrf, MOT_DE_PASSE])
    assert.equal(texte.includes(secret), false);
  assert.equal((await vu(cProprietaire, '', vue.dernierId)).status, 403, 'CSRF exigé');
  assert.equal((await vu(cProprietaire, proprietaire.csrf, vue.dernierId)).status, 200);
  vue = await nouveautes(cProprietaire).then(r => r.json());
  assert.equal(vue.appareilConnu, true);
  assert.deepEqual(vue.lignes, [], 'rien de nouveau : rien à afficher');
  // Un intrus se connecte depuis un autre navigateur et tente de masquer la feuille.
  const intrus = await connecter(origine, { agent: WINDOWS });
  assert.notEqual(intrus.repere, proprietaire.repere);
  const cIntrus = cookies(intrus.session, intrus.repere);
  const vueIntrus = await nouveautes(cIntrus).then(r => r.json());
  assert.equal((await vu(cIntrus, intrus.csrf, vueIntrus.dernierId + 50)).status, 200);
  vue = await nouveautes(cProprietaire).then(r => r.json());
  assert.deepEqual(vue.lignes.map(l => [l.evenement, l.appareil, l.compte]), [['connexion', 'Ordinateur Windows', UTILISATEUR]]);
  // Une reconnexion du propriétaire depuis son iPad garde le même repère.
  const retour = await connecter(origine, { agent: IPAD, repere: proprietaire.repere });
  assert.equal(retour.poseRepere, undefined, 'le repère existant est conservé');
  assert.equal((await nouveautes(cookies(retour.session, proprietaire.repere)).then(r => r.json())).lignes.length, 1);
  assert.equal((await nouveautes(proprietaire.repere)).status, 401, 'session exigée');
});

test('Une faute de frappe sur son propre appareil n’est pas présentée comme une nouveauté', async t => {
  const { origine } = await demarrer(t);
  const refus = await fetch(origine + '/admin/api/connexion', { method: 'POST', headers: { origin: origine, 'Content-Type': 'application/json', 'user-agent': IPAD },
    body: JSON.stringify({ utilisateur: UTILISATEUR, motDePasse: 'faute-de-frappe-fictive' }) });
  assert.equal(refus.status, 401);
  const repere = refus.headers.getSetCookie().find(c => c.startsWith('iportail_repere='))?.split(';')[0];
  assert.match(repere ?? '', /^iportail_repere=[0-9a-f]{64}$/, 'le repère est posé dès la première tentative');
  const proprietaire = await connecter(origine, { agent: IPAD, repere });
  const vue = await fetch(origine + '/admin/api/prive/securite/nouveautes', { headers: { cookie: cookies(proprietaire.session, repere) } }).then(r => r.json());
  assert.deepEqual(vue.lignes, []);
});

test('Le rôle public ne sert ni les nouveautés ni le refus d’effacement', async t => {
  const { origine } = await demarrer(t, 'public');
  assert.equal((await fetch(origine + '/admin/api/prive/securite/nouveautes')).status, 404);
  assert.ok([404, 405].includes((await fetch(origine + '/admin/api/prive/journal-connexions', { method: 'DELETE' })).status));
});
