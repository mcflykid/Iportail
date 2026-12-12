import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Duplex } from 'node:stream';
import test from 'node:test';
import { creerMoteur } from '../outils/actualites-volume.mjs';
import { telechargerMiniature, TAILLE_IMAGE } from '../modules/actualites/serveur/reseau.js';
import { projectionPublique, valider } from '../server/disposition.js';
import { creerApplication } from './serveur-fixture.mjs';

async function http(serveur, chemin, methode = 'GET', { cookie, csrf, corps } = {}) {
  const blocs = [];
  const socket = new Duplex({ read() {}, write(bloc, _, finir) { blocs.push(bloc); finir(); } });
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
  const fin = once(socket, 'finish');
  serveur.emit('connection', socket);
  const envoi = corps === undefined ? '' : JSON.stringify(corps);
  const entetesRequete = [`${methode} ${chemin} HTTP/1.1`, 'Host: localhost', 'Origin: http://localhost', 'Connection: close'];
  if (cookie) entetesRequete.push('Cookie: ' + cookie);
  if (csrf) entetesRequete.push('X-CSRF: ' + csrf);
  if (envoi) entetesRequete.push('Content-Type: application/json', 'Content-Length: ' + Buffer.byteLength(envoi));
  socket.push(Buffer.from(entetesRequete.join('\r\n') + '\r\n\r\n' + envoi));
  await fin;
  socket.destroy();
  const brut = Buffer.concat(blocs), separateur = brut.indexOf('\r\n\r\n');
  const entetes = brut.toString('utf8', 0, separateur);
  return { statut: Number(entetes.split(' ')[1]), entetes, corps: brut.subarray(separateur + 4) };
}

test('la disposition publique accepte les deux formats et projette une configuration vide', () => {
  const d = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));
  d.widgets.journal = { type: 'prive-actualites', label: 'Actualités', config: { abonnement: 'https://journal.example/rss', lecture: true } };
  const element = { type: 'widget', id: 'journal', col: 0, lig: 0 };
  d.pages.push({ id: 'titres-publics', prive: false, elements: [element] });
  for (const [w, h] of [[4, 2], [4, 4]]) {
    Object.assign(element, { w, h });
    const v = valider(d);
    assert.equal(v.ok, true, JSON.stringify(v.erreurs));
  }
  d.widgets.journal.type = 'actualites';
  d.reglages.actualites = { url: 'https://journal.example/rss' };
  assert.equal(valider(d).disposition.reglages.actualites, undefined);
  const p = projectionPublique(d);
  assert.deepEqual(p.widgets.journal, { type: 'actualites', label: 'Actualités', config: {} });
  assert.doesNotMatch(JSON.stringify(p), /journal\.example|abonnement/);
  element.h = 3;
  assert.equal(valider(d).ok, false);
  Object.assign(element, { w: 2, h: 2 });
  assert.equal(valider(d).ok, false);
});

test('la route publique est bornée, filtre les données du moteur et sert uniquement ses images', async (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-publiques-'));
  let maintenant = Date.UTC(2026, 10, 24);
  const horloge = () => maintenant;
  const rp = '/api/actualites';
  const visible = 'https://journal.example/rss?token=cle-simulee';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a37cAAAAASUVORK5CYII=', 'base64');
  let imagesCollectees = 0;
  const options = { horloge,
    resoudre: async (hote) => [{ address: hote === 'intranet.example' ? '10.20.30.3' : '8.8.8.8', family: 4 }],
    telechargerImage: async () => { imagesCollectees++; return { type: 'image/png', octets: png }; },
    telecharger: async (url) => {
      const items = url === visible ? Array.from({ length: 245 }, (_, i) => {
        const lien = ['https://intranet.example/article', 'https://journal.example/rss', 'http://journal.example/article'][i]
          ?? 'https://journal.example/article-' + i + '?token=cle-simulee';
        return `<item><guid>${i}</guid><title>cle-simulee ${'Titre'.repeat(40)} ${i}</title><link>${lien}</link>
          <enclosure type="image/png" url="https://img.example/photo-${i}.png" />
          <description><![CDATA[<p>Le journal est disponible.</p><p>journal.example/rss?token=masque puis cle-simulee et https://cache.example/rss.</p>]]></description>
          <pubDate>${new Date(maintenant - i * 60000).toUTCString()}</pubDate></item>`;
      }).join('') : '<item><title>ARTICLE-MASQUE</title><link>https://journal.example/masque</link></item>';
      return { url, texte: '<rss version="2.0"><channel>' + items + '</channel></rss>' };
    },
  };
  const publicSeul = creerApplication({ dossierDonnees: dossier, env: { ROLE: 'public' }, journal() {} });
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const demo = await http(publicSeul.publique, rp);
  assert.equal(demo.statut, 200);
  assert.equal(JSON.parse(demo.corps).demo, true);
  assert.ok(JSON.parse(demo.corps).elements.length > 0);
  const demoApp = JSON.parse((await http(publicSeul.publique, rp + '?vue=app')).corps);
  assert.match(demoApp.articles[0].id, /^[a-f0-9]{24}$/);
  assert.equal((await http(publicSeul.publique, rp + '/article/' + demoApp.articles[0].id)).statut, 200);
  const moteur = creerMoteur({ dossier, ...options });
  moteur.abonner([
    { url: visible, titre: 'Journal '.repeat(13), categorie: 'Publique' },
    { url: 'https://cache.example/rss', titre: 'Source masquée', categorie: 'Categorie-confidentielle' },
  ]);
  moteur.configurerCategorie('Categorie-confidentielle', false);
  const application = creerApplication({ modulesActifs: ['actualites'], dossierDonnees: dossier, env: { DEV: '1' }, journal() {}, actualites: options });
  t.after(async () => { application.admin.emit('close'); await application.supervision.arreter(); });
  // Démarrage du moteur par le même événement que l’écoute d’administration.
  Object.defineProperty(application.admin, 'listening', { value: true });
  application.admin.emit('listening');
  let r;
  for (let essai = 0; essai < 25; essai++) {
    r = await http(application.publique, rp);
    if (r.statut === 200 && JSON.parse(r.corps).elements.some(({ imageId }) => imageId)) break;
    await new Promise((finir) => setImmediate(finir));
  }
  assert.equal(r.statut, 200);
  const liste = JSON.parse(r.corps);
  assert.equal(liste.demo, false);
  assert.equal(liste.elements.length, 12);
  for (const article of liste.elements) {
    assert.deepEqual(Object.keys(article).sort(), ['date', 'imageId', 'lien', 'source', 'titre']);
    assert.ok(article.titre.length <= 160 && article.source.length <= 80);
    assert.equal(new Date(article.date).toISOString(), article.date);
    assert.match(article.lien, /^https:\/\/journal\.example\/article-/);
  }
  const contenuPrive = /cle-simulee|\/rss|intranet|ARTICLE-MASQUE|Categorie-confidentielle|Le journal est disponible|token=masque/;
  assert.doesNotMatch(String(r.corps), contenuPrive);
  const applicationPublique = JSON.parse((await http(application.publique, rp + '?vue=app')).corps);
  assert.equal(applicationPublique.articles.length, 240);
  const rechercher = async (terme) => JSON.parse((await http(application.publique,
    rp + '?vue=app&recherche=' + encodeURIComponent(terme))).corps);
  assert.equal((await rechercher('JOURNAL EST DISPONÍBLE')).total, 240);
  for (const terme of ['ARTICLE-MASQUE', 'cle-simulee', 'cache.example']) {
    const resultat = await rechercher(terme);
    assert.deepEqual(resultat.articles, []);
    assert.equal(resultat.total, 0);
  }
  assert.equal((await http(application.publique, rp + '?vue=app&recherche=' + 'a'.repeat(101))).statut, 400);

  assert.deepEqual(applicationPublique.categories, ['Publique']);
  assert.equal(applicationPublique.sources.length, 1);
  const premier = applicationPublique.articles[0];
  assert.match(premier.id, /^[a-f0-9]{24}$/);
  assert.equal(premier.lien, null);
  assert.deepEqual(Object.keys(premier).sort(), ['date', 'id', 'imageId', 'lien', 'source', 'sourceId', 'titre']);
  assert.doesNotMatch(JSON.stringify(applicationPublique), contenuPrive);
  const cheminArticle = rp + '/article/' + premier.id;
  const detail = await http(application.publique, cheminArticle);
  assert.equal(detail.statut, 200);
  const article = JSON.parse(detail.corps);
  assert.deepEqual(Object.keys(article).sort(), [...Object.keys(premier), 'texte'].sort());
  assert.match(article.texte, /Le journal est disponible/);
  assert.doesNotMatch(article.texte, /cle-simulee|\/rss|<p>|token=masque/);
  assert.equal((await http(application.publique, cheminArticle, 'HEAD')).corps.length, 0);
  assert.equal((await http(application.publique, cheminArticle, 'POST')).statut, 405);
  assert.equal((await http(application.publique, rp + '/article/' + '0'.repeat(24))).statut, 404);
  assert.ok(r.corps.length < 50_000);
  assert.equal((await http(application.publique, rp, 'HEAD')).corps.length, 0);
  for (const methode of ['POST', 'PUT', 'DELETE', 'OPTIONS']) assert.equal((await http(application.publique, rp, methode)).statut, 405);
  for (const chemin of ['/admin/api/prive/actualites', '/admin/api/prive/actualites/articles']) {
    assert.equal((await http(application.publique, chemin)).statut, 404);
  }
  const apiPrivee = '/admin/api/prive/actualites/';
  for (const chemin of ['sources', 'sources/1', 'sources/1/deplacer', 'sources/1/supprimer', 'apercu', 'categories',
    'article/' + 'b'.repeat(32), 'tout-lire']) {
    assert.equal((await http(application.admin, apiPrivee + chemin, 'POST')).statut, 401, chemin);
    assert.equal((await http(application.publique, apiPrivee + chemin, 'POST')).statut, 405, chemin);
  }
  for (const chemin of ['abonnements.opml', 'reglages', 'image/' + premier.imageId]) {
    assert.equal((await http(application.admin, apiPrivee + chemin)).statut, 401, chemin);
    assert.equal((await http(application.publique, apiPrivee + chemin)).statut, 404, chemin);
  }
  const id = liste.elements[0].imageId;
  assert.match(id, /^[a-f0-9]{24}$/);
  const image = await http(application.publique, rp + '/image/' + id);
  assert.equal(image.statut, 200);
  assert.match(image.entetes, /Content-Type: image\/png/i);
  assert.deepEqual(image.corps, png);
  const tete = await http(application.publique, rp + '/image/' + id, 'HEAD');
  assert.equal(tete.statut, 200);
  assert.equal(tete.corps.length, 0);
  assert.equal((await http(application.publique, rp + '/image/' + id, 'POST')).statut, 405);
  const avant = imagesCollectees;
  assert.equal((await http(application.publique, rp + '/image/' + '0'.repeat(24))).statut, 404);
  assert.equal(imagesCollectees, avant);
  const avantCache = await http(application.publique, rp);
  assert.deepEqual(avantCache.corps, r.corps);
  maintenant += 120_001;
  assert.equal((await http(application.publique, rp + '/image/' + id)).statut, 404);
  const { jeton } = application.auth.creerSession();
  const cookie = application.auth.nomCookie + '=' + jeton;
  const { csrf } = application.auth.session({ headers: { cookie } });
  assert.equal((await http(application.admin, apiPrivee + 'categories', 'POST',
    { cookie, csrf, corps: { nom: 'Publique', visible: false } })).statut, 200);
  assert.equal((await http(application.publique, cheminArticle)).statut, 404);
  const masquee = JSON.parse((await http(application.publique, rp + '?vue=app')).corps);
  assert.deepEqual(masquee, { demo: false, articles: [], sources: [], categories: [] });
});

test('un stockage Actualités défectueux donne un 503 sobre', async (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-publiques-erreur-'));
  mkdirSync(join(dossier, 'actualites'));
  writeFileSync(join(dossier, 'actualites', 'actualites.sqlite'), 'base invalide');
  const app = creerApplication({ modulesActifs: ['actualites'], dossierDonnees: dossier, env: { DEV: '1' }, journal() {} });
  t.after(async () => { app.admin.emit('close'); await app.supervision.arreter(); rmSync(dossier, { recursive: true, force: true }); });
  app.admin.emit('listening');
  const r = await http(app.publique, '/api/actualites');
  assert.equal(r.statut, 503);
  assert.deepEqual(JSON.parse(r.corps), { erreur: 'Indisponible' });
});

test('la collecte des miniatures exige une adresse publique, refuse les redirections et vérifie le raster', async () => {
  const url = 'https://images.example/une.png';
  const resoudre = async () => [{ address: '8.8.8.8', family: 4 }];
  let appels = 0;
  const requete = async (_, options) => {
    appels++;
    assert.equal(options.adresse.address, '8.8.8.8');
    assert.ok(options.signal instanceof AbortSignal);
    return { statut: 302, entetes: { location: 'https://images.example/autre.png' } };
  };
  await assert.rejects(telechargerMiniature(url, {
    resoudre: async () => [{ address: '10.20.30.1', family: 4 }], requete,
  }));
  assert.equal(appels, 0);
  assert.equal(await telechargerMiniature(url, { resoudre, requete }), null);
  assert.equal(appels, 1);
  for (const [type, octets] of [['image/svg+xml', Buffer.alloc(20)], ['image/png', Buffer.alloc(20)], ['image/webp', Buffer.alloc(TAILLE_IMAGE + 1)]]) {
    assert.equal(await telechargerMiniature(url, { resoudre, requete: async () => ({ statut: 200, type, octets }) }), null);
  }
});

test('#744 : une photo de 2 Mio ou un type déclaré approximatif restent acceptés si les octets sont bien une image', async () => {
  const url = 'https://images.example/une';
  const resoudre = async () => [{ address: '8.8.8.8', family: 4 }];
  const jpeg = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(2 * 1024 * 1024)]);
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40)]);
  // Le faux transport applique la liste de types et la taille maximale que le téléchargement lui demande.
  const servir = (type, octets) => async (_, options) => {
    if (!options.types.has(type)) throw new Error('type refusé');
    return { statut: 200, type, octets };
  };
  assert.ok(TAILLE_IMAGE >= 3 * 1024 * 1024);
  assert.deepEqual(await telechargerMiniature(url, { resoudre, requete: servir('image/jpeg', jpeg) }), { type: 'image/jpeg', octets: jpeg });
  assert.equal((await telechargerMiniature(url, { resoudre, requete: servir('image/jpg', jpeg) }))?.type, 'image/jpeg');
  assert.equal((await telechargerMiniature(url, { resoudre, requete: servir('application/octet-stream', png) }))?.type, 'image/png');
  assert.equal((await telechargerMiniature(url, { resoudre, requete: servir('binary/octet-stream', png) }))?.type, 'image/png');
  // Le type déclaré ne suffit jamais : des octets qui ne sont pas une image restent refusés.
  assert.equal(await telechargerMiniature(url, { resoudre, requete: servir('application/octet-stream', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')) }), null);
  assert.equal((await telechargerMiniature(url, { resoudre, requete: servir('image/jpeg', png) }))?.type, 'image/png');
  await assert.rejects(telechargerMiniature(url, { resoudre, requete: servir('text/html', png) }));
});
