import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerJournalConnexions, decrireConnexion } from '../server/prive/journal-connexions.js';
import { creerApplication } from './serveur-fixture.mjs';
import { creerMentions } from '../server/mentions.js';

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
    date+=31*86_400_000; assert.deepEqual(journal.lire({jours:30}).lignes,[]);
    for (let i=0; i<5001; i++) { date+=6000; journal.noter('visite',infos); }
    assert.equal(journal.lire().totaux.visite,5000);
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
    assert.equal((await reponse.json()).totaux.visite,1);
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
    assert.match(JSON.stringify(lire().blocks), /30 jours et 5 000 lignes/);
    assert.doesNotMatch(JSON.stringify(lire().blocks), /pas encore été renseigné/);
    const bloc = ['p', ['Texte choisi par le propriétaire.']];
    writeFileSync(join(dossier, 'mentions-legales.json'), JSON.stringify({ confidentialite: { blocks: [bloc] } }));
    assert.deepEqual(lire().blocks[0], bloc);
    assert.match(JSON.stringify(lire().blocks.slice(1)), /adresse IP/);
    assert.deepEqual(creerMentions(dossier)().confidentialite.blocks, [bloc]);
  } finally { rmSync(dossier, { recursive: true, force: true }); }
});
