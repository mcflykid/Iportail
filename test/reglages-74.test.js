import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { creerApplication } from './serveur-fixture.mjs';
import { totpCode } from '../server/auth.js';
import { choisirOuvertureApps, lireOuvertureApps } from '../web/public/fenetres.js';
import { demanderConnexion, lireCsrf, setCsrf } from '../web/public/connexion.js';
import { ouvrirReglagesVisiteur, reglagesVisiteur } from '../web/public/reglages-visiteur.js';

const COMPTE = { utilisateur: 'administrateur-test', motDePasse: 'mot-de-passe-fictif-74' };
const MODULES = [
  '/admin/app/fenetre-reglages.js', '/admin/app/editeur.js', '/admin/app/composants-ios.js',
  '/admin/app/apps-modele.js', '/admin/app/admin.js',
  ...['editeur-fond.js', 'editeur-formats.js', 'editeur-galerie.js', 'editeur-glisser.js', 'editeur-pages.js',
    'editeur-placement.js', 'editeur-widgets.js', 'reglages-acces-services.js', 'reglages-activite.js',
    'reglages-affichage.js', 'reglages-commandes.js', 'reglages-general.js', 'reglages-apparence.css',
    'reglages-navigation.css', 'reglages-notifications-services.css'].map(nom => '/admin/app/' + nom),
];
const ROUTES = ['/admin/api/disposition', '/admin/api/prive/informations', '/admin/api/prive/boutique/liste'];

async function demarrer(t, env = {}, avecFichiers = false) {
  const temporaire = await realpath(await mkdtemp(join(tmpdir(), 'portail-reglages-')));
  const dossierDonnees = avecFichiers ? join(temporaire, 'donnees') : temporaire;
  if (avecFichiers) {
    const racine = join(temporaire, 'partage-fictif');
    await mkdir(racine);
    await writeFile(join(racine, 'note.txt'), 'Fichier fictif');
    env = { ...env, FICHIERS_RACINE: racine };
  }
  let code;
  const app = creerApplication({ dossierDonnees, env: { EXIGER_2FA: '0', COOKIE_SECURE: '1', ...env },
    ...(avecFichiers && { modulesActifs: ['fichiers'] }),
    journal: (message) => { code ??= /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(message)?.[1]; } });
  t.after(async () => {
    await app.supervision.arreter();
    await rm(temporaire, { recursive: true, force: true });
  });
  const admin = (url, options) => requete(app.admin, url, options);
  const publique = (url, options) => requete(app.publique, url, options);
  const post = (chemin, corps, headers) => admin(chemin, { method: 'POST', headers, corps });
  const installer = () => post('/admin/api/installer', { ...COMPTE, code, confirmationMotDePasse: COMPTE.motDePasse });
  const confirmerInstallation = (codeTotp) => post('/admin/api/installer/confirmer', { code, codeTotp });
  const centre = () => app.supervision.lireCentre().entrees;
  return { admin, publique, post, installer, confirmerInstallation, centre };
}

// Exerce le vrai routeur et le lecteur JSON sans ouvrir de port.
function requete(serveur, url, { method = 'GET', headers = {}, corps, adresse = '127.0.0.1' } = {}) {
  const req = Object.assign(Readable.from(corps === undefined ? [] : [Buffer.from(JSON.stringify(corps))]), {
    url, method, socket: { remoteAddress: adresse, encrypted: true },
    headers: Object.fromEntries(new Headers({ host: 'localhost', origin: 'https://localhost',
      ...(corps === undefined ? {} : { 'content-type': 'application/json' }), ...headers })),
  });
  return new Promise((resolve, reject) => {
    const enTetes = new Headers();
    const res = {
      setHeader(nom, valeur) {
        enTetes.delete(nom);
        for (const element of [].concat(valeur)) enTetes.append(nom, element);
      },
      writeHead(statut, extra) {
        this.statut = statut;
        for (const [nom, valeur] of Object.entries(extra ?? {})) this.setHeader(nom, valeur);
      },
      end(octets) {
        this.writableEnded = true;
        resolve(new Response(method === 'HEAD' || this.statut === 304 ? null : octets, { status: this.statut, headers: enTetes }));
      },
    };
    serveur.listeners('request')[0](req, res).catch(reject);
  });
}

test('Réglages visiteurs et Informations sont servis en lecture seule, les modules et données de gestion exigent une session', async (t) => {
  const { admin, publique } = await demarrer(t);
  for (const chemin of [...MODULES, ...ROUTES]) {
    assert.equal((await admin(chemin)).status, 401, chemin);
    assert.equal((await publique(chemin)).status, 404, chemin);
  }
  assert.equal((await admin('/admin/app/fenetre-reglages.js', { method: 'HEAD' })).status, 401);
  for (const base of [admin, publique]) {
    const module = await base('/app/reglages-visiteur.js');
    assert.equal(module.status, 200);
    assert.match(module.headers.get('content-security-policy'), /style-src 'self'/);
    const r = await base('/api/mentions-legales');
    const d = await r.json();
    assert.ok(d.confidentialite && d.conditions && d.cookies);
    assert.deepEqual(d.credits.map(credit => credit.titre), [
      'Polices DejaVu', 'Icônes et marques', 'Atelier 3D', 'Apple TV et PlayStation', 'Vidéo et disques',
      'Outils de développement', 'Références d’interface',
    ]);
    assert.match(d.licencePolices, /Bitstream Vera Fonts Copyright/);
    assert.equal((await base('/api/mentions-legales', { method: 'POST' })).status, 405);
    assert.equal((await base('/app/apps-modele.js')).status, 404);
    const vue = await (await base('/api/disposition')).json();
    assert.ok(vue.pages.every((page) => !page.prive && !page.elements.some((e) => e.type === 'systeme' && e.id === 'fichiers')));
  }
  const etat = await (await admin('/admin/api/etat')).json();
  assert.equal(etat.connecte, false);
  assert.equal(etat.csrf, null);
  assert.equal(etat.nomAdministrateur, undefined);
  assert.equal((await publique('/admin/api/connexion', { method: 'POST' })).status, 405);
});

test('la connexion ouvre les modules et la déconnexion contrôlée par CSRF rétablit les refus du mode visiteur', async (t) => {
  const { admin, publique, post, installer } = await demarrer(t);
  const installation = await admin('/admin/');
  assert.match(await installation.text(), /installation\.js/);
  assert.equal((await admin('/admin/app/installation.js')).status, 200);
  assert.equal((await installer()).status, 200);
  assert.equal((await admin('/admin/app/installation.js')).status, 401);
  assert.equal((await admin('/admin/')).headers.get('location'), '/');

  assert.equal((await post('/admin/api/connexion', COMPTE, { origin: 'https://ailleurs.example' })).status, 403);
  const r = await post('/admin/api/connexion', COMPTE);
  assert.equal(r.status, 200);
  const sc = r.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/);
  assert.match(sc, /SameSite=Strict/);
  assert.match(sc, /Secure/);
  const cookie = sc.split(';')[0], { csrf } = await r.json();
  const lire = (chemin, headers) => admin(chemin, { headers: { cookie, ...headers } });
  assert.equal((await (await lire('/admin/api/etat')).json()).nomAdministrateur, COMPTE.utilisateur);
  for (const chemin of MODULES) {
    const r = await lire(chemin);
    assert.equal(r.status, 200, chemin);
    assert.match(r.headers.get('cache-control'), /no-store/);
    assert.equal((await publique(chemin, { headers: { cookie } })).status, 404);
  }
  const prive = await (await lire('/admin/api/disposition')).json();
  assert.ok(prive.pages.some((p) => p.prive));
  assert.equal((await lire('/admin/api/prive/boutique/liste')).status, 200);
  assert.equal((await post('/admin/api/deconnexion', {}, { cookie })).status, 403);
  assert.equal((await post('/admin/api/deconnexion', {}, { cookie, 'X-CSRF': csrf, origin: 'https://ailleurs.example' })).status, 403);
  const fermer = await post('/admin/api/deconnexion', {}, { cookie, 'X-CSRF': csrf });
  assert.equal(fermer.status, 200);
  assert.match(fermer.headers.get('set-cookie'), /Max-Age=0/);
  const etat = await (await lire('/admin/api/etat')).json();
  assert.equal(etat.connecte, false);
  assert.equal(etat.nomAdministrateur, undefined);
  for (const chemin of [...MODULES, ...ROUTES]) assert.equal((await lire(chemin)).status, 401, chemin);
});

test('un mauvais code reçoit un message générique et le limiteur d’essais reste actif', async (t) => {
  const { post, installer } = await demarrer(t);
  assert.equal((await installer()).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await post('/admin/api/connexion', i % 2 ? { ...COMPTE, utilisateur: 'inconnu' } : { ...COMPTE, motDePasse: 'incorrect' });
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), { erreur: 'Identifiants incorrects.' });
    assert.equal(r.headers.has('set-cookie'), false);
  }
  const bloque = await post('/admin/api/connexion', COMPTE);
  assert.equal(bloque.status, 429);
  assert.ok(Number(bloque.headers.get('retry-after')) > 0);
  assert.equal(bloque.headers.has('set-cookie'), false);
});

test('la première installation conserve la confirmation TOTP et la connexion exige le second facteur', async (t) => {
  const { admin, post, installer, confirmerInstallation } = await demarrer(t, { EXIGER_2FA: '1' });
  const r = await installer();
  assert.equal(r.status, 200);
  const pas = Math.floor(Date.now() / 30_000);
  const { totp } = await r.json();
  assert.equal((await admin('/admin/app/installation.js')).status, 200, 'installation en attente du second facteur');
  assert.equal((await post('/admin/api/connexion', COMPTE)).status, 401);
  const confirmer = await confirmerInstallation(totpCode(totp.secret, pas));
  assert.equal(confirmer.status, 200);
  assert.equal((await post('/admin/api/connexion', COMPTE)).status, 401);
  assert.equal((await post('/admin/api/connexion', { ...COMPTE, code2fa: totpCode(totp.secret, pas + 1) })).status, 200);
});

test('l’atelier reste utilisable en essai local, avec ses restrictions existantes', async (t) => {
  const { admin, publique } = await demarrer(t, { COOKIE_SECURE: '0', DEV: '1', AUTH_DESACTIVEE: '1' });
  const atelier = '/admin/app/atelier.html';
  assert.equal((await admin(atelier)).status, 200);
  assert.equal((await admin('/admin/app/fenetre-reglages.js')).status, 200);
  assert.equal((await admin(atelier, { headers: { 'cf-ray': 'fictif' } })).status, 404);
  assert.equal((await admin('/admin/app/fenetre-reglages.js', { adresse: '203.0.113.8' })).status, 401);
  assert.equal((await publique(atelier)).status, 404);
});

class Noeud extends EventTarget {
  constructor(balise) {
    super();
    this.balise = balise;
    this.attributs = {};
    this.dataset = {};
    this.enfants = [];
    this.texte = '';
    const classes = new Set();
    this.classList = {
      add: (nom) => classes.add(nom),
      toggle(nom, actif) { if (actif) classes.add(nom); else classes.delete(nom); },
      contains: (nom) => classes.has(nom),
    };
    this.style = { setProperty() {} };
  }
  hasAttribute(nom) { return Object.hasOwn(this.attributs, nom); }
  removeAttribute(nom) { delete this.attributs[nom]; }
  setAttribute(nom, valeur) {
    this.attributs[nom] = valeur;
    if (nom === 'id') this.id = valeur;
    if (nom === 'data-destination') this.dataset.destination = valeur;
  }
  append(...enfants) { this.enfants.push(...enfants); }
  prepend(...enfants) { this.enfants.unshift(...enfants); }
  replaceChildren(...enfants) { this.enfants = enfants; }
  set textContent(texte) { this.texte = texte; this.enfants = []; }
  get textContent() { return this.texte + this.enfants.map((n) => typeof n === 'string' ? n : n.textContent).join(' '); }
  trouver(predicate) {
    if (predicate(this)) return this;
    for (const n of this.enfants) {
      const resultat = n.trouver?.(predicate);
      if (resultat) return resultat;
    }
  }
  querySelector(selecteur) {
    return this.trouver((n) => selecteur.startsWith('.')
      ? n.className === selecteur.slice(1)
      : n.dataset.destination === selecteur.match(/^\[data-destination="(.+)"\]$/)?.[1]) ?? null;
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; }
  contains(n) { return Boolean(this.trouver((enfant) => enfant === n)); }
  animate(images) { this.images = images; return { finished: Promise.resolve(), cancel() {} }; }
  focus() {}
  showModal() { this.open = true; }
  close(valeur = '') { this.open = false; this.returnValue = valeur; this.dispatchEvent(new Event('close')); }
  remove() {}
}

function simulerDocument(t, localStorage) {
  const corps = new Noeud('body'), connexion = new Noeud('div');
  for (const [cle, valeur] of Object.entries({
    document: { body: corps, documentElement: { clientWidth: 1080 }, querySelector: () => null, createElement: (balise) => new Noeud(balise), createElementNS: (_, balise) => new Noeud(balise), getElementById: () => connexion },
    localStorage, innerWidth: 1080, innerHeight: 1920, matchMedia: () => ({ matches: false }),
    addEventListener() {},
    removeEventListener() {},
  })) {
    const ancien = Object.getOwnPropertyDescriptor(globalThis, cle);
    Object.defineProperty(globalThis, cle, { configurable: true, value: valeur });
    t.after(() => ancien ? Object.defineProperty(globalThis, cle, ancien) : Reflect.deleteProperty(globalThis, cle));
  }
  return connexion;
}

test('le mode visiteur ouvre les Réglages et la Boutique sans charger de données privées', async (t) => {
  const ecritures = [];
  simulerDocument(t, {
    getItem: () => '{"accessibilite": {"animations": "invalide"}}',
    setItem: (cle, valeur) => ecritures.push([cle, JSON.parse(valeur)]),
  });
  const appels = [];
  const documentLegal = { title: 'Politique de confidentialité', date: '24 novembre 2026',
    blocks: [['h2', ['Vos données']], ['p', ['<script>Texte littéral</script> ',
      { text: 'Site', href: 'https://example.test/' }, { text: 'Contact', href: 'mailto:contact@example.test' },
      { text: 'Refusé', href: 'javascript:alert(1)' }, { text: 'HTTP', href: 'http://example.test/' }]]] };
  t.mock.method(globalThis, 'fetch', async (url) => {
    appels.push(url);
    return Response.json({ confidentialite: documentLegal, conditions: documentLegal, cookies: documentLegal,
      credits: [{ titre: 'Polices DejaVu', texte: 'Conditions de redistribution' }], licencePolices: 'Licence de test' });
  });
  let changements = 0;
  const options = {
    connecter: async () => () => {},
    lireReglages: () => reglagesVisiteur({ apparence: 'automatique', accessibilite: {} }),
    actualiser: () => { changements++; },
  };
  const fenetre = ouvrirReglagesVisiteur(options);
  const cliquer = (id) => fenetre.trouver((n) => n.dataset.destination === id).dispatchEvent(new Event('click'));
  const retour = (parent) => fenetre.trouver((n) => n.attributs['aria-label'] === 'Retour à ' + parent).dispatchEvent(new Event('click'));
  assert.equal(fenetre.open, true);
  assert.match(fenetre.textContent, /Visiteur.*Général.*Accessibilité.*Apparence/);
  assert.doesNotMatch(fenetre.textContent, /Conteneurs|Notifications|Pages privées/);
  assert.deepEqual(appels, []);
  cliquer('apparence');
  fenetre.trouver((n) => n.attributs.value === 'sombre').dispatchEvent(new Event('change'));
  assert.equal(changements, 1);
  assert.equal(options.lireReglages().apparence, 'sombre');
  assert.deepEqual(ecritures, [['nexus-reglages-visiteur', { apparence: 'sombre', accessibilite: {} }]]);
  assert.deepEqual(appels, []);
  cliquer('general'); cliquer('informations'); cliquer('mentions');
  await new Promise(setImmediate);
  assert.match(fenetre.textContent, /Confidentialité.*Conditions.*Cookies.*Licences et crédits/);
  assert.doesNotMatch(fenetre.textContent, /Texte littéral/);
  assert.equal(fenetre.querySelector('.informations-panneau').trouver((n) => n.attributs['aria-pressed']), undefined);
  cliquer('confidentialite');
  assert.match(fenetre.textContent, /Politique de confidentialité.*24 novembre 2026.*Vos données.*<script>Texte littéral<\/script>.*©/);
  assert.equal(fenetre.trouver((n) => n.balise === 'script'), undefined);
  for (const [libelle, href] of [['Site', 'https://example.test/'], ['Contact', 'mailto:contact@example.test']]) {
    const lien = fenetre.trouver((n) => n.balise === 'a' && n.textContent === libelle);
    assert.deepEqual(lien.attributs, { href, rel: 'noopener noreferrer', target: '_blank' });
  }
  assert.equal(fenetre.trouver((n) => n.balise === 'a' && /^(Refusé|HTTP)$/.test(n.textContent)), undefined);
  retour('Mentions légales');
  cliquer('credits');
  assert.match(fenetre.textContent, /Polices DejaVu.*Lire le texte des licences/);
  assert.equal(fenetre.trouver((n) => n.balise === 'details'), undefined);
  cliquer('licence');
  assert.equal(fenetre.trouver((n) => n.balise === 'pre').textContent, 'Licence de test');
  retour('Crédits');
  retour('Mentions légales');
  assert.deepEqual(appels, ['/api/mentions-legales']);
  fenetre.close();

  assert.deepEqual(appels, ['/api/mentions-legales']);
});

test('#928 : les notices expliquent l’alerte et les données du repère d’un nouveau navigateur', async (t) => {
  const { publique, post, installer, centre } = await demarrer(t);
  assert.equal((await installer()).status, 200);
  const connexion = await post('/admin/api/connexion', COMPTE);
  assert.equal(connexion.status, 200);
  assert.ok(connexion.headers.getSetCookie().some(entete => entete.startsWith('iportail_repere=')));
  assert.ok(centre().some(entree => entree.type === 'connexion-nouvel-appareil'));

  const reponse = await publique('/api/mentions-legales');
  assert.equal(reponse.status, 200);
  const { cookies, confidentialite } = await reponse.json();
  const indice = cookies.blocks.findIndex(([balise, [texte]]) => balise === 'h2' && texte === 'iportail_repere');
  assert.ok(indice >= 0);
  const description = cookies.blocks[indice + 1][1].join('');
  assert.match(description, /événements de sécurité déjà vus/);
  assert.match(description, /connexion réussie/);
  assert.match(description, /alerte de sécurité.*nouveau navigateur/);
  assert.match(JSON.stringify(confidentialite.blocks), /empreinte du repère.*date du dernier passage/);
});

test('#928 : les quatre pages par défaut s’ouvrent et documentent les cookies émis par le serveur', async (t) => {
  const { publique, post, installer } = await demarrer(t, {}, true);
  const publications = await publique('/api/mentions-legales');
  assert.equal(publications.status, 200);
  assert.deepEqual(publications.headers.getSetCookie(), []);
  const mentions = await publications.json();
  simulerDocument(t);
  t.mock.method(globalThis, 'fetch', async () => Response.json(mentions));
  const { contenuInformations } = await import('../web/public/informations.js?mentions-928');
  const panneau = contenuInformations('mentions');
  await new Promise(setImmediate);
  for (const [id, titre, extrait] of [
    ['confidentialite', 'Politique de confidentialité', 'Coffre et transfert'],
    ['conditions', 'Conditions d’utilisation', 'GNU AGPL'],
    ['cookies', 'Cookies', 'SameSite=Strict'],
    ['credits', 'Licences et crédits', 'Agora'],
  ]) {
    panneau.querySelector(`[data-destination="${id}"]`).dispatchEvent(new Event('click'));
    assert.equal(panneau.trouver(n => n.balise === 'h1').textContent, titre);
    assert.ok(panneau.textContent.includes('10 décembre 2026'), id);
    assert.ok(panneau.textContent.includes(extrait), id);
    assert.equal(panneau.trouver(n => n.balise === 'script'), undefined);
    panneau.trouver(n => n.attributs['aria-label'] === 'Retour à Mentions légales').dispatchEvent(new Event('click'));
  }

  async function ouvrirPartageProtege({ post, publique }, entetes) {
    const motDePasse = 'partage-fictif-928';
    const partager = await post('/admin/api/prive/fichiers/partager', { chemin: 'note.txt', motDePasse }, entetes);
    assert.equal(partager.status, 200);
    const { id } = await partager.json();
    const acces = await publique(`/api/partage/${id}/acces`, { headers: { 'x-partage-mot-de-passe': motDePasse } });
    assert.equal(acces.status, 200);
    assert.ok(acces.headers.getSetCookie().some(entete => entete.startsWith(`partage_${id}=`)));
    return acces;
  }

  assert.equal((await installer()).status, 200);
  const connexion = await post('/admin/api/connexion', COMPTE);
  assert.equal(connexion.status, 200);
  const cookies = connexion.headers.getSetCookie();
  const { csrf } = await connexion.json();
  assert.ok(csrf);
  const session = cookies.find(c => c.startsWith('__Host-nexus_session=')).split(';')[0];
  const acces = await ouvrirPartageProtege({ post, publique }, { cookie: session, 'x-csrf': csrf });

  const local = await demarrer(t, { COOKIE_SECURE: '0', DEV: '1' }, true);
  assert.equal((await local.installer()).status, 200);
  const connexionLocale = await local.post('/admin/api/connexion', COMPTE);
  assert.equal(connexionLocale.status, 200);
  const { csrf: csrfLocal } = await connexionLocale.json();
  const entetesLocal = { cookie: connexionLocale.headers.getSetCookie()[0].split(';')[0], 'x-csrf': csrfLocal };
  const accesLocal = await ouvrirPartageProtege(local, entetesLocal);
  const sansMotDePasse = await local.post('/admin/api/securite/mot-de-passe-requis', { requis: false, motDePasse: COMPTE.motDePasse }, entetesLocal);
  assert.equal(sansMotDePasse.status, 200);
  const sortie = await local.post('/admin/api/deconnexion', {}, entetesLocal);
  assert.equal(sortie.status, 200);

  const documentes = new Map();
  for (const [i, [balise, [texte]]] of mentions.cookies.blocks.entries()) {
    if (balise === 'h2') documentes.set(texte, mentions.cookies.blocks[i + 1][1][0]);
  }
  const poses = new Map();
  for (const [reponse, modeSecurise] of [[connexion, true], [acces, true], [connexionLocale, false], [accesLocal, false], [sortie, false]]) {
    for (const entete of reponse.headers.getSetCookie()) {
      const [paire, ...attributs] = entete.split('; ');
      if (attributs.includes('Max-Age=0')) continue;
      const nom = paire.split('=')[0].replace(/^partage_.+$/, 'partage_<identifiant>');
      if (!poses.has(nom)) poses.set(nom, []);
      poses.get(nom).push({ attributs, modeSecurise });
    }
  }
  assert.deepEqual([...documentes.keys()].sort(), [...poses.keys()].sort());
  for (const [nom, variantes] of poses) {
    const description = documentes.get(nom);
    assert.match(description, /\bSecure\b/, nom);
    for (const { attributs, modeSecurise } of variantes) {
      assert.ok(attributs.includes('HttpOnly') && attributs.includes('SameSite=Strict'), nom);
      const objetDuree = /(\d+) (jours|heure)/.exec(description);
      const age = attributs.find(a => a.startsWith('Max-Age='));
      if (objetDuree) assert.equal(age, `Max-Age=${Number(objetDuree[1]) * (objetDuree[2] === 'jours' ? 86400 : 3600)}`, nom);
      else { assert.match(description, /session du navigateur/, nom); assert.equal(age, undefined, nom); }
      const secure = description.includes('si COOKIE_SECURE est activé')
        ? modeSecurise
        : !description.includes('sans l’attribut Secure');
      assert.equal(attributs.includes('Secure'), secure, nom);
    }
  }
});

test('la feuille utilise le même formulaire, conserve le CSRF et affiche le refus générique', async (t) => {
  const zone = simulerDocument(t);
  t.after(() => setCsrf(null));
  const retours = [Response.json({ erreur: 'Détail interne fictif' }, { status: 401 }),
    Response.json({ csrf: 'jeton-fictif-pour-le-test' })];
  const envois = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    envois.push([url, options.method, options.credentials]);
    return retours.shift();
  });
  const promesse = demanderConnexion({ exige2fa: true, utilisateur: true });
  const feuille = zone.enfants[0];
  assert.equal(feuille.open, true);
  assert.equal(feuille.trouver((n) => n.attributs.autocomplete === 'one-time-code').balise, 'input');
  const formulaire = feuille.trouver((n) => n.balise === 'form');
  formulaire.dispatchEvent(new Event('submit', { cancelable: true }));
  formulaire.dispatchEvent(new Event('submit', { cancelable: true }));
  await new Promise(setImmediate);
  assert.equal(envois.length, 1);
  assert.match(feuille.textContent, /Identifiants incorrects/);
  assert.doesNotMatch(feuille.textContent, /Détail interne/);
  formulaire.dispatchEvent(new Event('submit', { cancelable: true }));
  assert.equal(await promesse, true);
  assert.equal(lireCsrf(), 'jeton-fictif-pour-le-test');
  assert.equal(zone.hidden, true);
  assert.deepEqual(envois, Array.from({ length: 2 }, () => ['/admin/api/connexion', 'POST', 'same-origin']));
});

test('la préférence visiteur ferme les apps et la géométrie revient en mode fenêtres', async (t) => {
  const sauvegardes = new Map([['nexus-fenetre-reglages-visiteur', '{"x":10,"y":20,"w":600,"h":500}']]);
  simulerDocument(t, { getItem: (cle) => sauvegardes.get(cle), setItem: (cle, valeur) => sauvegardes.set(cle, valeur) });
  const options = { lireReglages: () => ({ accessibilite: {} }) };
  const plein = ouvrirReglagesVisiteur(options);
  assert.equal(plein.classList.contains('fenetre-plein-ecran'), true);
  assert.equal(plein.trouver((n) => n.className === 'commandes-flottantes').hidden, true);
  assert.equal(plein.images, undefined, 'Sans View Transitions, la fenêtre apparaît immédiatement.');

  plein.trouver((n) => n.dataset.destination === 'multitache').dispatchEvent(new Event('click'));
  assert.equal(plein.trouver((n) => n.attributs.value === 'plein-ecran').attributs.checked, '');
  plein.trouver((n) => n.attributs.value === 'fenetres').dispatchEvent(new Event('change'));
  await new Promise(setImmediate);
  assert.equal(plein.open, false);
  assert.equal(lireOuvertureApps(), 'fenetres');

  const flottante = ouvrirReglagesVisiteur(options);
  assert.equal(flottante.classList.contains('fenetre-placee'), true);
  assert.equal(flottante.classList.contains('fenetre-plein-ecran'), false);
  assert.equal(flottante.trouver((n) => n.className === 'commandes-fenetre').hidden, true);
  flottante.trouver((n) => n.className === 'capsule-fenetre').dispatchEvent(new Event('click'));
  const groupe = flottante.trouver((n) => n.className === 'commandes-fenetre');
  assert.equal(groupe.hidden, false);
  groupe.trouver((n) => n.attributs['data-commande'] === 'agrandir').dispatchEvent(new Event('click'));
  assert.equal(groupe.hidden, true);
  assert.equal(flottante.classList.contains('fenetre-plein-ecran'), true);

  assert.equal(await choisirOuvertureApps('plein-ecran'), true);
  assert.equal(flottante.open, false);
  assert.equal(sauvegardes.get('nexus-fenetre-reglages-visiteur'), '{"x":10,"y":20,"w":600,"h":500}');
  document.body.classList.add('reduire-animations');
  const app = ouvrirReglagesVisiteur(options);
  assert.equal(app.images, undefined, 'Le réglage de mouvement réduit supprime aussi le fondu.');
  // Échap déclenche cancel sur un dialogue natif.
  const echap = new Event('cancel', { cancelable: true });
  app.dispatchEvent(echap);
  await new Promise(setImmediate);
  assert.equal(echap.defaultPrevented, true);
  assert.equal(app.open, false);
});
