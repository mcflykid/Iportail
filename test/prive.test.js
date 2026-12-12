// La vue privée : jamais visible depuis le site public, données accessibles seulement avec une session.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { creerApplication } from './serveur-fixture.mjs';
import { valider, projectionPublique, creerStockage } from '../server/disposition.js';

const MDP = 'un-mot-de-passe-de-test-solide';
const defaut = () => JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
const ecoute = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${s.address().port}`)));
const json = (corps, extra = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...extra }, body: JSON.stringify(corps) });

test('le site public ne révèle rien des pages privées', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-prv-'));
  const ipFictive = '203.0.113.47';
  const gluetun = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/vpn/status') return res.end(JSON.stringify({ status: 'running' }));
    if (req.url === '/v1/publicip/ip') return res.end(JSON.stringify({ public_ip: ipFictive, region: 'Bretagne', country: 'France', city: 'Brest' }));
    res.writeHead(404).end();
  });
  const env = { EXIGER_2FA: '0', GLUETUN_URL: await ecoute(gluetun), GLUETUN_API_KEY: 'jeton-factice-de-test' };
  let code; const app = creerApplication({ dossierDonnees: dossier, env, journal: (m) => { code ??= /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(m)?.[1]; } });
  const pub = await ecoute(app.publique), adm = await ecoute(app.admin);
  try {
    const d = await (await fetch(pub + '/api/disposition')).json();
    const texte = JSON.stringify(d);
    assert.equal(d.pages.length, 2, 'seulement les 2 pages publiques');
    assert.ok(d.pages.every((p) => !p.prive));
    assert.ok(!texte.includes('prive'), 'aucune trace de page ni de widget privé');
    assert.ok(!texte.includes('ctr-') && !texte.includes('conteneurs'), 'aucun nom de widget privé');
    assert.ok(d.dock.includes('reglages'), 'l’icône Réglages est dans le dock, donc sur chaque page');
    const cheminsPrives = ['/admin/api/prive/conteneurs', '/admin/api/prive/service/plex', '/admin/api/prive/service/gluetun',
      '/admin/api/prive/service/cloudflared', '/admin/api/prive/appareil/freebox',
      '/admin/api/prive/supervision/direct', '/admin/api/prive/serveur/nexus', '/admin/api/prive/serveur/synology/baies', '/admin/api/prive/reseau',
      '/admin/api/prive/kobra', '/admin/api/prive/activite', '/admin/api/prive/boutique/liste', '/admin/api/disposition'];
    for (const chemin of cheminsPrives) assert.equal((await fetch(pub + chemin)).status, 404, chemin + ' absent du site public');
    const vpn = await fetch(pub + '/api/widget/vpn');
    assert.equal(vpn.status, 404);
    assert.equal(await vpn.text(), await (await fetch(pub + '/api/widget/inconnu')).text());

    // Sans session : rien.
    for (const chemin of cheminsPrives) assert.equal((await fetch(adm + chemin)).status, 401, chemin);

    // Avec le code : les pages se débloquent.
    assert.equal((await fetch(adm + '/admin/api/installer', json({ code, utilisateur: 'proprietaire', motDePasse: MDP, confirmationMotDePasse: MDP }))).status, 200);
    const c = await fetch(adm + '/admin/api/connexion', json({ utilisateur: 'proprietaire', motDePasse: MDP }));
    const h = { cookie: c.headers.get('set-cookie').split(';')[0] };
    const dot = await fetch(adm + '/admin/api/prive/appareil/freebox', { headers: h });
    assert.equal(dot.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await dot.json(), { etat: 'inconnu', ms: null });
    assert.equal((await fetch(adm + '/admin/api/prive/appareil/inconnu', { headers: h })).status, 404);
    const dispositionPrivee = await (await fetch(adm + '/admin/api/disposition', { headers: h })).json();
    assert.equal(dispositionPrivee.apps.gluetun, undefined);
    assert.ok(dispositionPrivee.widgets['ctr-gluetun']);
    const prive = await fetch(adm + '/admin/api/prive/service/gluetun', { headers: h });
    assert.equal(prive.headers.get('cache-control'), 'no-store');
    const gluetunPrive = await prive.json();
    assert.equal(gluetunPrive.valeurs.find((v) => v.libelle === 'IP publique').valeur, ipFictive);
    const cont = await (await fetch(adm + '/admin/api/prive/conteneurs', { headers: h })).json();
    assert.ok(cont.elements.some(({ nom }) => nom === 'gluetun'));
    for (const chemin of ['serveur/nexus', 'serveur/synology', 'serveur/synology/baies', 'serveur/freebox', 'reseau']) {
      const r = await fetch(adm + '/admin/api/prive/' + chemin, { headers: h });
      assert.equal(r.status, 200, chemin);
      assert.equal(r.headers.get('cache-control'), 'no-store', chemin);
    }
    const activite = await fetch(adm + '/admin/api/prive/activite?periode=semaine', { headers: h });
    assert.equal(activite.status, 200);
    assert.equal(activite.headers.get('cache-control'), 'no-store');
    assert.equal((await activite.json()).periode, 'semaine');
    assert.equal((await fetch(adm + '/admin/api/prive/activite?periode=an', { headers: h })).status, 400);
    assert.equal((await fetch(adm + '/admin/api/prive/activite/' + 'a'.repeat(24), { headers: h })).status, 404);
    for (const chemin of ['freebox/autoriser', 'xbox/autoriser']) {
      assert.equal((await fetch(adm + '/admin/api/prive/' + chemin, json({}, h))).status, 403, chemin + ' sans CSRF');
    }
    assert.equal((await fetch(adm + '/admin/api/prive/service/plex', { headers: h })).status, 200);
    for (const mauvais of ['inconnu', 'plex/x', '..%2f..%2fetc', 'PLEX']) assert.equal((await fetch(adm + '/admin/api/prive/service/' + mauvais, { headers: h })).status, 404, mauvais);
    assert.equal((await fetch(adm + '/admin/api/prive/conteneurs', { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: '{}' })).status, 403, 'lecture seule : aucune action possible');
    const complet = await (await fetch(adm + '/admin/api/disposition', { headers: h })).json();
    assert.ok(!JSON.stringify(complet).includes(ipFictive));
    assert.equal(complet.pages.length, defaut().pages.length, 'la session donne aussi accès aux pages privées');
    assert.equal(complet.pages[2].prive, true);
    assert.ok(complet.pages[2].elements.some((it) => it.type === 'systeme' && it.id === 'maison'));
    assert.ok(Object.values(complet.widgets).some((w) => w.type === 'prive-conteneur'));
  } finally { app.publique.close(); app.admin.close(); gluetun.close(); app.publique.closeAllConnections(); app.admin.closeAllConnections(); gluetun.closeAllConnections(); rmSync(dossier, { recursive: true, force: true }); }
});

test('les widgets de consultation peuvent apparaître en public et les commandes restent privées', () => {
  const base = defaut();
  assert.equal(valider(base).ok, true);
  const essai = (f) => { const d = structuredClone(base); f(d); return valider(d); };
  assert.equal(essai((d) => { d.pages[0].elements.push({ type: 'widget', id: 'conteneurs', col: 10, lig: 4, w: 4, h: 2 }); }).ok, true, 'un état de consultation peut être public');
  assert.equal(essai((d) => { d.pages[1].elements.push({ type: 'widget', id: 'ctr-plex', col: 10, lig: 4, w: 2, h: 2 }); }).ok, true, 'un widget de service peut être public');
  const camera = structuredClone(base);
  camera.widgets['camera-essai'] = { type: 'prive-camera', label: 'Caméra', config: {} };
  camera.pages[0].elements.push({ type: 'widget', id: 'camera-essai', col: 10, lig: 4, w: 4, h: 2 });
  assert.equal(valider(camera).ok, false, 'la caméra reste réservée au privé');
  assert.equal(essai((d) => { d.pages.forEach((p) => { p.prive = true; }); }).ok, false, 'il faut au moins une page publique');
  assert.equal(essai((d) => { d.pages.push({ elements: [] }); }).ok, true, 'une page publique peut suivre une page privée');
  assert.equal(essai((d) => { d.pages[1].prive = true; d.pages[1].elements = []; }).ok, true, 'on peut rendre une page privée (il en reste une publique)');
  const pageSensible = structuredClone(base);
  pageSensible.widgets['camera-essai'] = camera.widgets['camera-essai'];
  pageSensible.pages[2].elements.push({ type: 'widget', id: 'camera-essai', col: 10, lig: 4, w: 4, h: 2 });
  assert.equal(valider(pageSensible).ok, true, 'la caméra est admise sur une page privée');
  pageSensible.pages[2].prive = false;
  const publication = valider(pageSensible);
  assert.equal(publication.ok, false, 'rendre publique une page contenant la caméra est refusé');
  assert.match(publication.erreurs.join('\n'), /le widget « camera-essai » n'est autorisé que sur une page privée/);
  assert.equal(essai((d) => { d.pages[0].elements.push({ type: 'systeme', id: 'inconnu', col: 5, lig: 6, w: 1, h: 1 }); }).ok, false, 'icône système inconnue');
  assert.equal(essai((d) => { d.widgets['ctr-plex'].config.service = 'nimporte-quoi'; }).ok, false, 'service privé inconnu');
  assert.equal(essai((d) => { d.widgets['ctr-plex'].config.conteneur = '../etc/passwd'; }).ok, false, 'nom de conteneur invalide');
  assert.equal(essai((d) => { d.widgets['ctr-plex'].config.conteneur = 'x'.repeat(80); }).ok, false, 'nom de conteneur trop long');
  assert.equal(essai((d) => {
    delete d.widgets['ctr-plex'].config.service;
    d.pages[2].elements.find(it => it.id === 'ctr-plex').w = 2;
  }).ok, true, 'un widget conteneur peut n’avoir aucune API (CPU, RAM, RX, TX seulement)');
  for (const mode of ['cumul', 'debit']) {
    const modeReseau = essai((d) => { d.widgets['ctr-plex'].config.reseau = mode; });
    assert.equal(modeReseau.disposition.widgets['ctr-plex'].config.reseau, mode);
  }
  assert.equal(essai((d) => { d.widgets['ctr-plex'].config.reseau = 'inconnu'; }).ok, false);
  assert.equal(essai((d) => { d.pages[2].elements.push({ type: 'widget', id: 'horloge', col: 10, lig: 4, w: 2, h: 2 }); }).ok, true, 'un widget public peut figurer sur une page privée');
  const ancien = essai((d) => { d.widgets.ancien = { type: 'prive-service', label: 'Ancien', config: { service: 'sonarr' } }; d.pages[2].elements.push({ type: 'widget', id: 'ancien', col: 10, lig: 4, w: 2, h: 2 }); });
  assert.equal(ancien.ok, true, 'l’ancien widget « service » est converti');
  assert.deepEqual(ancien.disposition.widgets.ancien, { type: 'prive-conteneur', label: 'Ancien', config: { conteneur: 'sonarr', service: 'sonarr' } });
});

test('projection publique : rien de ce qui n’apparaît que sur les pages privées', () => {
  const d = defaut();
  d.apps['secret-interne'] = { label: 'Interne', href: 'https://interne.example/', icone: '/assets/icons/plex.png' };
  d.pages[2].elements.push({ type: 'app', id: 'secret-interne', col: 9, lig: 5, w: 1, h: 1 });
  const v = valider(d); assert.equal(v.ok, true, JSON.stringify(v.erreurs));
  const pub = projectionPublique(v.disposition);
  assert.ok(!('secret-interne' in pub.apps), 'application visible seulement sur une page privée : non publiée');
  assert.ok('plex' in pub.apps);
  assert.ok(!JSON.stringify(pub).includes('interne.example'));
});

test('le dock : quatre apps au plus, puis App Store et Réglages', () => {
  const base = defaut();
  const essai = (f) => { const d = structuredClone(base); f(d); return valider(d); };
  const v = valider(base).disposition;
  assert.ok(v.dock.length <= 6 && v.dock.at(-1) === 'reglages');
  const sans = essai((d) => { d.dock = d.dock.filter((x) => x !== 'reglages'); });
  assert.equal(sans.ok, true); assert.ok(sans.disposition.dock.includes('reglages'), 'Réglages remis dans le dock');
  const trop = essai((d) => { d.dock = ['plex', 'kavita', 'seerr', 'tautulli', 'qbittorrent']; });
  assert.deepEqual(trop.disposition.dock, ['plex', 'kavita', 'seerr', 'tautulli', 'appstore', 'reglages'], 'Réglages prend toujours la dernière place');
  assert.equal(essai((d) => { d.dock = ['inconnu']; }).ok, false, 'application inconnue refusée');
  assert.ok(!('reglages' in projectionPublique(v).apps), 'Réglages n’est pas une application publiée');
});

test('météo : un emplacement défini seulement sur une page privée ne sort pas par la projection publique', async () => {
  const { projectionPublique } = await import('../server/disposition.js');
  const d = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  const v = valider(d); assert.equal(v.ok, true);
  const prive = v.disposition.pages.findIndex((p) => p.prive);
  v.disposition.widgets.meteoPrivee = { type: 'meteo', label: 'Météo', config: { ville: 'VilleSecrete', lat: 1, lon: 1 } };
  v.disposition.pages[prive].elements.push({ type: 'widget', id: 'meteoPrivee', col: 10, lig: 14, w: 2, h: 2 });
  const pub = projectionPublique(v.disposition);
  assert.ok(!JSON.stringify(pub).includes('VilleSecrete'));
});

test('piles de widgets : 2 à 7 widgets existants, jamais de widget privé sur une page publique, projection publique cohérente', () => {
  const base = () => { const d = defaut(); const p0 = d.pages[0].elements; const h = p0.find((e) => e.id === 'horloge'); const m = p0.find((e) => e.id === 'meteo'); d.pages[0].elements = p0.filter((e) => e !== m); Object.assign(h, { type: 'pile', id: 'p1' }); d.piles = { p1: { label: 'Pile', widgets: ['horloge', 'meteo'], auto: true, secondes: 5 } }; return d; };
  const v = valider(base()); assert.equal(v.ok, true);
  assert.deepEqual(v.disposition.piles.p1.widgets, ['horloge', 'meteo']);
  const seul = base(); seul.piles.p1.widgets = ['horloge']; assert.equal(valider(seul).ok, false, 'une pile a au moins 2 widgets');
  const inconnu = base(); inconnu.piles.p1.widgets = ['horloge', 'nexiste-pas']; assert.equal(valider(inconnu).ok, false, 'widget inexistant');
  const prive = base();
  prive.widgets.cameraPile = { type: 'prive-camera', label: 'Caméra', config: {} };
  prive.widgets.cameraPile2 = { type: 'prive-camera', label: 'Caméra deux', config: {} };
  prive.piles.p1.widgets = ['cameraPile', 'cameraPile2'];
  assert.equal(valider(prive).ok, false, 'widget de commande dans une pile sur page publique');
  const pub = projectionPublique(v.disposition);
  assert.ok(pub.piles.p1 && pub.widgets.meteo && pub.widgets.horloge, 'la projection garde la pile et ses widgets');
});

test('options du dock : valeurs par défaut, valeurs inconnues normalisées, rien d\'autre ne passe', () => {
  const d = defaut();
  const v0 = valider(d); assert.equal(v0.ok, true);
  assert.deepEqual(v0.disposition.reglages.dock, { taille: 'moyen', agrandir: true, masquer: false, bibliotheque: true, recentes: false });
  d.reglages.dock = { taille: 'enorme', agrandir: false, masquer: true, bibliotheque: false, script: '<x>' };
  const v1 = valider(d); assert.equal(v1.ok, true);
  assert.deepEqual(v1.disposition.reglages.dock, { taille: 'moyen', agrandir: false, masquer: true, bibliotheque: false, recentes: false });
  d.reglages.dock = 'nimporte quoi';
  assert.equal(valider(d).disposition.reglages.dock.taille, 'moyen');
});

test('une ancienne disposition retire FreshRSS à la validation et au chargement', (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-migration-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const ancien = defaut();
  ancien.apps.freshrss = { label: 'FreshRSS', href: 'https://rss.example.test/', icone: '/assets/icons/freshrss.svg' };
  ancien.dock = ['freshrss', 'plex', 'reglages'];
  ancien.dossiers.lecture = { label: 'Lecture', enfants: ['freshrss', 'kavita'] };
  ancien.widgets['rss-service'] = { type: 'prive-service', label: 'RSS', config: { service: 'freshrss' } };
  ancien.widgets['rss-conteneur'] = { type: 'prive-conteneur', label: 'RSS', config: { conteneur: 'freshrss' } };
  ancien.widgets['rss-catalogue'] = { type: 'prive-catalogue', label: 'RSS', config: { service: 'freshrss' } };
  ancien.widgets['rss-api'] = { type: 'prive-conteneur', label: 'RSS', config: { conteneur: 'rss', service: 'freshrss' } };
  ancien.widgets.actualites = { type: 'prive-actualites', label: 'Actualités', config: { app: 'freshrss' } };
  ancien.piles = { rss: { widgets: ['rss-service', 'actualites'] }, obsolete: { widgets: ['rss-api', 'rss-catalogue'] } };
  ancien.reglages.aujourdhui = ['rss-service'];
  const placer = (type, id, lig) => ({ type, id, col: 0, lig, w: 4, h: 2 });
  ancien.pages = [
    { id: 'publique', elements: [placer('app', 'freshrss', 0), placer('dossier', 'lecture', 1)] },
    { id: 'privee', prive: true, elements: [placer('widget', 'rss-conteneur', 0), placer('pile', 'rss', 2)] },
    { id: 'obsolete', prive: true, elements: [placer('pile', 'obsolete', 0)] },
  ];
  ancien.profils = [{ id: 'prive', nom: 'Privé', icone: 'maison', public: false, pages: ['privee', 'obsolete'] }];
  const fichier = join(dossier, 'disposition.json');
  const resultat = valider(ancien);
  assert.equal(resultat.ok, true, resultat.erreurs?.join(' | '));
  const migree = resultat.disposition;
  assert.deepEqual(migree.dock, ['plex', 'appstore', 'reglages']);
  assert.deepEqual(migree.dossiers.lecture.enfants, ['kavita']);
  assert.deepEqual(migree.pages[1].elements, [placer('widget', 'actualites', 2)]);
  assert.deepEqual(migree.profils[1].pages, ['privee']);
  assert.deepEqual(migree.reglages.aujourdhui, []);
  assert.doesNotMatch(JSON.stringify(migree), /freshrss|rss-(?:service|conteneur|catalogue|api)/);
  assert.deepEqual(valider(migree), resultat);
  const v2 = { ...ancien, version: 2, paysage: { pages: ancien.pages, dock: ancien.dock } };
  writeFileSync(fichier, JSON.stringify(v2));
  assert.deepEqual(creerStockage({ dossierDonnees: dossier }).lire(), migree);
  assert.deepEqual(JSON.parse(readFileSync(fichier, 'utf8')), v2);
});

test('la migration du widget VPN libère sa place et nettoie les piles, Aujourd’hui et les profils', async (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'portail-migration-vpn-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const ancien = defaut();
  const vpn = { type: 'vpn', label: 'VPN', config: {} };
  Object.assign(ancien.widgets, { vpn, tunnel: vpn });
  ancien.reglages.aujourdhui = ['tunnel', 'horloge'];
  ancien.piles = {
    mixte: { widgets: ['vpn', 'horloge'] },
    conservee: { widgets: ['tunnel', 'horloge', 'meteo'] },
    obsolete: { widgets: ['vpn', 'tunnel'] },
  };
  const placer = (type, id, lig) => ({ type, id, col: 0, lig, w: 2, h: 2 });
  ancien.pages = [
    { id: 'accueil', elements: [placer('widget', 'vpn', 0), placer('widget', 'horloge', 0), placer('pile', 'conservee', 2)] },
    { id: 'privee', prive: true, elements: [placer('widget', 'tunnel', 0), placer('pile', 'mixte', 2)] },
    { id: 'obsolete', prive: true, elements: [placer('pile', 'obsolete', 0)] },
  ];
  ancien.profils = [{ id: 'maison', nom: 'Maison', icone: 'maison', public: false, pages: ['accueil', 'privee', 'obsolete'] }];
  const valide = valider(ancien);
  assert.equal(valide.ok, true, valide.erreurs?.join(' | '));
  const migree = valide.disposition;
  assert.deepEqual(migree.pages.map(({ elements }) => elements), [
    [placer('widget', 'horloge', 0), placer('pile', 'conservee', 2)],
    [placer('widget', 'horloge', 2)],
  ]);
  assert.deepEqual(Object.keys(migree.piles), ['conservee']);
  assert.deepEqual(migree.piles.conservee.widgets, ['horloge', 'meteo']);
  assert.deepEqual(migree.reglages.aujourdhui, ['horloge']);
  assert.deepEqual(migree.profils[1].pages, ['accueil', 'privee']);
  assert.doesNotMatch(JSON.stringify(migree.widgets), /"vpn"|"tunnel"/);
  assert.deepEqual(valider(migree), valide);

  const fichier = join(dossier, 'disposition.json');
  writeFileSync(fichier, JSON.stringify(ancien));
  const app = creerApplication({ dossierDonnees: dossier, env: { ROLE: 'public' }, journal() {} });
  assert.deepEqual(app.stockage.lire(), { ...migree, dock: migree.dock.filter((id) => id !== 'appstore') });
  const projection = projectionPublique(app.stockage.lire());
  assert.deepEqual(projection.pages, migree.pages.slice(0, 1));
  const route = async (url) => {
    let statut, corps;
    await app.publique.listeners('request')[0]({
      url, method: 'GET', headers: { host: 'localhost' }, socket: { remoteAddress: '127.0.0.1' },
    }, {
      setHeader() {},
      writeHead(code) { statut = code; },
      end(octets) { corps = octets; },
    });
    return { statut, corps };
  };
  const routeAbsente = await route('/api/widget/vpn');
  assert.equal(routeAbsente.statut, 404);
  assert.deepEqual(routeAbsente, await route('/api/widget/inconnu'));
  assert.equal((await route('/admin/api/prive/service/gluetun')).statut, 404);
  assert.deepEqual(JSON.parse(readFileSync(fichier, 'utf8')), ancien);
});

test('les anciens raccourcis Gluetun disparaissent sans déplacer les widgets', () => {
  const d = defaut();
  const autre = { label: 'Autre', href: 'https://exemple.test/', icone: '/assets/icons/portail.png' };
  d.apps.gluetun = { ...autre, label: 'VPN' };
  d.apps['ancien-vpn'] = { ...autre, label: 'Gluetun' };
  d.apps.autre = autre;
  d.apps.dossierapp = autre;
  d.dock = ['gluetun', 'autre', 'reglages'];
  d.dossiers.test = { label: 'Réseau', enfants: ['ancien-vpn', 'dossierapp'] };
  d.widgets['ctr-gluetun'].config.app = 'ancien-vpn';
  const widget = { type: 'widget', id: 'ctr-gluetun', col: 2, lig: 0, w: 4, h: 2 };
  d.reglages.grilleMoyenne = true;
  d.pages = [{ id: 'publique', elements: [] }, { id: 'privee', prive: true, elements: [
    { type: 'app', id: 'ancien-vpn', col: 0, lig: 0, w: 1, h: 1 },
    widget,
  ] }];
  d.profils = undefined;
  const lue = valider(d, { lectureHistorique: true });
  assert.equal(lue.ok, true, JSON.stringify(lue.erreurs));
  const { disposition } = lue;
  assert.deepEqual(disposition.apps.autre, autre);
  assert.equal(disposition.apps.gluetun, undefined);
  assert.equal(disposition.apps['ancien-vpn'], undefined);
  assert.deepEqual(disposition.dock, ['autre', 'appstore', 'reglages']);
  assert.deepEqual(disposition.dossiers.test.enfants, ['dossierapp']);
  assert.deepEqual(disposition.pages.find(p => p.id === 'privee').elements, [widget]);
  assert.deepEqual(disposition.widgets['ctr-gluetun'].config, { conteneur: 'gluetun', service: 'gluetun' });
  assert.deepEqual(valider(disposition), { ok: true, disposition });
});
