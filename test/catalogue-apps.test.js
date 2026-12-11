// Catalogue d’apps : installation d’un paquet distribué, activation, désactivation, persistance et refus.
// Les paquets sont fictifs (test/exemples/distribution) ; le catalogue d’empreintes est calculé dans un dossier temporaire.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync, appendFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { racinesDonneesModule } from '../server/chemins-donnees.js';
import { creerApplication } from './serveur-fixture.mjs';
import { viaMemoire } from './maison-http-memoire.mjs';
import { empreinteDossierSync, versionAuMoins } from '../server/prive/catalogue-apps.js';
import { construireCatalogue } from '../outils/empreintes-distribution.mjs';
import { creerCoffre } from '../server/prive/coffre.js';
import { lireCatalogueEncode, CLE_CATALOGUE, ecrireCatalogueCoffre } from '../server/prive/catalogue-coffre.js';

const MDP = 'un-mot-de-passe-de-test-solide';
const EXEMPLES = fileURLToPath(new URL('./exemples/distribution/', import.meta.url));
const ecoute = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${s.address().port}`)));
const post = (url, corps, extra = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(url).origin, ...extra }, body: JSON.stringify(corps ?? {}) });

function preparerDistribution() {
  const racine = mkdtempSync(join(tmpdir(), 'portail-distribution-'));
  cpSync(EXEMPLES, racine, { recursive: true });
  const ids = ['demo-notes', 'demo-rapports', 'demo-futur', 'demo-altere'];
  const paquets = ids.map((id) => ({ id, version: '1.0.0', sha256: empreinteDossierSync(join(racine, id)) }));
  paquets.find((p) => p.id === 'demo-altere').sha256 = '0'.repeat(64);      // empreinte volontairement fausse
  paquets.push({ id: 'demo-fantome', version: '1.0.0', sha256: 'a'.repeat(64) }); // listé, mais absent de l’image
  writeFileSync(join(racine, 'catalogue.json'), JSON.stringify({ version: 1, paquets }));
  return racine;
}

async function demarrer({ dossier = mkdtempSync(join(tmpdir(), 'portail-catalogue-')), distribution = preparerDistribution(), env = {}, role = 'prive' } = {}) {
  const journaux = [];
  const app = creerApplication({ dossierDonnees: dossier, racineDistribution: distribution, env: { EXIGER_2FA: '0', ...env }, role, journal: (m) => journaux.push(m) });
  const base = await ecoute(app.admin);
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1];
  const fin = () => { app.admin.close(); app.admin.closeAllConnections(); };
  return { app, base, code, dossier, distribution, journaux, fin };
}
async function connecter(t) {
  if (t.code) assert.equal((await post(t.base + '/admin/api/installer', { code: t.code, utilisateur: 'proprietaire', motDePasse: MDP, confirmationMotDePasse: MDP })).status, 200);
  const r = await post(t.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: MDP });
  assert.equal(r.status, 200);
  return { cookie: r.headers.get('set-cookie').split(';')[0], csrf: (await r.json()).csrf };
}
const entetes = (s) => ({ cookie: s.cookie, 'x-csrf': s.csrf });
const liste = async (t, s) => (await (await fetch(t.base + '/admin/api/prive/catalogue-apps', { headers: entetes(s) })).json()).apps;
const trouver = async (t, s, id) => (await liste(t, s)).find((a) => a.id === id);
const operer = (t, s, id, op) => post(`${t.base}/admin/api/prive/catalogue-apps/${id}/${op}`, {}, entetes(s));
const ping = (t, s) => fetch(t.base + '/admin/api/prive/demo-notes/ping', { headers: entetes(s) });
const actifs = async (t, s) => (await (await fetch(t.base + '/admin/api/disposition', { headers: entetes(s) })).json()).modulesActifs;

test('comparaison des versions et empreinte stable', () => {
  assert.equal(versionAuMoins('0.2.22', '0.2.0'), true);
  assert.equal(versionAuMoins('0.2.22', '0.10.0'), false);
  assert.equal(versionAuMoins('abc', '0.2.0'), false);
  assert.equal(empreinteDossierSync(join(EXEMPLES, 'demo-notes')), empreinteDossierSync(join(EXEMPLES, 'demo-notes')));
});

test('le catalogue exige une vraie session et le jeton anti-CSRF', async () => {
  const t = await demarrer();
  try {
    assert.equal((await fetch(t.base + '/admin/api/prive/catalogue-apps')).status, 401);
    assert.equal((await post(t.base + '/admin/api/prive/catalogue-apps/demo-notes/installer')).status, 401);
    const s = await connecter(t);
    assert.equal((await post(t.base + '/admin/api/prive/catalogue-apps/demo-notes/installer', {}, { cookie: s.cookie })).status, 403, 'sans jeton');
    assert.equal((await fetch(t.base + '/admin/api/prive/catalogue-apps/demo-notes/installer', { method: 'POST', headers: { ...entetes(s), origin: 'http://autre.example' } })).status, 403, 'autre origine');
    assert.equal((await fetch(t.base + '/admin/api/prive/catalogue-apps', { method: 'DELETE', headers: { ...entetes(s), origin: t.base } })).status, 405);
    assert.equal((await trouver(t, s, 'demo-notes')).statut, 'disponible', 'rien n’a été installé par les refus');
  } finally { t.fin(); }
});

test('une écriture anonyme du catalogue sans origine reçoit 401', async (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-catalogue-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: {}, journal() {} });
  t.after(async () => {
    await app.fermer();
    rmSync(dossier, { recursive: true, force: true });
  });
  const catalogue = '/admin/api/prive/catalogue-apps';
  for (const chemin of [catalogue, `${catalogue}/inconnue/installer`]) {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const { statut } = await viaMemoire(app.admin, chemin, { method });
      assert.equal(statut, 401, `${method} ${chemin}`);
    }
  }
});

test('les écritures du catalogue exigent l’origine exacte même avec une session et un jeton valides', async (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-catalogue-'));
  const distribution = preparerDistribution();
  const app = creerApplication({ dossierDonnees: dossier, racineDistribution: distribution, role: 'prive', env: {}, journal() {} });
  t.after(async () => {
    await app.fermer();
    rmSync(dossier, { recursive: true, force: true });
    rmSync(distribution, { recursive: true, force: true });
  });
  const { jeton, csrf } = app.auth.creerSession();
  const cookie = `${app.auth.nomCookie}=${jeton}`;
  const host = '127.0.0.1:18081';
  const origin = `http://${host}`;
  const session = { cookie, 'x-csrf': csrf };
  const catalogue = '/admin/api/prive/catalogue-apps';
  const envoyer = (action, headers) => viaMemoire(app.admin, `${catalogue}/demo-notes/${action}`, {
    method: 'POST', headers: { host, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(action === 'supprimer-donnees' ? { confirmer: true } : {}),
  });
  const lireEtat = () => creerCoffre({ dossier, env: {} }).lire(CLE_CATALOGUE);
  const avant = lireEtat();
  for (const action of ['installer', 'activer', 'desactiver', 'desinstaller', 'supprimer-donnees']) {
    assert.equal((await envoyer(action, session)).statut, 403, `${action} sans origine`);
  }
  assert.equal((await envoyer('installer', { ...session, origin: `https://${host}` })).statut, 403, 'autre schéma à hôte identique');
  assert.equal((await envoyer('installer', { ...session, origin: 'http://autre.example' })).statut, 403, 'autre hôte');
  assert.equal((await envoyer('installer', { origin })).statut, 401, 'sans session');
  assert.equal((await envoyer('installer', { cookie, origin })).statut, 403, 'sans jeton');
  assert.equal((await envoyer('installer', { cookie, origin, 'x-csrf': 'jeton-invalide' })).statut, 403, 'jeton invalide');
  const liste = await viaMemoire(app.admin, catalogue, { headers: { host, cookie } });
  assert.equal(liste.statut, 200, 'la lecture accepte une session sans origine');
  assert.equal(JSON.parse(liste.corps).apps.find(app => app.id === 'demo-notes').statut, 'disponible');
  assert.equal(lireEtat(), avant, 'aucun refus ne modifie les choix enregistrés');
  assert.equal((await envoyer('installer', { ...session, origin })).statut, 200, 'origine exacte');
});

test('la liste distingue intégrées, disponibles et indisponibles avec leur motif', async () => {
  const t = await demarrer();
  try {
    const s = await connecter(t);
    const apps = await liste(t, s);
    const par = Object.fromEntries(apps.map((a) => [a.id, a]));
    // Volume neuf : seul le cœur est actif ; les autres apps intégrées attendent d’être activées.
    for (const id of ['actualites', 'calendrier', 'fichiers', 'synology', 'freebox']) {
      assert.equal(par[id].statut, 'desactivee', id); assert.equal(par[id].origine, 'integre', id);
      assert.equal(par[id].indispensable, false, id);
      assert.deepEqual(par[id].actions, ['activer'], id);
    }
    for (const id of ['serveur', 'notifications', 'meteo', 'horloge']) {
      assert.equal(par[id].statut, 'active', id);
      assert.equal(par[id].indispensable, true, id);
    }
    for (const id of ['serveur', 'meteo', 'horloge']) assert.deepEqual(par[id].actions, ['ouvrir'], id);
    assert.equal(par.appstore.statut, 'active', 'l’App Store est ouvert sur un volume neuf'); assert.equal(par.appstore.indispensable, false);
    assert.equal((await operer(t, s, 'serveur', 'desactiver')).status, 409);
    assert.equal((await operer(t, s, 'meteo', 'desactiver')).status, 409);
    assert.equal(par['demo-notes'].statut, 'disponible'); assert.deepEqual(par['demo-notes'].actions, ['installer']);
    assert.equal(par['demo-futur'].statut, 'indisponible'); assert.equal(par['demo-futur'].motif.code, 'incompatible');
    assert.equal(par['demo-altere'].motif.code, 'integrite');
    assert.equal(par['demo-fantome'].motif.code, 'paquet-absent');
    assert.deepEqual(par['demo-fantome'].actions, [], 'une entrée sans paquet ni manifeste reste lisible, sans action');
    assert.equal((await operer(t, s, 'demo-fantome', 'installer')).status, 409);
    assert.equal((await operer(t, s, 'demo-altere', 'installer')).status, 409);
    assert.equal((await operer(t, s, 'demo-futur', 'installer')).status, 409);
    assert.equal((await operer(t, s, 'inconnu', 'installer')).status, 404);
    assert.equal((await operer(t, s, 'horloge', 'installer')).status, 409, 'une app intégrée ne s’installe pas');
    assert.ok(!existsSync(join(t.dossier, 'modules-catalogue.json')), 'aucun refus n’écrit d’état');
    assert.ok(!(await actifs(t, s)).includes('demo-notes'));
  } finally { t.fin(); }
});

test('installer charge réellement le module, confirme l’état et survit à un redémarrage', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-catalogue-'));
  const t = await demarrer({ dossier });
  let t2;
  try {
    const s = await connecter(t);
    assert.equal((await ping(t, s)).status, 404, 'la route n’existe pas avant l’installation');
    const [a, b] = await Promise.all([operer(t, s, 'demo-notes', 'installer'), operer(t, s, 'demo-notes', 'installer')]);
    const statuts = [a.status, b.status].sort();
    assert.ok(statuts[0] === 200 && [200, 409].includes(statuts[1]), 'opérations concurrentes : une seule exécution : ' + statuts);
    const reponse = await (a.status === 200 ? a : b).json();
    assert.equal(reponse.app.statut, 'active');
    assert.equal(reponse.app.operation, null, 'la réponse propose les actions suivantes, pas celles de l’opération en cours');
    assert.ok(reponse.app.actions.includes('desactiver') && reponse.app.actions.includes('ouvrir'));
    assert.equal((await ping(t, s)).status, 200);
    assert.ok((await actifs(t, s)).includes('demo-notes'));
    const encore = await (await operer(t, s, 'demo-notes', 'installer')).json();
    assert.equal(encore.inchange, true, 'opération répétée : aucun nouvel effet');
    const etat = lireCatalogueEncode(creerCoffre({ dossier: t.dossier, env: {} }).lire(CLE_CATALOGUE));
    assert.deepEqual(etat.installes, ['demo-notes']);
    t.fin();
    t2 = await demarrer({ dossier, distribution: t.distribution });
    const s2 = await connecter(t2);
    assert.equal((await trouver(t2, s2, 'demo-notes')).statut, 'active', 'installation conservée après redémarrage');
    assert.equal((await ping(t2, s2)).status, 200);
  } finally { t.fin(); t2?.fin(); }
});

test('désactiver masque sans effacer ; réactiver rend l’app, avec les données conservées et après redémarrage', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-catalogue-'));
  const t = await demarrer({ dossier });
  let t2;
  try {
    const s = await connecter(t);
    assert.equal((await operer(t, s, 'demo-notes', 'installer')).status, 200);
    writeFileSync(join(dossier, 'donnees-notes.txt'), 'note fictive');
    const off = await (await operer(t, s, 'demo-notes', 'desactiver')).json();
    assert.equal(off.app.statut, 'desactivee'); assert.deepEqual(off.app.actions, ['activer', 'desinstaller']);
    assert.equal((await ping(t, s)).status, 404);
    assert.ok(!(await actifs(t, s)).includes('demo-notes'));
    assert.equal(readFileSync(join(dossier, 'donnees-notes.txt'), 'utf8'), 'note fictive');
    assert.equal((await (await operer(t, s, 'demo-notes', 'desactiver')).json()).inchange, true);
    t.fin();
    t2 = await demarrer({ dossier, distribution: t.distribution });
    const s2 = await connecter(t2);
    assert.equal((await trouver(t2, s2, 'demo-notes')).statut, 'desactivee', 'toujours désactivée après redémarrage');
    assert.equal((await ping(t2, s2)).status, 404);
    const on = await (await operer(t2, s2, 'demo-notes', 'activer')).json();
    assert.equal(on.app.statut, 'active'); assert.equal(on.app.redemarrageRequis, false);
    assert.equal((await ping(t2, s2)).status, 200);
  } finally { t.fin(); t2?.fin(); }
});

test('une app intégrée désactivée avant un redémarrage reste « en attente » jusqu’au démarrage suivant', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-catalogue-'));
  const t = await demarrer({ dossier });
  let t2, t3;
  try {
    const s = await connecter(t);
    assert.equal((await (await operer(t, s, 'actualites', 'desactiver')).json()).app.statut, 'desactivee');
    assert.ok(!(await actifs(t, s)).includes('actualites'));
    // Les projections publiques suivent la transition à chaud, sans session.
    assert.ok(!(await (await fetch(t.base + '/api/modules')).json()).modules.includes('actualites'));
    assert.ok(!(await (await fetch(t.base + '/api/disposition')).json()).modulesActifs.includes('actualites'));
    assert.ok(!(await (await fetch(t.base + '/admin/api/prive/modules', { headers: entetes(s) })).json()).modules.includes('actualites'));
    t.fin();
    t2 = await demarrer({ dossier, distribution: t.distribution });
    const s2 = await connecter(t2);
    assert.ok(!(await actifs(t2, s2)).includes('actualites'));
    const reponse = await (await operer(t2, s2, 'actualites', 'activer')).json();
    assert.equal(reponse.app.statut, 'active'); assert.equal(reponse.app.redemarrageRequis, true, 'pas de succès prématuré');
    assert.ok(!(await actifs(t2, s2)).includes('actualites'));
    assert.equal((await trouver(t2, s2, 'actualites')).redemarrageRequis, true, 'l’attente reste visible à chaque lecture');
    t2.fin();
    t3 = await demarrer({ dossier, distribution: t.distribution });
    const s3 = await connecter(t3);
    assert.equal((await trouver(t3, s3, 'actualites')).redemarrageRequis, false);
    assert.ok((await actifs(t3, s3)).includes('actualites'));
  } finally { t.fin(); t2?.fin(); t3?.fin(); }
});

test('les dépendances bloquent installation, activation et désactivation', async () => {
  const t = await demarrer();
  try {
    const s = await connecter(t);
    assert.equal((await operer(t, s, 'demo-rapports', 'installer')).status, 409, 'Notes absente');
    assert.equal((await operer(t, s, 'demo-notes', 'installer')).status, 200);
    assert.equal((await operer(t, s, 'demo-rapports', 'installer')).status, 200);
    const bloque = await operer(t, s, 'demo-notes', 'desactiver');
    assert.equal(bloque.status, 409);
    assert.deepEqual((await bloque.json()).dependants, ['demo-rapports']);
    assert.equal((await operer(t, s, 'demo-rapports', 'desactiver')).status, 200);
    assert.equal((await operer(t, s, 'demo-notes', 'desactiver')).status, 200);
    const refus = await operer(t, s, 'demo-rapports', 'activer');
    assert.equal(refus.status, 409); assert.deepEqual((await refus.json()).dependances, ['demo-notes']);
    assert.equal((await operer(t, s, 'demo-notes', 'activer')).status, 200);
    assert.equal((await operer(t, s, 'demo-rapports', 'activer')).status, 200);
  } finally { t.fin(); }
});

test('MODULES_DESACTIVES reste prioritaire sur le catalogue', async () => {
  // Horloge fait partie du cœur : MODULES_DESACTIVES reste seul à pouvoir la couper.
  const t = await demarrer({ env: { MODULES_DESACTIVES: 'horloge,demo-notes' } });
  try {
    const s = await connecter(t);
    const horloge = await trouver(t, s, 'horloge');
    assert.equal(horloge.statut, 'indisponible'); assert.equal(horloge.motif.code, 'serveur');
    assert.equal((await operer(t, s, 'horloge', 'activer')).status, 409);
    assert.equal((await operer(t, s, 'demo-notes', 'installer')).status, 409);
    assert.ok(!existsSync(join(t.dossier, 'modules-catalogue.json')));
  } finally { t.fin(); }
});

test('un paquet installé puis modifié dans l’image n’est pas chargé et devient indisponible', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-catalogue-'));
  const t = await demarrer({ dossier });
  let t2;
  try {
    const s = await connecter(t);
    assert.equal((await operer(t, s, 'demo-notes', 'installer')).status, 200);
    t.fin();
    appendFileSync(join(t.distribution, 'demo-notes', 'module.mjs'), '\n// modification inattendue\n');
    t2 = await demarrer({ dossier, distribution: t.distribution });
    const s2 = await connecter(t2);
    assert.equal((await ping(t2, s2)).status, 404);
    const app = await trouver(t2, s2, 'demo-notes');
    assert.equal(app.statut, 'indisponible'); assert.equal(app.motif.code, 'integrite');
    assert.ok(t2.journaux.some((m) => m.includes('demo-notes') && m.includes('non conforme')));
  } finally { t.fin(); t2?.fin(); }
});

test('profil ancien ou état illisible : valeurs par défaut, intégrées actives, rien de perdu', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-catalogue-'));
  writeFileSync(join(dossier, 'modules-catalogue.json'), '{ pas du json');
  const t = await demarrer({ dossier });
  try {
    const s = await connecter(t);
    const apps = await liste(t, s);
    assert.ok(apps.filter((a) => a.origine === 'integre').every((a) => a.statut === 'active'));
    assert.ok((await actifs(t, s)).includes('horloge'));
    assert.ok(t.journaux.some((m) => m.includes('illisible')));
  } finally { t.fin(); }
});

test('le conteneur public ne propose ni écoute d’administration ni catalogue', () => {
  const app = creerApplication({ dossierDonnees: mkdtempSync(join(tmpdir(), 'portail-public-')), racineDistribution: preparerDistribution(), role: 'public', env: {}, journal() {} });
  assert.equal(app.admin, null);
});

test('le catalogue de distribution livré est à jour', () => {
  const racine = fileURLToPath(new URL('../distribution/', import.meta.url));
  assert.equal(readFileSync(join(racine, 'catalogue.json'), 'utf8'), construireCatalogue(racine),
    'lancez node outils/empreintes-distribution.mjs --ecrire après toute modification de distribution/');
});

test('le Guide Iportail livré est proposé au départ, s’installe, puis sert son interface', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-guide-'));
  const journaux = [];
  const app = creerApplication({ dossierDonnees: dossier, env: { EXIGER_2FA: '0' }, role: 'prive', journal: (m) => journaux.push(m) });
  const t = { app, base: await ecoute(app.admin), code: /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1], dossier, fin: () => { app.admin.close(); app.admin.closeAllConnections(); } };
  try {
    const s = await connecter(t);
    const guide = await trouver(t, s, 'guide');
    assert.equal(guide.statut, 'disponible'); assert.equal(guide.origine, 'distribution'); assert.deepEqual(guide.actions, ['installer']);
    assert.ok((await trouver(t, s, 'horloge')), 'les apps actuelles sont préservées');
    const ressource = () => fetch(t.base + '/app/modules/guide/guide.js', { headers: { cookie: s.cookie } });
    assert.equal((await ressource()).status, 404, 'aucune ressource avant l’installation');
    assert.equal((await operer(t, s, 'guide', 'installer')).status, 200);
    const reponse = await ressource();
    assert.equal(reponse.status, 200);
    const code = await reponse.text();
    assert.match(code, /export function ouvrirApp/); assert.match(code, /Le catalogue d’apps/);
    assert.equal((await fetch(t.base + '/app/modules/guide/guide.js')).status, 401, 'session requise');
    assert.ok((await actifs(t, s)).includes('guide'));
  } finally { t.fin(); }
});

test('une app publique désactivée puis réactivée quitte puis rejoint /api/modules et /api/disposition', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-catalogue-'));
  ecrireCatalogueCoffre(creerCoffre({ dossier, env: {} }), dossier,
    { version: 1, rev: 2, installes: [], desactives: [], migrations: ['hp-optionnel'] });
  const t = await demarrer({ dossier });
  try {
    const s = await connecter(t);
    const publics = async () => ({ modules: (await (await fetch(t.base + '/api/modules')).json()).modules,
      actifs: (await (await fetch(t.base + '/api/disposition')).json()).modulesActifs });
    assert.ok((await publics()).modules.includes('actualites') && (await publics()).actifs.includes('actualites'));
    assert.equal((await operer(t, s, 'actualites', 'desactiver')).status, 200);
    const off = await publics();
    assert.ok(!off.modules.includes('actualites') && !off.actifs.includes('actualites'));
    assert.equal((await operer(t, s, 'actualites', 'activer')).status, 200);
    const on = await publics();
    assert.ok(on.modules.includes('actualites') && on.actifs.includes('actualites'), 'réactivation à chaud');
  } finally { t.fin(); }
});

test('installer une app exige que sa dépendance soit installée ET active', async () => {
  const t = await demarrer();
  try {
    const s = await connecter(t);
    assert.equal((await operer(t, s, 'demo-notes', 'installer')).status, 200);
    assert.equal((await operer(t, s, 'demo-notes', 'desactiver')).status, 200);
    const refus = await operer(t, s, 'demo-rapports', 'installer');
    assert.equal(refus.status, 409);
    assert.deepEqual((await refus.json()).dependances, ['demo-notes']);
    assert.equal((await trouver(t, s, 'demo-rapports')).statut, 'disponible');
    assert.ok(!(await actifs(t, s)).includes('demo-rapports'));
    assert.equal((await operer(t, s, 'demo-notes', 'activer')).status, 200);
    assert.equal((await operer(t, s, 'demo-rapports', 'installer')).status, 200);
    assert.ok((await actifs(t, s)).includes('demo-rapports'));
  } finally { t.fin(); }
});

test('un redémarrage ne charge pas une app si le serveur exclut sa dépendance', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-catalogue-'));
  const t = await demarrer({ dossier });
  let bloque, restaure;
  try {
    const s = await connecter(t);
    assert.equal((await operer(t, s, 'demo-notes', 'installer')).status, 200);
    assert.equal((await operer(t, s, 'demo-rapports', 'installer')).status, 200);
    t.fin();

    bloque = await demarrer({ dossier, distribution: t.distribution, env: { MODULES_DESACTIVES: 'demo-notes' } });
    const sb = await connecter(bloque);
    const rapports = await trouver(bloque, sb, 'demo-rapports');
    assert.equal(rapports.statut, 'indisponible');
    assert.equal(rapports.motif.code, 'dependance-inactive');
    assert.deepEqual(rapports.actions, ['desinstaller']);
    const modules = await actifs(bloque, sb);
    assert.ok(!modules.includes('demo-notes') && !modules.includes('demo-rapports'));
    bloque.fin();

    restaure = await demarrer({ dossier, distribution: t.distribution });
    const sr = await connecter(restaure);
    assert.equal((await trouver(restaure, sr, 'demo-rapports')).statut, 'active');
    assert.ok((await actifs(restaure, sr)).includes('demo-rapports'));
  } finally {
    t.fin();
    bloque?.fin();
    restaure?.fin();
    rmSync(dossier, { recursive: true, force: true });
    rmSync(t.distribution, { recursive: true, force: true });
  }
});

test('désinstaller conserve les données ; leur effacement séparé est confirmé, borné et idempotent', async () => {
  const t = await demarrer();
  const url = t.base + '/admin/api/prive/catalogue-apps/demo-notes/supprimer-donnees';
  try {
    const s = await connecter(t);
    const espace = join(t.dossier, 'modules', 'demo-notes');
    mkdirSync(espace, { recursive: true });
    const donnees = join(espace, 'reglages.json');
    const autre = join(espace, 'a-conserver.json');
    writeFileSync(donnees, '{"note":"fictive"}');
    writeFileSync(autre, '{}');
    assert.equal((await operer(t, s, 'demo-notes', 'installer')).status, 200);
    assert.equal((await post(url, { confirmer: true }, entetes(s))).status, 409);
    assert.equal((await operer(t, s, 'horloge', 'desinstaller')).status, 409);
    assert.equal((await operer(t, s, 'demo-notes', 'desinstaller')).status, 200);
    assert.equal((await ping(t, s)).status, 404);
    assert.ok(!(await actifs(t, s)).includes('demo-notes'));
    assert.equal(readFileSync(donnees, 'utf8'), '{"note":"fictive"}');
    assert.ok((await trouver(t, s, 'demo-notes')).actions.includes('supprimer-donnees'));
    assert.equal((await (await operer(t, s, 'demo-notes', 'desinstaller')).json()).inchange, true);
    assert.equal((await post(url, {}, entetes(s))).status, 400);
    assert.equal((await post(url, { confirmer: true, chemin: 'a-conserver.json' }, entetes(s))).status, 400);
    assert.equal((await post(url, { confirmer: true })).status, 401);
    assert.equal((await post(url, { confirmer: true }, { cookie: s.cookie })).status, 403);
    assert.equal((await post(url, { confirmer: true }, { ...entetes(s), origin: 'https://exemple.invalid' })).status, 403);
    assert.equal((await post(url, { confirmer: true }, entetes(s))).status, 200);
    assert.equal(existsSync(donnees), false);
    assert.equal(existsSync(autre), true);
    assert.equal((await (await post(url, { confirmer: true }, entetes(s))).json()).inchange, true);
    symlinkSync(autre, donnees);
    assert.equal((await (await post(url, { confirmer: true }, entetes(s))).json()).inchange, true);
    assert.equal(readFileSync(autre, 'utf8'), '{}');
  } finally { t.fin(); }
});

test('la fiche expose les informations de distribution sans rendre les champs facultatifs obligatoires', async () => {
  const t = await demarrer();
  try {
    const s = await connecter(t);
    const fiche = await trouver(t, s, 'demo-notes');
    assert.equal(fiche.sousTitre, 'Un carnet fictif');
    assert.deepEqual(fiche.nouveautes, ['Première version.']);
    assert.deepEqual(fiche.accesReseau, []);
    assert.deepEqual(fiche.donnees, ['Notes de démonstration']);
    assert.equal(fiche.iportailMin, '0.2.0');
    assert.ok(fiche.taille > 0);
    assert.equal(fiche.installee, false);
  } finally { t.fin(); }
});

test('installation existante : ses apps restent, une app du cœur désactivée est réactivée', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-catalogue-existant-'));
  // État enregistré par une version précédente : Actualités et Calendrier actifs, Serveur et Freebox désactivés.
  writeFileSync(join(dossier, 'modules-catalogue.json'), JSON.stringify({ version: 1, rev: 3, installes: [], desactives: ['serveur', 'freebox'], migrations: [] }));
  const t = await demarrer({ dossier });
  try {
    const s = await connecter(t);
    const par = Object.fromEntries((await liste(t, s)).map((a) => [a.id, a]));
    for (const id of ['actualites', 'calendrier', 'fichiers', 'serveur']) assert.equal(par[id].statut, 'active', id);
    assert.equal(par.freebox.statut, 'desactivee', 'un choix sur une app optionnelle est respecté');
    assert.ok((await actifs(t, s)).includes('serveur'));
    assert.equal((await operer(t, s, 'actualites', 'desactiver')).status, 200, 'Actualités n’est plus indispensable');
    assert.equal(JSON.parse(readFileSync(join(dossier, 'modules-catalogue.json'), 'utf8')).desactives.includes('serveur'), false);
  } finally { t.fin(); rmSync(dossier, { recursive: true, force: true }); }
});

test('la taille privée couvre les fichiers attribués à l’app, sans compter le code', async () => {
  const t = await demarrer();
  try {
    const chemin = '/admin/api/prive/catalogue-apps/horloge/taille-donnees';
    assert.equal((await fetch(t.base + chemin)).status, 401);
    const s = await connecter(t);
    const mesurer = () => fetch(t.base + chemin, { headers: entetes(s) });
    assert.deepEqual(await (await mesurer()).json(), { octets: null });
    const [racine] = racinesDonneesModule(t.dossier, 'horloge');
    mkdirSync(racine, { recursive: true });
    writeFileSync(join(racine, 'choix.json'), '[123]');
    const reponse = await mesurer();
    assert.equal(reponse.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await reponse.json(), { octets: 5 });
  } finally { t.fin(); }
});
