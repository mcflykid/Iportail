import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { creerJournalConnexions, decrireConnexion } from '../server/prive/journal-connexions.js';
import { creerApplication } from './serveur-fixture.mjs';
import { creerMentions } from '../server/mentions.js';
import { totpCode } from '../server/auth.js';

const req = { socket:{remoteAddress:'::ffff:127.0.0.1'}, headers:{
  'cf-connecting-ip':'2001:db8::10','cf-ipcity':'Paris','cf-ipcountry':'FR','cf-region':'Île-de-France',
  'user-agent':'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) Version/18.2 Mobile Safari/604.1',
  cookie:'marqueur-interdit', authorization:'marqueur-interdit' } };
const confiance = { proxyFiable:true, autorises:new Set(['127.0.0.1']) };
test('Le journal extrait les champs utiles et réserve la géographie au tunnel autorisé', () => {
  const direct = decrireConnexion(req,{});
  assert.equal(direct.ip,'127.0.0.1'); assert.equal(direct.origine,'local'); assert.equal(direct.ville,'');
  const infos = decrireConnexion(req,confiance);
  assert.deepEqual(infos,{ip:'2001:db8::10',appareil:'iPhone',navigateur:'Safari 18',systeme:'iOS 18',origine:'tunnel',ville:'Paris',region:'Île-de-France',pays:'FR'});
  assert.equal(decrireConnexion({...req,headers:{...req.headers,'cf-connecting-ip':'invalide'}},confiance).pays,'');
  const bureau = decrireConnexion({...req,headers:{...req.headers,'cf-ipcity':'N%C3%AEmes','user-agent':'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Version/27.0 Safari/605.1'}},confiance);
  assert.equal(bureau.appareil, 'Mac ou iPad');
  assert.equal(bureau.systeme, 'macOS ou iPadOS');
  assert.equal(bureau.ville, 'Nîmes');
  assert.equal(decrireConnexion({...req,headers:{...req.headers,'cf-ipcity':Buffer.from('Mérignac').toString('latin1')}},confiance).ville,'Mérignac');
});
test('Journal persistant, recherche, total, pagination, expiration et droits du fichier', () => {
  const dir = mkdtempSync(join(tmpdir(),'journal-reprise-')), f=join(dir,'journal.sqlite');
  let date=Date.now(), journal=creerJournalConnexions(f,{horloge:()=>date});
  try {
    const infos=decrireConnexion(req,confiance);
    journal.noter('visite',infos); journal.noter('visite',infos);
    for(let i=0;i<54;i++){date+=6000; journal.noter('refus',infos);}
    const p=journal.lire({recherche:'Paris'}); assert.equal(p.lignes.length,50); assert.equal(p.suite,true);
    assert.deepEqual(p.totaux,{refus:54,visite:2});
    assert.equal(journal.lire({avant:p.lignes.at(-1).id}).lignes.length,5);
    assert.equal(journal.lire({type:'visite'}).lignes[0].nombre,2);
    assert.doesNotMatch(JSON.stringify(p),/marqueur-interdit|Mozilla/);
    journal.fermer(); journal=creerJournalConnexions(f,{horloge:()=>date});
    assert.equal(journal.lire({recherche:'un autre lieu'}).lignes.length,0);
    assert.equal(journal.lire().totaux.refus,54); assert.equal(statSync(f).mode & 0o777,0o600);
    date+=7*86_400_000+1; assert.deepEqual(journal.lire().lignes,[]);
    // Plus de plafond de 5 000 lignes : chaque visite reste comptée pendant 7 jours.
    for (let i=0; i<5001; i++) { date+=6000; journal.noter('visite',infos); }
    assert.equal(journal.lire().totaux.visite,5001);
  } finally {journal.fermer();rmSync(dir,{recursive:true,force:true});}
});
test('Le journal resserre aussi les droits d’une base déjà présente', () => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-droits-')), f = join(dir, 'journal.sqlite');
  writeFileSync(f, ''); chmodSync(f, 0o644);
  const journal = creerJournalConnexions(f);
  try {
    journal.lire();
    assert.equal(statSync(f).mode & 0o777, 0o600);
  } finally { journal.fermer(); rmSync(dir, { recursive: true, force: true }); }
});
test('Le filtre du Journal retrouve les lieux accentués avec ou sans accents', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'journal-lieux-'));
  const journal = creerJournalConnexions(join(dossier, 'journal.sqlite'));
  try {
    const contexte = decrireConnexion(req, confiance);
    journal.noter('visite', { ...contexte, ville: 'Évry' });
    journal.noter('visite', { ...contexte, ville: 'Lyon', region: 'Auvergne-Rhône-Alpes' });
    for (const recherche of ['Île-de-France', 'ile-de-france', 'ÉVRY', 'evry']) {
      const resultat = journal.lire({ recherche });
      assert.deepEqual(resultat.lignes.map(ligne => ligne.ville), ['Évry'], recherche);
      assert.deepEqual(resultat.totaux, { visite: 1 });
    }
  } finally {
    journal.fermer();
    rmSync(dossier, { recursive: true, force: true });
  }
});
test('Journal privé inaccessible au visiteur et au mode essai, lisible avec une vraie session', async () => {
  const dir=mkdtempSync(join(tmpdir(),'journal-http-'));
  const app=creerApplication({dossierDonnees:dir,role:'tout',env:{AUTH_DESACTIVEE:'1'},journal(){}});
  const route='/admin/api/prive/journal-connexions';
  try {
    for(const serveur of [app.admin,app.publique]) await new Promise(r=>serveur.listen(0,'127.0.0.1',r));
    const origine=s=>'http://127.0.0.1:'+s.address().port;
    assert.equal((await fetch(origine(app.publique)+route)).status,404);
    assert.equal((await fetch(origine(app.admin)+route)).status,401);
    await fetch(origine(app.publique)+'/');
    const nouvelle=app.auth.creerSession(), headers={cookie:app.auth.nomCookie+'='+nouvelle.jeton};
    const reponse=await fetch(origine(app.admin)+route,{headers});
    assert.equal(reponse.status,200);assert.match(reponse.headers.get('cache-control'),/no-store/);
    const vue = await reponse.json();
    assert.equal(vue.totaux.visite, 1);
    assert.equal(vue.lignes[0].methode, '');
    await fetch(origine(app.admin) + '/');
    const local = await fetch(origine(app.admin) + route + '?limite=1', { headers }).then(r => r.json());
    assert.equal(local.lignes.length, 1);
    assert.equal(local.lignes[0].methode, 'local');
    assert.equal(local.suite, true);
    assert.equal((await fetch(origine(app.admin) + route + '?limite=51', { headers })).status, 400);
    assert.equal((await fetch(origine(app.admin)+route+'?jours=0',{headers})).status,400);
    app.auth.fermer(nouvelle.jeton); assert.equal((await fetch(origine(app.admin)+route,{headers})).status,401);
  } finally {
    for(const s of [app.admin,app.publique]) {s.closeAllConnections();await new Promise(r=>s.close(r));}
    rmSync(dir,{recursive:true,force:true});
  }
});

test('Déconnexion sur un portail local ouvert : visiteur après rechargement et reprise locale explicite', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'session-locale-'));
  const app = creerApplication({dossierDonnees:dossier, role:'prive', env:{AUTH_DESACTIVEE:'1'}, journal(){}});
  try {
    await new Promise(resolve=>app.admin.listen(0,'127.0.0.1',resolve));
    const origine = 'http://127.0.0.1:' + app.admin.address().port;
    const etat = cookie => fetch(origine+'/admin/api/etat', {headers:{cookie}}).then(r=>r.json());
    const post = (route, cookie, csrf) => fetch(origine+'/admin/api/'+route, {method:'POST',
      headers:{'Content-Type':'application/json',origin:origine,cookie,'X-CSRF':csrf},body:'{}'});
    const session = app.auth.creerSession();
    const cookie = app.auth.nomCookie+'='+session.jeton;
    const avant = await etat(cookie);
    assert.notEqual(avant.csrf,'essai');
    const sortie = await post('deconnexion',cookie,avant.csrf);
    assert.equal(sortie.status,200);
    assert.equal(app.auth.session({headers:{cookie}}),null);
    const choix = sortie.headers.getSetCookie().find(v=>v.startsWith('nexus_visiteur_local=')).split(';')[0];
    assert.equal((await etat(choix)).connecte,false);
    assert.equal((await etat(choix)).repriseLocale,true);
    assert.equal((await fetch(origine+'/admin/api/disposition',{headers:{cookie:choix}})).status,401);
    assert.equal((await fetch(origine+'/admin/api/reprendre-local',{method:'POST',headers:{cookie:choix,origin:'https://ailleurs.example'}})).status,403);
    const reprise = await post('reprendre-local',choix,'');
    assert.equal(reprise.status,200);
    assert.match(reprise.headers.get('set-cookie'),/Max-Age=0/);
    assert.equal((await etat('')).csrf,'essai');
    assert.equal((await fetch(origine+'/admin/api/prive/journal-connexions')).status,401);
  } finally {
    app.admin.closeAllConnections();
    await new Promise(resolve=>app.admin.close(resolve));
    rmSync(dossier,{recursive:true,force:true});
  }
});

test('La notice publique du journal préserve le texte du propriétaire et suit le rôle du serveur', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'mentions-journal-'));
  try {
    const lire = () => creerMentions(dossier, { journalActif: true })().confidentialite;
    assert.match(JSON.stringify(lire().blocks), /conserve 7 jours/);
    assert.doesNotMatch(JSON.stringify(lire().blocks), /pas encore été renseigné/);
    const bloc = ['p', ['Texte choisi par le propriétaire.']];
    writeFileSync(join(dossier, 'mentions-legales.json'), JSON.stringify({ confidentialite: { blocks: [bloc] } }));
    assert.deepEqual(lire().blocks[0], bloc);
    assert.match(JSON.stringify(lire().blocks.slice(1)), /adresse IP/);
    assert.deepEqual(creerMentions(dossier)().confidentialite.blocks, [bloc]);
  } finally { rmSync(dossier, { recursive: true, force: true }); }
});

test('Le bilan est indépendant des filtres et distingue les adresses des tentatives limitées', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'journal-bilan-'));
  const jour = 86_400_000;
  const maintenant = Date.UTC(2026, 10, 30, 12);
  let date = maintenant - 8 * jour;
  const journal = creerJournalConnexions(join(dossier, 'journal.sqlite'), { horloge: () => date });
  const contexte = decrireConnexion(req, confiance);
  try {
    journal.noter('connexion', contexte, '', '', 'mot-de-passe');
    date = maintenant - 2 * jour;
    journal.noter('connexion', contexte, '', '', 'double');
    date = maintenant - 6000;
    journal.noter('refus', contexte, '', '', 'double');
    journal.noter('refus', contexte, '', '', 'double');
    journal.noter('blocage', contexte);
    journal.noter('blocage', contexte);
    journal.noter('blocage', { ...contexte, ip: '192.0.2.15' });
    date = maintenant;
    const vue = journal.lire({ type: 'connexion', recherche: 'sans résultat', limite: 2 });
    assert.deepEqual(vue.lignes, []);
    assert.deepEqual(vue.bilan, {
      heures24: { connexions: 0, refus: 2, limitations: 3, adressesLimitees: 2 },
      jours7: { connexions: 1, refus: 2, limitations: 3, adressesLimitees: 2 },
      derniereConnexion: maintenant - 2 * jour,
    });
    const premiere = journal.lire({ limite: 2 });
    assert.equal(premiere.lignes.length, 2);
    assert.equal(premiere.suite, true);
    const seconde = journal.lire({ limite: 2, avant: premiere.lignes.at(-1).id });
    assert.equal(seconde.lignes.length, 2);
    assert.equal(seconde.suite, false);
    assert.equal(seconde.lignes.find(ligne => ligne.evenement === 'connexion').methode, 'double');
  } finally { journal.fermer(); rmSync(dossier, { recursive: true, force: true }); }
});

test('Le Journal ouvre et conserve une base historique sans méthode de connexion', () => {
  const dossier = mkdtempSync(join(tmpdir(), 'journal-migration-'));
  const fichier = join(dossier, 'journal.sqlite');
  const date = Date.now();
  const base = new DatabaseSync(fichier);
  base.exec(`CREATE TABLE connexions (
    id INTEGER PRIMARY KEY, date INTEGER NOT NULL, evenement TEXT NOT NULL, ip TEXT NOT NULL,
    appareil TEXT NOT NULL, navigateur TEXT NOT NULL, systeme TEXT NOT NULL, origine TEXT NOT NULL,
    pays TEXT NOT NULL, ville TEXT NOT NULL, region TEXT NOT NULL, compte TEXT NOT NULL, entree TEXT NOT NULL, nombre INTEGER NOT NULL) STRICT`);
  base.prepare("INSERT INTO connexions VALUES (1, ?, 'connexion', '192.0.2.14', '', '', '', 'direct', '', '', '', '', '', 1)").run(date);
  base.close();
  for (let i = 0; i < 2; i++) {
    const journal = creerJournalConnexions(fichier);
    try {
      const [ligne] = journal.lire().lignes;
      assert.equal(ligne.id, 1);
      assert.equal(ligne.date, date);
      assert.equal(ligne.methode, '');
    } finally { journal.fermer(); }
  }
  rmSync(dossier, { recursive: true, force: true });
});

test('La provenance du tunnel autorisé est prioritaire et les données brutes sont bornées', () => {
  const contexte = decrireConnexion({ ...req, headers: {
    ...req.headers, 'cf-connecting-ip': '192.168.10.8', 'cf-ipcity': '<img src=x>',
    'cf-region': 'a'.repeat(241), 'user-agent': 'a'.repeat(768) + 'Firefox/123',
  } }, confiance);
  assert.equal(contexte.origine, 'tunnel');
  assert.equal(contexte.ville, '');
  assert.equal(contexte.region, '');
  assert.equal(contexte.navigateur, 'Inconnu');
  const zone = decrireConnexion({ socket: { remoteAddress: 'fe80::1%marqueur-fictif' }, headers: {} });
  assert.equal(zone.ip, 'fe80::1');
  assert.equal(zone.origine, 'local');
});

test('Le rôle public seul ne crée pas de journal même après une visite', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'journal-public-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: {}, journal() {} });
  try {
    await new Promise(resolve => app.publique.listen(0, '127.0.0.1', resolve));
    const origine = 'http://127.0.0.1:' + app.publique.address().port;
    assert.equal((await fetch(origine + '/')).status, 200);
    assert.equal((await fetch(origine + '/admin/api/prive/journal-connexions')).status, 404);
    assert.equal((await fetch(origine + '/admin/app/journal-connexions.js')).status, 404);
    assert.equal(existsSync(join(dossier, 'journal-connexions.sqlite')), false);
  } finally {
    app.publique.closeAllConnections();
    await new Promise(resolve => app.publique.close(resolve));
    rmSync(dossier, { recursive: true, force: true });
  }
});

test('Le serveur journalise la méthode de connexion configurée sans garder les identifiants saisis ni les secrets', async () => {
  for (const exiger2fa of ['0', '1']) {
    const dossier = mkdtempSync(join(tmpdir(), 'journal-methodes-'));
    let code;
    const app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: { EXIGER_2FA: exiger2fa },
      journal(message) { code ??= /: ([A-Z0-9]{4}-[A-Z0-9]{4})$/.exec(message)?.[1]; } });
    try {
      await new Promise(resolve => app.admin.listen(0, '127.0.0.1', resolve));
      const origine = 'http://127.0.0.1:' + app.admin.address().port;
      const motDePasse = 'mot-de-passe-fictif-pour-ce-test';
      const utilisateur = 'administrateur-fictif';
      assert.ok(code);
      const installation = await app.auth.installer(code, motDePasse, utilisateur);
      assert.equal(installation.ok, true);
      let code2fa;
      if (exiger2fa === '1') {
        const pas = Math.floor(Date.now() / 30_000);
        assert.equal((await app.auth.confirmerInstallation(code, totpCode(installation.totp.secret, pas))).ok, true);
        code2fa = totpCode(installation.totp.secret, pas + 1);
      }
      const connexion = corps => fetch(origine + '/admin/api/connexion', { method: 'POST',
        headers: { origin: origine, 'Content-Type': 'application/json' }, body: JSON.stringify(corps) });
      assert.equal((await connexion({ utilisateur: 'identifiant-inconnu-fictif', motDePasse: 'invalide-fictif' })).status, 401);
      const reponse = await connexion({ utilisateur, motDePasse, code2fa });
      assert.equal(reponse.status, 200);
      const { csrf } = await reponse.json();
      const cookie = reponse.headers.getSetCookie()[0].split(';')[0];
      const vue = await fetch(origine + '/admin/api/prive/journal-connexions', { headers: { cookie } }).then(r => r.json());
      const methode = exiger2fa === '1' ? 'double' : 'mot-de-passe';
      assert.ok(Number.isFinite(vue.sessionDepuis), 'la session courante est datée');
      assert.deepEqual(vue.lignes.map(ligne => [ligne.evenement, ligne.methode, ligne.compte]),
        [['connexion', methode, utilisateur], ['refus', methode, '']]);
      const donnees = JSON.stringify(vue);
      for (const secret of [code, motDePasse, 'identifiant-inconnu-fictif', cookie.split('=')[1], csrf])
        assert.equal(donnees.includes(secret), false);
    } finally {
      app.admin.closeAllConnections();
      await new Promise(resolve => app.admin.close(resolve));
      rmSync(dossier, { recursive: true, force: true });
    }
  }
});

test('Les lignes expirées sont purgées au redémarrage puis sans consultation du Journal', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'journal-entretien-'));
  const fichier = join(dossier, 'journal.sqlite');
  const jour = 86_400_000;
  let date = Date.now() - 31 * jour;
  let journal = creerJournalConnexions(fichier, { horloge: () => date });
  const contexte = decrireConnexion(req, confiance);
  journal.noter('visite', contexte);
  journal.fermer();
  date += 31 * jour;
  journal = creerJournalConnexions(fichier, { horloge: () => date, intervallePurge: 20 });
  const lecture = new DatabaseSync(fichier, { readOnly: true });
  const compter = () => lecture.prepare('SELECT count(*) AS nombre FROM connexions').get().nombre;
  try {
    assert.equal(compter(), 0, 'purge au démarrage');
    journal.noter('visite', contexte);
    assert.equal(journal.lire().lignes.length, 1);
    date += 31 * jour;
    await delay(80);
    assert.equal(compter(), 0, 'purge pendant l’inactivité');
  } finally {
    lecture.close();
    journal.fermer();
    rmSync(dossier, { recursive: true, force: true });
  }
});
