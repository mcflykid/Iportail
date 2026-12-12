import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { avecReleves, entetesReleve } from '../server/releve.js';
import { creerCoffre } from '../server/prive/coffre.js';

const modules = import('../outils/actualites-volume.mjs').then((module) => ({ module }), (erreur) => ({ erreur }));
async function chargerMoteur() {
  const { module, erreur } = await modules;
  assert.ok(module, erreur?.message);
  return module;
}
const rss = (articles) => `<rss version="2.0"><channel><title>Le carnet</title>${articles}</channel></rss>`;
const maintenant = Date.parse('2026-11-24T12:00:00Z');
const article = (id, lien = 'https://journal.example/article', date = '') =>
  `<item><guid>${id}</guid><title>Marché &amp; café</title><link>${lien}</link>${date}<description><![CDATA[<p>Premier texte.</p><p>Deuxième &eacute;tape.</p>]]></description></item>`;

test('RSS et Atom donnent des articles en texte brut et des liens web', async () => {
  const { lireFlux } = await chargerMoteur();
  const source = 'https://journal.example/flux';
  const [r] = lireFlux(rss(article('a')), source, maintenant);
  assert.equal(r.titre, 'Marché & café');
  assert.equal(r.texte, 'Premier texte.\n\nDeuxième étape.');
  const [a] = lireFlux('<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>1</id><title>Été &#x2600;</title><link rel="alternate" href="/ete"/><summary type="html">&lt;b&gt;Bonjour&lt;/b&gt;</summary></entry></feed>', source, maintenant);
  assert.equal(a.lien, 'https://journal.example/ete');
  assert.equal(a.titre, 'Été ☀');
  assert.equal(a.texte, 'Bonjour');
  assert.equal(lireFlux(rss(article('b', 'mailto:a@example.org')), source, maintenant)[0].lien, null);
});

test('le lecteur XML refuse les déclarations, les entités inconnues et les documents hors limites', async () => {
  const { lireFlux } = await chargerMoteur();
  for (const flux of ['<!DOCTYPE rss>' + rss(''), rss('<item>&inconnue;</item>'),
    rss('<n>'.repeat(50) + '</n>'.repeat(50)), rss('a'.repeat(2 * 1024 * 1024)), '<rss><channel></rss>']) {
    assert.throws(() => lireFlux(flux, 'https://journal.example/', maintenant));
  }
});

test('le transport refuse les adresses non publiques et fixe la résolution par requête', async () => {
  const { telechargerFlux } = await chargerMoteur();
  let appels = 0;
  const resoudre = async (hote) => [{ address: hote === 'journal.example' ? '93.184.216.34' : '192.168.1.5', family: 4 }];
  const requete = async (url, options) => {
    appels++;
    assert.equal(url.hostname, 'journal.example');
    assert.deepEqual(options.adresse, { address: '93.184.216.34', family: 4 });
    return { statut: 302, entetes: { location: 'https://autre.example/flux' } };
  };
  await assert.rejects(telechargerFlux('https://journal.example/flux', {}, { resoudre, requete }));
  assert.equal(appels, 1);
  for (const hote of ['localhost', '127.0.0.1', '10.0.0.1', '100.64.0.1', '169.254.10.1', '[::1]', '[fc00::1]']) {
    await assert.rejects(telechargerFlux('http://' + hote + '/', {}, { resoudre, requete }));
  }
  const mixte = async () => [...await resoudre('journal.example'), ...await resoudre('autre.example')];
  await assert.rejects(telechargerFlux('https://journal.example/', {}, { resoudre: mixte, requete }));
  assert.equal(appels, 1);
});

test('l’import et l’export OPML conservent 30 flux, leurs titres et catégories sans doublon', async () => {
  const { importerOpml, exporterOpml } = await chargerMoteur();
  const lignes = Array.from({ length: 30 }, (_, i) => `<outline text="Flux ${i}" xmlUrl="https://journal${i}.example/rss?a=1&amp;b=2"/>`).join('');
  const liste = importerOpml(`<opml version="2.0"><body><outline text="Sciences &amp; techniques">${lignes}</outline></body></opml>`);
  assert.equal(liste.length, 30);
  assert.equal(liste[29].categorie, 'Sciences & techniques');
  assert.deepEqual(importerOpml(exporterOpml(liste)), liste);
});

test('la collecte dédoublonne, purge et conserve les états, les filtres et les validateurs HTTP', async (t) => {
  const { creerMoteur } = await chargerMoteur();
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  let nb = 0;
  const dateAncienne = '<pubDate>Sat, 01 Jan 2000 12:00:00 GMT</pubDate>';
  const moteur = creerMoteur({ dossier, horloge: () => maintenant, telecharger: async (url, cache) => {
    if (++nb > 1) assert.equal(cache.etag, '"edition-1"');
    return { texte: rss(article('a') + article('b') + article('ancien', 'https://journal.example/ancien', dateAncienne)),
      url, etag: '"edition-1"' };
  } });
  const [source] = moteur.abonner([{ url: 'https://journal.example/rss', titre: 'Journal', categorie: 'Sciences' }]);
  assert.equal(nb, 0);
  await moteur.collecter();
  const [premier] = moteur.lister({}).articles;
  assert.equal(moteur.compter(), 1);
  moteur.marquer(premier.id, { lu: true, favori: true });
  await moteur.collecter();
  assert.equal(moteur.compter(), 0);
  assert.equal(moteur.lister({ filtre: 'favoris' }).articles[0].id, premier.id);
  moteur.marquer(premier.id, { lu: false });
  moteur.marquerTout({});
  assert.equal(moteur.compter(), 0);
  moteur.configurer(source.id, { visible: false });
  assert.equal(moteur.lister({}).articles.length, 0);
  assert.equal(moteur.widget().sections[1].elements.length, 0);
});

test('les widgets Actualités public et privé datent la collecte RSS, même après un 304', async (t) => {
  const { creerMoteur } = await chargerMoteur();
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-age-'));
  let instant = maintenant, conserve = false;
  const moteur = creerMoteur({
    dossier, horloge: () => instant,
    resoudre: async () => [{ address: '93.184.216.34', family: 4 }],
    telecharger: async url => conserve ? null : { url, texte: rss(article('a')) },
    telechargerLogo: async () => null,
    telechargerPage: async () => null,
  });
  t.after(() => { moteur.arreter(); rmSync(dossier, { recursive: true, force: true }); });
  const verifier = async (age) => {
    for (const lire of [() => moteur.publication.lister(), () => moteur.widget()]) {
      await avecReleves(async () => {
        await lire();
        assert.equal(entetesReleve()['X-Releve-Age'], age);
      });
    }
  };
  moteur.abonner([{ url: 'https://journal.example/rss', titre: 'Journal', categorie: 'Sciences' }]);
  await verifier(undefined);
  await moteur.collecter();
  instant += 120_000;
  await verifier('120');
  conserve = true;
  await moteur.collecter();
  instant += 30_000;
  await verifier('30');
});

test('l’icône Actualités peut figurer sur une page publique', async () => {
  const { readFileSync } = await import('node:fs');
  const { projectionPublique, valider } = await import('../server/disposition.js');
  const d = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));
  const icone = { type: 'systeme', id: 'actualites', col: 0, lig: 0, w: 1, h: 1 };
  d.pages.push({ id: 'info-publique', prive: false, elements: [icone] });
  assert.equal(valider(d).ok, true);
  assert.doesNotMatch(JSON.stringify(projectionPublique(d)), /prive-actualites/);
});

test('l’outil local importe réellement 30 flux et les réexporte sans accès réseau', async (t) => {
  const { execFileSync, spawnSync } = await import('node:child_process');
  const { readFileSync, writeFileSync } = await import('node:fs');
  const { importerOpml, exporterOpml } = await chargerMoteur();
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-opml-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const source = join(dossier, 'entree.opml'), sortie = join(dossier, 'sortie.opml');
  const flux = Array.from({ length: 30 }, (_, i) => ({
    titre: i === 0 ? 'Emploi' : 'Journal ' + i,
    url: 'https://journal' + i + '.example/rss' + (i === 0 ? '?a=b&c=d%2Ce' : ''),
    categorie: i < 15 ? 'Culture' : '',
  }));
  writeFileSync(source, exporterOpml(flux));
  const lancer = (action, chemin) => execFileSync(process.execPath, ['outils/importer-opml.mjs', action, chemin],
    { env: { ...process.env, DATA_DIR: dossier }, encoding: 'utf8' });
  assert.match(lancer('import', source), /30 abonnement/);
  assert.match(lancer('import', source), /30 abonnement/);
  lancer('export', sortie);
  assert.deepEqual(importerOpml(readFileSync(sortie, 'utf8')).sort((a, b) => a.url.localeCompare(b.url)),
    flux.sort((a, b) => a.url.localeCompare(b.url)));
  const lancerSousQuota = (action, chemin) => spawnSync(process.execPath, ['outils/importer-opml.mjs', action, chemin],
    { env: { ...process.env, DATA_DIR: dossier, MODULE_ACTUALITES_PLAFOND_OCTETS: '1' }, encoding: 'utf8' });
  const refus = lancerSousQuota('import', source);
  assert.equal(refus.status, 1);
  assert.match(refus.stderr, /plafond de stockage/i);
  const exportLectureSeule = join(dossier, 'lecture-seule.opml');
  assert.equal(lancerSousQuota('export', exportLectureSeule).status, 0);
  assert.equal(readFileSync(exportLectureSeule, 'utf8'), readFileSync(sortie, 'utf8'));
});

test('le dialogue HTTP protège la gestion et l’export et bascule le widget après un abonnement', async (t) => {
  const { creerApplication } = await import('./serveur-fixture.mjs');
  const { creerMoteur } = await chargerMoteur();
  const { Duplex } = await import('node:stream');
  const { once } = await import('node:events');
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-http-'));
  const application = creerApplication({ modulesActifs: ['actualites'], dossierDonnees: dossier, env: { DEV: '1' }, journal() {},
    actualites: { decouvrir: async (url) => ({ url, titre: 'Journal', articles: [] }) } });
  t.after(async () => { await application.supervision.arreter(); rmSync(dossier, { recursive: true, force: true }); });
  const session = application.auth.creerSession();
  const cookie = application.auth.nomCookie + '=' + session.jeton;
  const jeton = application.auth.session({ headers: { cookie } }).csrf;
  const route = '/admin/api/prive/actualites';
  async function http(serveur, suffixe = '', { connecte = true, csrf, corps, racine = route, origine,
    methode = corps === undefined ? 'GET' : 'POST' } = {}) {
    const octets = [];
    const socket = new Duplex({ read() {}, write(bloc, _encodage, finir) { octets.push(bloc); finir(); } });
    Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
    const fin = once(socket, 'finish');
    serveur.emit('connection', socket);
    const contenu = corps === undefined ? '' : JSON.stringify(corps);
    const entetes = [`${methode} ${racine + suffixe} HTTP/1.1`, 'Host: localhost', 'Connection: close'];
    if (connecte) entetes.push('Cookie: ' + cookie);
    if (csrf) entetes.push('X-CSRF: ' + csrf);
    if (origine) entetes.push('Origin: ' + origine);
    if (contenu) entetes.push('Content-Type: application/json', 'Content-Length: ' + Buffer.byteLength(contenu));
    socket.push(Buffer.from(entetes.join('\r\n') + '\r\n\r\n' + contenu));
    await fin;
    socket.destroy();
    const [brut, texte] = Buffer.concat(octets).toString('utf8').split('\r\n\r\n');
    return { statut: Number(brut.split(' ')[1]), entetes: brut, texte };
  }

  assert.equal((await http(application.publique, '/articles')).statut, 404);
  assert.equal((await http(application.admin, '/articles', { connecte: false })).statut, 401);
  assert.equal((await http(application.admin, '/abonnements.opml', { connecte: false })).statut, 401);
  assert.equal((await http(application.admin, '', { connecte: false })).statut, 401);
  assert.equal(JSON.parse((await http(application.admin)).texte).demo, true);
  const valide = { csrf: jeton, origine: 'http://localhost' };
  const url = 'https://journal.example/fil';
  assert.equal((await http(application.admin, '/apercu', { ...valide, csrf: 'incorrect', corps: { url } })).statut, 403);
  assert.equal((await http(application.admin, '/sources', { ...valide, corps: { url } })).statut, 400);
  const avant = await http(application.admin, '/apercu', { ...valide, corps: { url } });
  assert.equal(avant.statut, 200);
  const corps = { apercu: JSON.parse(avant.texte).id, titre: 'Journal', categorie: 'Nature' };
  assert.equal((await http(application.admin, '/sources', { ...valide, corps })).statut, 200);
  assert.equal((await http(application.admin, '/sources', { ...valide, corps })).statut, 400);
  assert.equal(JSON.parse((await http(application.admin)).texte).demo, false);
  assert.equal((await http(application.admin, '/articles?page=-1')).statut, 400);
  const moteur = creerMoteur({ dossier, coffre: creerCoffre({ dossier, env: {} }), telecharger: async (url) => ({ texte: rss(article('a')), url }) });
  await moteur.collecter();
  const liste = await http(application.admin, '/articles');
  assert.match(liste.entetes, /cache-control: private, no-store/i);
  assert.doesNotMatch(liste.texte, /journal\.example\/fil/);
  const [a] = JSON.parse(liste.texte).articles;
  assert.equal(a.titre, 'Marché & café');
  for (const filtre of ['categorie=Inconnue', 'source=999999']) {
    assert.deepEqual(JSON.parse((await http(application.admin, '/articles?' + filtre)).texte).articles, []);
  }
  const recherche = '/articles?recherche=CAFE&categorie=Nature&filtre=non-lus';
  assert.equal((await http(application.admin, recherche, { connecte: false })).statut, 401);
  assert.equal(JSON.parse((await http(application.admin, recherche)).texte).articles[0].id, a.id);
  const p = '?vue=app&recherche=CAFE';
  const racine = '/api/actualites';
  const visiteur = await http(application.publique, p, { connecte: false, racine });
  const connecte = await http(application.admin, p, { racine });
  assert.deepEqual(JSON.parse(connecte.texte), JSON.parse(visiteur.texte));
  assert.equal(JSON.parse(visiteur.texte).total, 1);
  const vue = { nom: 'Veille fictive', filtres: { recherche: 'café', categorie: 'Nature', source: a.sourceId, filtre: 'non-lus' } };
  const vues = (suffixe = '', options) => http(application.admin, '/vues' + suffixe, options);
  assert.equal((await vues('', { connecte: false })).statut, 401);
  assert.equal((await vues('', { ...valide, connecte: false, corps: vue })).statut, 401);
  const sansMotDePasse = creerApplication({ modulesActifs: ['actualites'], dossierDonnees: dossier, env: { DEV: '1', AUTH_DESACTIVEE: '1' }, journal() {} });
  t.after(() => sansMotDePasse.supervision.arreter());
  assert.equal((await http(sansMotDePasse.admin, '/vues', { connecte: false })).statut, 401);
  assert.equal((await http(sansMotDePasse.admin, '/vues', { ...valide, connecte: false, csrf: 'essai', corps: vue })).statut, 401);
  assert.equal((await vues('', { corps: vue, origine: valide.origine })).statut, 403);
  assert.equal((await vues('', { corps: vue, csrf: jeton })).statut, 403);
  assert.equal((await vues('', { corps: vue, csrf: jeton, origine: 'https://localhost' })).statut, 403);
  assert.equal((await vues('', { corps: vue, csrf: jeton, origine: 'http://autre.example' })).statut, 403);
  const ajout = await vues('', { ...valide, corps: vue });
  assert.equal(ajout.statut, 200);
  assert.match(ajout.entetes, /cache-control: private, no-store/i);
  const [vueCreee] = JSON.parse((await vues()).texte).vues;
  assert.equal(vueCreee.nom, vue.nom);
  assert.deepEqual(vueCreee.filtres, vue.filtres);
  assert.equal((await http(application.publique, '/vues')).statut, 404);
  const donneesPubliques = await http(application.publique, p, { connecte: false, racine });
  assert.doesNotMatch(donneesPubliques.texte, /Veille fictive|"vues"/);
  const cheminVue = '/' + vueCreee.id;
  assert.equal((await vues('/invalide', { ...valide, methode: 'DELETE' })).statut, 404);
  assert.equal((await vues('/' + 'a'.repeat(32), { ...valide, methode: 'DELETE' })).statut, 404);
  assert.equal((await vues(cheminVue, { methode: 'PATCH', origine: valide.origine, corps: { nom: 'Autre nom' } })).statut, 403);
  const renomme = await vues(cheminVue, { ...valide, methode: 'PATCH', corps: { nom: 'Autre nom' } });
  assert.equal(renomme.statut, 200);
  assert.equal(JSON.parse(renomme.texte).vues[0].nom, 'Autre nom');
  assert.equal((await vues(cheminVue, { methode: 'DELETE', origine: valide.origine })).statut, 403);
  const supprime = await vues(cheminVue, { ...valide, methode: 'DELETE' });
  assert.equal(supprime.statut, 200);
  assert.deepEqual(JSON.parse(supprime.texte).vues, []);
  const widget = JSON.parse((await http(application.admin)).texte);
  assert.equal(widget.demo, false);
  assert.equal(widget.sections.find(({ id }) => id === 'non-lus').elements[0].titre, a.titre);
  assert.equal(widget.sections.find(({ id }) => id === 'recents').elements[0].imageId, a.imageId);
  assert.equal((await http(application.admin, '/article/' + a.id, { ...valide, corps: { lu: true } })).statut, 200);
  assert.equal(JSON.parse((await http(application.admin, '/compteur')).texte).nonLus, 0);
  const exporte = await http(application.admin, '/abonnements.opml');
  assert.equal(exporte.statut, 200);
  assert.match(exporte.entetes, /content-disposition: attachment/i);
  assert.match(exporte.texte, /xmlUrl="https:\/\/journal\.example\/fil"/);
  const apercuSecond = await http(application.admin, '/apercu', { ...valide, corps: { url: 'https://journal.example/second' } });
  assert.equal(apercuSecond.statut, 200);
  const ajouteSecond = await http(application.admin, '/sources', { ...valide,
    corps: { apercu: JSON.parse(apercuSecond.texte).id, titre: 'Second', categorie: 'Nature' } });
  assert.equal(ajouteSecond.statut, 200);
  const [premier, second] = creerMoteur({ dossier, coffre: creerCoffre({ dossier, env: {} }) }).reglages().sources;
  const deplacer = '/sources/' + second.id + '/deplacer';
  assert.equal((await http(application.admin, deplacer, { origine: valide.origine, corps: { direction: -1 } })).statut, 403);
  assert.equal((await http(application.admin, deplacer, { ...valide, corps: { direction: '-1' } })).statut, 400);
  assert.equal((await http(application.admin, deplacer, { ...valide, corps: { direction: -1 } })).statut, 200);
  assert.deepEqual(creerMoteur({ dossier, coffre: creerCoffre({ dossier, env: {} }) }).reglages().sources.map((s) => s.id), [second.id, premier.id]);

  await t.test('le POST groupé passe par la porte des modules et le GET reste lisible en essai local', async () => {
    const corps = { ids: [a.id], lu: false };
    assert.equal((await http(application.admin, '/articles', { connecte: false, corps })).statut, 401);
    assert.equal((await http(sansMotDePasse.admin, '/articles', { connecte: false })).statut, 200);
  });

  await t.test('le marquage groupé exige une vraie session et ne modifie que les articles choisis', async () => {
    const articlesFictifs = ['b', 'c', 'd'].map((id) => article(id, 'https://journal.example/' + id)).join('');
    const moteurLot = creerMoteur({ dossier, coffre: creerCoffre({ dossier, env: {} }),
      telecharger: async (url) => ({ texte: rss(url.endsWith('/fil') ? articlesFictifs : ''), url }) });
    await moteurLot.collecter();
    const nonLus = async () => JSON.parse((await http(application.admin, '/articles?filtre=non-lus')).texte).articles.map(({ id }) => id);
    const [b, c, d] = await nonLus();
    assert.ok(b && c && d);
    const corps = { ids: [b, c], lu: true };
    const lot = (options = {}, serveur = application.admin) => http(serveur, '/articles', { ...valide, corps, ...options });

    assert.equal((await lot({ connecte: false })).statut, 401);
    assert.equal((await lot({ connecte: false, csrf: 'essai' }, sansMotDePasse.admin)).statut, 401);
    for (const origine of [undefined, 'https://localhost', 'http://autre.example']) {
      assert.equal((await lot({ origine })).statut, 403);
    }
    for (const csrf of [undefined, 'invalide']) assert.equal((await lot({ csrf })).statut, 403);
    assert.equal((await lot({}, application.publique)).statut, 405);
    for (const invalide of [{ ids: [], lu: true }, { ids: [b, b], lu: true }, { ids: [b, 42], lu: true },
      { ids: [b], lu: 'true' }, { ...corps, favori: true },
      { ids: Array.from({ length: 31 }, (_, i) => i.toString(16).padStart(32, '0')), lu: true }]) {
      assert.equal((await lot({ corps: invalide })).statut, 400);
    }
    assert.equal((await lot({ corps: { ids: [b, '0'.repeat(32)], lu: true } })).statut, 404);
    assert.deepEqual(await nonLus(), [b, c, d]);

    const lu = await lot();
    assert.equal(lu.statut, 200);
    assert.deepEqual(JSON.parse(lu.texte), { nonLus: 1 });
    assert.deepEqual(await nonLus(), [d]);
    assert.equal((await lot()).statut, 200, 'la répétition du même lot conserve son effet');
    assert.equal((await lot({ corps: { ...corps, lu: false } })).statut, 200);
    assert.deepEqual(await nonLus(), [b, c, d]);
  });
});

test('les vues enregistrent au plus vingt filtres et retrouvent les nouveaux articles', async (t) => {
  const { creerMoteur } = await chargerMoteur();
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-vues-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const url = 'https://journal.example/rss';
  let items = article('a', 'https://journal.example/a');
  const options = { dossier, horloge: () => maintenant, telecharger: async () => ({ url, texte: rss(items) }) };
  const moteur = creerMoteur(options);
  const [source] = moteur.abonner([{ url, titre: 'Journal', categorie: 'Nature' }]);
  const filtres = { source: source.id, categorie: 'Nature', recherche: 'CAFE', filtre: 'non-lus' };
  for (const invalide of [{ nom: ' ' }, { nom: 'x'.repeat(61) }, { nom: 'a\u0000' },
    { nom: 'Valide', filtres: { ...filtres, source: '1' } }, { nom: 'Valide', filtres: { ...filtres, recherche: 'a'.repeat(101) } },
    { nom: 'Valide', filtres: { ...filtres, url } }, { nom: 'Valide', filtres: { filtre: 'inconnu' } }]) {
    assert.throws(() => moteur.ajouterVue(invalide), { statut: 400 });
  }
  await moteur.collecter();
  const [vue] = moteur.ajouterVue({ nom: ' Suivi nature ', filtres });
  assert.equal(vue.nom, 'Suivi nature');
  assert.equal(moteur.lister(vue.filtres).articles.length, 1);
  const relu = creerMoteur(options);
  assert.deepEqual(relu.vues(), [vue]);
  items += article('b', 'https://journal.example/b');
  await relu.collecter();
  assert.equal(relu.lister(relu.vues()[0].filtres).articles.length, 2);
  for (let i = 1; i < 20; i++) relu.ajouterVue({ nom: 'Vue ' + i, filtres: {} });
  assert.throws(() => relu.ajouterVue({ nom: 'Vue en trop', filtres }), { statut: 409 });
  assert.equal(relu.vues().length, 20);
});

test('le texte de l’article élimine le balisage actif et préserve les paragraphes', async () => {
  const { lireFlux } = await chargerMoteur();
  const flux = rss('<item><title>&lt;b&gt;Titre&lt;/b&gt;</title><description><![CDATA[<style>.couleur { color: blue }</style><p>Un.</p><img src="https://journal.example/photo.jpg"><p>Deux.</p>]]></description></item>');
  const [a] = lireFlux(flux, 'https://journal.example/flux');
  assert.equal(a.titre, 'Titre');
  assert.equal(a.texte, 'Un.\n\nDeux.');
});

test('le transport contrôle chaque saut, refuse le quatrième et conserve le cache par URL', async () => {
  const { telechargerFlux } = await chargerMoteur();
  const resoudre = async () => [{ address: '93.184.216.34', family: 4 }];
  const journal = 'https://journal.example';
  let appels = 0;
  const cache = { url: journal + '/3', etag: '"edition"', modifie: 'Tue, 24 Nov 2026 09:00:00 GMT' };
  const resultat = await telechargerFlux(journal + '/0', cache, { resoudre, requete: async (url, { entetes }) => {
    const i = appels++;
    if (i === 3) {
      assert.equal(entetes['If-None-Match'], cache.etag);
      assert.equal(entetes['If-Modified-Since'], cache.modifie);
      return { statut: 304, entetes: {} };
    }
    assert.equal('If-None-Match' in entetes, false);
    return { statut: 302, entetes: { location: '/' + (i + 1) } };
  } });
  assert.equal(resultat, null);
  assert.equal(appels, 4);
  appels = 0;
  await assert.rejects(telechargerFlux(journal + '/0', {}, { resoudre, requete: async () =>
    ({ statut: 302, entetes: { location: '/' + ++appels } }) }));
  assert.equal(appels, 4);

  let resolutions = 0, connexions = 0;
  const surUnSaut = async () => [{ address: ++resolutions === 1 ? '93.184.216.34' : '127.0.0.1', family: 4 }];
  await assert.rejects(telechargerFlux(journal + '/0', {}, { resoudre: surUnSaut, requete: async (_u, { adresse }) => {
    connexions++;
    assert.equal(adresse.address, '93.184.216.34');
    return { statut: 302, entetes: { location: '/1' } };
  } }));
  assert.equal(resolutions, 2);
  assert.equal(connexions, 1);
});

test('le stockage garde 300 articles par chaîne hors favoris, et la purge s’applique même sur une réponse 304', async (t) => {
  const { creerMoteur } = await chargerMoteur();
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-retention-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  let date = maintenant, lot = 'anciens';
  const pubDate = (jours) => `<pubDate>${new Date(maintenant - jours * 86400_000).toUTCString()}</pubDate>`;
  const moteur = creerMoteur({ dossier, horloge: () => date, telecharger: async (url) => date !== maintenant ? null : { url, texte: rss(
    lot === 'anciens' ? Array.from({ length: 3 }, (_, i) => article('ancien-' + i, 'https://journal.example/ancien-' + i, pubDate(20 + i))).join('')
      : Array.from({ length: 301 }, (_, i) => article(i, 'https://journal.example/' + i)).join('')) } });
  const [source] = moteur.abonner([{ url: 'https://journal.example/flux', titre: 'Journal', categorie: '' }]);
  await moteur.collecter();
  // Les trois favoris sont les plus anciens : la limite les aurait supprimés en premier.
  const favoris = moteur.lister().articles.map(({ id }) => id);
  assert.equal(favoris.length, 3);
  for (const id of favoris) moteur.marquer(id, { favori: true });
  lot = 'nouveaux';
  await moteur.collecter();
  const fichier = join(dossier, 'actualites', 'actualites.sqlite');
  const compter = () => {
    const db = new DatabaseSync(fichier);
    try {
      return db.prepare(`SELECT count(*) FILTER (WHERE favori = 0) AS ordinaires, count(*) FILTER (WHERE favori = 1) AS favoris,
        (SELECT count(*) FROM articles_recherche) AS index_recherche FROM articles`).get();
    } finally { db.close(); }
  };
  assert.deepEqual({ ...compter() }, { ordinaires: 300, favoris: 3, index_recherche: 303 });
  assert.equal(moteur.compter(), 303);
  assert.equal(moteur.lister({ page: 10 }).articles.length, 3);
  // La rétention de 90 jours retire les articles ordinaires, jamais les favoris.
  date += 91 * 86400_000;
  await moteur.collecter();
  assert.deepEqual({ ...compter() }, { ordinaires: 0, favoris: 3, index_recherche: 3 });
  assert.deepEqual(moteur.lister({ filtre: 'favoris' }).articles.map(({ id }) => id).sort(), [...favoris].sort());
  // Une chaîne retirée garde ses favoris, même non lus, au-delà des 30 jours d’archive.
  moteur.supprimer(source.id);
  date += 31 * 86400_000;
  await moteur.collecter();
  assert.deepEqual({ ...compter() }, { ordinaires: 0, favoris: 3, index_recherche: 3 });
  const archives = moteur.lister({ filtre: 'favoris' }).articles;
  assert.deepEqual(archives.map(({ archive }) => archive), [true, true, true]);
  // Retirer l’étoile rend l’article à la purge ordinaire.
  moteur.marquer(archives[0].id, { favori: false });
  await moteur.collecter();
  assert.deepEqual({ ...compter() }, { ordinaires: 0, favoris: 2, index_recherche: 2 });
});

test('une base existante de plus de 300 articles par chaîne est ramenée à 300 sans toucher aux favoris', async (t) => {
  const { creerMoteur } = await chargerMoteur();
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-migration-300-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const options = { dossier, horloge: () => maintenant, telecharger: async () => null };
  const [premier, second] = creerMoteur(options).abonner([
    { url: 'https://journal.example/rss', titre: 'Journal', categorie: '' },
    { url: 'https://revue.example/rss', titre: 'Revue', categorie: '' }]);
  const fichier = join(dossier, 'actualites', 'actualites.sqlite');
  const db = new DatabaseSync(fichier);
  db.function('sans_accents', { deterministic: true }, (texte) => texte);   // fonction attendue par l’index de recherche
  try {
    // Base livrée avant la limite : 350 articles dans la première chaîne, dont les 4 plus anciens en favoris.
    const ajouter = db.prepare(`INSERT INTO articles (id, flux, identifiant, titre, texte, lien, date, favori, lu)
      VALUES (?, ?, ?, ?, '', ?, ?, ?, ?)`);
    for (let i = 0; i < 350; i++) ajouter.run('j' + i, premier.id, 'j' + i, 'Titre ' + i, 'https://journal.example/' + i, maintenant - i * 60_000, Number(i >= 346), i % 2);
    for (let i = 0; i < 20; i++) ajouter.run('r' + i, second.id, 'r' + i, 'Revue ' + i, 'https://revue.example/' + i, maintenant - i * 60_000, 0, 0);
    db.exec('PRAGMA user_version = 2');
  } finally { db.close(); }
  creerMoteur(options);
  const lecture = new DatabaseSync(fichier);
  try {
    const parFlux = lecture.prepare('SELECT flux, count(*) AS n, sum(favori) AS favoris, min(date) AS plusAncien FROM articles GROUP BY flux ORDER BY flux').all();
    assert.deepEqual(parFlux.map(({ n, favoris }) => [n, favoris]), [[304, 4], [20, 0]]);
    // Les 300 ordinaires gardés sont les plus récents.
    assert.equal(lecture.prepare('SELECT min(date) AS d FROM articles WHERE flux = ? AND favori = 0').get(premier.id).d, maintenant - 299 * 60_000);
    assert.equal(lecture.prepare('SELECT count(*) AS n FROM articles_recherche').get().n, 324);
    assert.equal(lecture.prepare('PRAGMA user_version').get().user_version, 3);
  } finally { lecture.close(); }
});

test('la découverte trouve le flux annoncé, propose son titre et préserve les paramètres', async () => {
  const { decouvrirFlux } = await chargerMoteur();
  const app = 'https://journal.example/';
  const adresse = app + 'emploi?a=b&c=d%2Ce';
  const html = '<html><head><title>Le journal</title><link rel="alternate" type="application/atom+xml" href="/emploi?a=b&amp;c=d%2Ce"></head><body></body></html>';
  const apercu = await decouvrirFlux(app, { telecharger: async (url) => url === app
    ? { url, type: 'text/html', texte: html }
    : { url, type: 'application/rss+xml', texte: rss(article('a')) } });
  assert.equal(apercu.url, adresse);
  assert.equal(apercu.titre, 'Le carnet');
  assert.equal(apercu.articles[0].titre, 'Marché & café');
});

test('un abonnement suspendu ne collecte plus et les articles lus restent 30 jours après son retrait', async (t) => {
  const { creerMoteur } = await chargerMoteur();
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-archives-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  let date = maintenant, appels = 0;
  const moteur = creerMoteur({ dossier, horloge: () => date, telecharger: async (url) => {
    appels++;
    return { url, texte: rss(article('a') + article('b', 'https://journal.example/b')) };
  } });
  const [flux] = moteur.abonner([{ url: 'https://journal.example/rss', titre: 'Journal', categorie: '' }]);
  await moteur.collecter();
  moteur.configurer(flux.id, { visible: true, suspendu: true });
  await moteur.collecter();
  assert.equal(appels, 1);
  const [a] = moteur.lister().articles;
  moteur.marquer(a.id, { lu: true });
  moteur.supprimer(flux.id);
  assert.equal(moteur.reglages().sources.length, 0);
  assert.deepEqual(moteur.lister().articles.map((e) => [e.id, e.archive]), [[a.id, true]]);
  date += 31 * 86400_000;
  await moteur.collecter();
  assert.equal(moteur.lister().articles.length, 0);
});

test('l’ajout confirme un aperçu de la même session et le plafond de 100 est transactionnel', async (t) => {
  const { creerMoteur } = await chargerMoteur();
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-plafond-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const moteur = creerMoteur({ dossier, decouvrir: async (url) => ({ url, titre: 'Emploi', articles: [] }) });
  const source = (i) => ({ titre: 'Journal ' + i, url: 'https://journal' + i + '.example/rss', categorie: '' });
  moteur.abonner(Array.from({ length: 99 }, (_, i) => source(i)));
  const url = 'https://emploi.example/rss?a=b&c=d%2Ce';
  const apercu = await moteur.previsualiser(url, 'session-a');
  assert.throws(() => moteur.validerApercu(apercu.id, 'session-b', { titre: '', categorie: '' }), { statut: 400 });
  moteur.validerApercu(apercu.id, 'session-a', { titre: '', categorie: '' });
  assert.throws(() => moteur.abonner([source(101)]), { statut: 409 });
  assert.equal(moteur.reglages().sources.length, 100);
  assert.equal(moteur.reglages().sources.find((s) => s.titre === 'Emploi').url, url);
});

test('la recherche combine titre, résumé, chaîne, sujet et état de lecture', async (t) => {
  const { creerMoteur } = await chargerMoteur();
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-recherche-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const items = (n, titre, resume = '') => `<item><guid>${n}</guid><title>${titre}</title><description>${resume}</description></item>`;
  const moteur = creerMoteur({ dossier, horloge: () => maintenant,
    telecharger: async (url) => ({ url, texte: rss(url.includes('deux.example')
      ? items('d', 'Été')
      : items('a', 'Marché d’ÉTÉ à 50 %_') + items('b', 'Bulletin', 'Le programme de l’été.') +
        items('c', 'Hiver à 50 XZ')) }),
  });
  const [source] = moteur.abonner([{ url: 'https://un.example/rss', titre: 'Un', categorie: 'Culture' }]);
  moteur.abonner([{ url: 'https://deux.example/rss', titre: 'Deux', categorie: 'Sport' }]);
  await moteur.collecter();
  const titres = (filtres) => moteur.lister(filtres).articles.map((a) => a.titre).sort();
  assert.deepEqual(titres({ recherche: 'ETE', source: source.id, categorie: 'Culture' }), ['Bulletin', 'Marché d’ÉTÉ à 50 %_']);
  assert.deepEqual(titres({ recherche: '%_' }), ['Marché d’ÉTÉ à 50 %_']);
  assert.deepEqual(titres({ recherche: '%' }), ['Marché d’ÉTÉ à 50 %_']);
  assert.deepEqual(titres({ recherche: '50 %_' }), ['Marché d’ÉTÉ à 50 %_']);
  assert.deepEqual(titres({ recherche: 'absent' }), []);
  assert.deepEqual(titres({ recherche: "' OR 1=1 --" }), []);
  assert.throws(() => moteur.lister({ recherche: 'a'.repeat(101) }), { statut: 400 });
  const selection = { recherche: 'été', filtre: 'non-lus', source: source.id, categorie: 'Culture' };
  const avant = moteur.lister(selection);
  assert.equal(avant.nonLusSelection, 2);
  moteur.marquer(avant.articles[0].id, { lu: true });
  assert.equal(moteur.lister(selection).nonLusSelection, 1);
  moteur.marquerTout(selection);
  assert.equal(moteur.compter(), 2);
  assert.deepEqual(titres(selection), []);
});

test('la migration recherche indexe les articles existants et suit leurs modifications et purges', async (t) => {
  const { creerMoteur } = await chargerMoteur();
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-index-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  let date = maintenant;
  const url = 'https://journal.example/rss';
  let titre = 'Déjà disponible';
  const options = { dossier, horloge: () => date,
    telecharger: async () => ({ url, texte: rss(`<item><guid>article</guid><title>${titre}</title></item>`) }),
  };
  const ancien = creerMoteur(options);
  const [source] = ancien.abonner([{ url, titre: 'Journal', categorie: '' }]);
  // Reconstitue le schéma livré avant la recherche, avec un article existant.
  const db = new DatabaseSync(join(dossier, 'actualites', 'actualites.sqlite'));
  try {
    db.exec(`DROP TRIGGER articles_recherche_ajout; DROP TRIGGER articles_recherche_retrait;
      DROP TRIGGER articles_recherche_modification; DROP INDEX articles_non_lus;
      DROP TABLE articles_recherche; PRAGMA user_version = 1`);
  } finally { db.close(); }
  await ancien.collecter();
  const moteur = creerMoteur(options);
  assert.equal(moteur.lister({ recherche: 'deja' }).articles.length, 1);
  titre = 'Nouvelle édition';
  await moteur.collecter();
  assert.deepEqual(moteur.lister({ recherche: 'deja' }).articles, []);
  assert.equal(moteur.lister({ recherche: 'edition' }).articles.length, 1);
  date += 91 * 86_400_000;
  moteur.configurer(source.id, { visible: true, suspendu: true });
  await moteur.collecter();
  const lecture = new DatabaseSync(join(dossier, 'actualites', 'actualites.sqlite'));
  try {
    assert.equal(lecture.prepare('SELECT count(*) AS n FROM articles_recherche').get().n, 0);
  } finally { lecture.close(); }
});
