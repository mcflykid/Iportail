// Article complet (#872), sur des pages et des flux fictifs : extraction, contrôle du flux, transport et repli.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerMoteur } from '../modules/actualites/serveur/index.js';
import { extraireArticle, fluxDejaComplet, texteDesBlocs } from '../modules/actualites/serveur/extraction.js';
import { requeteEpinglee, telechargerArticleComplet } from '../modules/actualites/serveur/reseau.js';

const resoudre = async () => [{ address: '93.184.216.34', family: 4 }];
const base = 'https://journal.example/2026/12/article-fictif';
const phrase = (n) => `Phrase fictive numéro ${n}, assez longue pour ressembler à un vrai paragraphe d’article, avec des virgules, des détails et une conclusion.`;
const paragraphes = (n, debut = 0) => Array.from({ length: n }, (_, i) => `<p>${phrase(debut + i)} ${phrase(debut + i + 100)}</p>`).join('\n');

const ARTICLE_SIMPLE = `<!doctype html><html><head><title>Titre fictif</title><script>alert(1)</script></head><body>
<article><h1>Titre fictif</h1>
${paragraphes(3)}
<h2>Un intertitre</h2>
<p>Texte avec un <a href="/ailleurs">lien</a> et des <strong>mots forts</strong> &amp; une entité.</p>
<figure><img src="/images/photo.jpg" width="800" alt="Photo"><figcaption>Légende de la photo</figcaption></figure>
<img data-src="https://cdn.example/paresseuse.webp" src="data:image/gif;base64,R0lGOD">
<img src="https://cdn.example/pixel.gif" width="1" height="1">
<img src="http://cdn.example/non-chiffree.jpg">
${paragraphes(2, 10)}
</article></body></html>`;

const PAGE_ENCOMBREE = `<html><body>
<header><nav><ul><li><a href="/">Accueil</a></li><li><a href="/tech">Menu Tech</a></li></ul></nav></header>
<div class="banniere-pub ad">Publicité fictive à retirer</div>
<aside class="sidebar">Les plus lus du moment, colonne de côté</aside>
<div id="contenu" class="main-content">
  <div class="share-buttons">Partager sur un réseau fictif</div>
  <div class="entry-content">
    ${paragraphes(4)}
    <div class="outbrain">Recommandé pour vous : contenu sponsorisé</div>
    <p><a href="/lire-aussi">Lire aussi : un autre article fictif très cliquable</a></p>
    ${paragraphes(2, 20)}
  </div>
  <section class="comments"><p>${phrase(99)} Commentaire d’un lecteur fictif à retirer.</p></section>
</div>
<div style="display:none">${phrase(77)} Texte caché à retirer.</div>
<footer>Mentions de pied de page fictives</footer>
<script>document.write('piège')</script><style>p{color:red}</style><iframe src="https://pub.example/"></iframe>
</body></html>`;

test('extraction : article simple, paragraphes, intertitre et images publiques HTTPS seulement', () => {
  const blocs = extraireArticle(ARTICLE_SIMPLE, base);
  assert.ok(blocs, 'contenu extrait');
  const texte = texteDesBlocs(blocs);
  assert.match(texte, /Phrase fictive numéro 0/);
  assert.match(texte, /Texte avec un lien et des mots forts & une entité\./);
  assert.ok(!texte.includes('alert'), 'aucun script');
  assert.ok(!blocs.some((b) => b.h === 'Titre fictif'), 'le titre de la page n’est pas répété');
  assert.ok(blocs.some((b) => b.h === 'Un intertitre'));
  assert.deepEqual(blocs.filter((b) => b.img).map((b) => b.img),
    ['https://journal.example/images/photo.jpg', 'https://cdn.example/paresseuse.webp']);
  for (const b of blocs) assert.deepEqual(Object.keys(b).length, 1, 'un bloc = un seul champ (p, h ou img)');
});

test('extraction : menus, publicités, partages, commentaires, textes cachés et scripts sont retirés', () => {
  const blocs = extraireArticle(PAGE_ENCOMBREE, base);
  assert.ok(blocs);
  const texte = texteDesBlocs(blocs);
  assert.match(texte, /Phrase fictive numéro 0/);
  assert.match(texte, /Phrase fictive numéro 20/);
  for (const intrus of ['Menu Tech', 'Publicité', 'Les plus lus', 'Partager', 'sponsorisé', 'Lire aussi', 'Commentaire',
    'caché', 'Mentions de pied', 'piège', 'color:red']) assert.ok(!texte.includes(intrus), intrus);
});

test('extraction : une page sans contenu exploitable ne donne rien', () => {
  assert.equal(extraireArticle('<html><body><nav>Menu</nav><p>Trop court.</p></body></html>', base), null);
  assert.equal(extraireArticle('', base), null);
  assert.equal(extraireArticle('<html><body><script>' + 'x'.repeat(5000) + '</script></body></html>', base), null);
});

test('extraction : HTML piégé traité en temps borné', () => {
  const debut = performance.now();
  extraireArticle('<'.repeat(400_000), base);
  extraireArticle('<div>'.repeat(200_000) + paragraphes(5), base);
  extraireArticle('<p class="' + 'a'.repeat(500_000), base);
  extraireArticle('<!--' + '-'.repeat(500_000), base);
  assert.ok(performance.now() - debut < 4000, 'moins de 4 s pour 4 pages piégées');
  const profond = extraireArticle('<div>'.repeat(5000) + paragraphes(4), base);
  assert.ok(profond && texteDesBlocs(profond).includes('Phrase fictive numéro 0'));
});

test('extraction : texte et images bornés', () => {
  const enorme = '<article>' + paragraphes(2000) + '<img src="https://cdn.example/a.jpg">'.repeat(1).replace('a.jpg', 'x.jpg') +
    Array.from({ length: 40 }, (_, i) => `<img src="https://cdn.example/${i}.jpg">`).join('') + '</article>';
  const blocs = extraireArticle(enorme, base);
  assert.ok(texteDesBlocs(blocs).length <= 30_000);
  assert.ok(blocs.filter((b) => b.img).length <= 12);
});

test('contrôle du flux : complet quand la plupart des articles dépassent 1 500 caractères', async () => {
  let telechargements = 0;
  const telecharger = async () => { telechargements++; return null; };
  const longs = Array.from({ length: 5 }, (_, i) => ({ texte: 'x'.repeat(i === 0 ? 200 : 2500), lien: base }));
  assert.equal(await fluxDejaComplet(longs, { telecharger }), true);
  assert.equal(telechargements, 0, 'aucune page téléchargée pour un flux complet');
});

test('contrôle du flux : un résumé court est comparé à la page de l’article', async () => {
  const courts = [{ texte: 'Résumé fictif coupé en plein mo', lien: base, date: 2 }, { texte: 'Autre', lien: base + '-2', date: 1 }];
  const pages = [];
  const telecharger = async (lien) => { pages.push(lien); return { url: lien, texte: ARTICLE_SIMPLE }; };
  assert.equal(await fluxDejaComplet(courts, { telecharger }), false);
  assert.deepEqual(pages, [base], 'un seul article témoin, le plus récent');
  // Le flux contient déjà presque tout le texte de la page : complet.
  const texteComplet = texteDesBlocs(extraireArticle(ARTICLE_SIMPLE, base));
  assert.equal(await fluxDejaComplet([{ texte: texteComplet, lien: base }], { telecharger }), true);
  // Page illisible : on garde l’option active (résumé).
  assert.equal(await fluxDejaComplet(courts, { telecharger: async () => { throw new Error('hors ligne'); } }), false);
  assert.equal(await fluxDejaComplet([], { telecharger }), null, 'flux vide : contrôle reporté');
});

test('transport : adresse locale et redirection vers le réseau local refusées', async () => {
  let connexions = 0;
  const requete = async () => { connexions++; return { statut: 200, type: 'text/html', texte: ARTICLE_SIMPLE, entetes: {} }; };
  for (const adresse of ['http://127.0.0.1/a', 'https://192.168.1.20/a', 'http://[::1]/a', 'https://nas.local/a',
    'http://localhost/a', 'file:///etc/passwd', 'https://utilisateur:secret@journal.example/a'])
    await assert.rejects(telechargerArticleComplet(adresse, { resoudre, requete }), (e) => e.statut === 400, adresse);
  await assert.rejects(telechargerArticleComplet(base, { requete, resoudre: async () => [{ address: '10.0.0.8', family: 4 }] }),
    (e) => e.statut === 400, 'nom public qui pointe vers le réseau local');
  assert.equal(connexions, 0);
  const redirection = (location) => async (url) => url.href === base ? { statut: 302, entetes: { location } } : requete();
  for (const location of ['http://192.168.1.1/admin', 'http://169.254.169.254/latest', 'https://intranet.lan/'])
    await assert.rejects(telechargerArticleComplet(base, { resoudre, requete: redirection(location) }), (e) => e.statut === 400, location);
  assert.equal(connexions, 0, 'la destination locale n’est jamais contactée');
  const suivie = await telechargerArticleComplet(base, { resoudre, requete: redirection('https://journal.example/autre') });
  assert.equal(suivie.url, 'https://journal.example/autre');
  let sauts = 0;
  await assert.rejects(telechargerArticleComplet(base, { resoudre,
    requete: async (url) => { sauts++; return { statut: 301, entetes: { location: url.href + 'x' } }; } }));
  assert.equal(sauts, 4, 'trois redirections au plus');
});

test('transport : délai dépassé et limite de débit', async () => {
  const bloquee = (_url, { signal }) => new Promise((_, rejeter) => signal.addEventListener('abort', () => rejeter(signal.reason)));
  const debut = performance.now();
  await assert.rejects(telechargerArticleComplet(base, { resoudre, requete: bloquee, delai: 50 }));
  assert.ok(performance.now() - debut < 2000);
  await assert.rejects(telechargerArticleComplet(base, { resoudre, requete: async () => ({ statut: 429, entetes: { 'retry-after': '60' } }) }),
    (e) => e.statut === 429 && e.reessayerApres === 60_000);
  assert.equal(await telechargerArticleComplet(base, { resoudre, requete: async () => ({ statut: 404, entetes: {} }) }), null);
});

test('transport épinglé : réponse trop volumineuse, type refusé et délai, sur un serveur local fictif', async (t) => {
  const serveur = createServer((req, res) => {
    if (req.url === '/gros') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      const bloc = Buffer.alloc(256 * 1024, 'a');
      for (let i = 0; i < 12; i++) res.write(bloc);
      res.end();
    } else if (req.url === '/image') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end('x');
    } else if (req.url === '/lent') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.write('<p>début');
    } else {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(ARTICLE_SIMPLE);
    }
  });
  await new Promise((r) => serveur.listen(0, '127.0.0.1', r));
  t.after(() => { serveur.closeAllConnections(); serveur.close(); });
  const port = serveur.address().port;
  const adresse = { address: '127.0.0.1', family: 4 };
  const types = new Set(['text/html']);
  const appel = (chemin, delai = 3000) => requeteEpinglee(new URL(`http://page.example:${port}${chemin}`),
    { adresse, signal: AbortSignal.timeout(delai), entetes: {}, types });
  assert.match((await appel('/ok')).texte, /Titre fictif/);
  await assert.rejects(appel('/gros'), /trop volumineux/);
  await assert.rejects(appel('/image'), /invalide/);
  await assert.rejects(appel('/lent', 200));
});

function moteurFictif(t, { pages = {}, flux }) {
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-complet-'));
  const demandes = [];
  const moteur = creerMoteur({ dossier, resoudre,
    telecharger: async (url) => ({ url, texte: flux() }),
    telechargerArticle: async (lien) => {
      demandes.push(lien);
      const page = pages[lien];
      if (page instanceof Error) throw page;
      return page === undefined ? null : { url: lien, texte: page };
    },
    telechargerLogo: async () => null, telechargerPage: async () => null, telechargerImage: async () => null });
  t.after(() => { moteur.arreter(); rmSync(dossier, { recursive: true, force: true }); });
  return { moteur, demandes };
}
const item = (n, texte, lien = `https://journal.example/a${n}`) =>
  `<item><guid>${n}</guid><title>Article ${n}</title><link>${lien}</link><pubDate>${new Date(Date.now() - n * 60_000).toUTCString()}</pubDate><description>${texte}</description></item>`;

test('collecte : contrôle unique à la mise à jour, extraction gardée avec l’article, repli sur le résumé', async (t) => {
  const pages = { 'https://journal.example/a1': ARTICLE_SIMPLE, 'https://journal.example/a2': new Error('délai dépassé'),
    'https://journal.example/a3': '<html><body><p>Vide.</p></body></html>' };
  const { moteur, demandes } = moteurFictif(t, { pages,
    flux: () => `<rss version="2.0"><channel><title>J</title>${item(1, 'Résumé un')}${item(2, 'Résumé deux')}${item(3, 'Résumé trois')}</channel></rss>` });
  moteur.abonner([{ url: 'https://journal.example/rss', titre: 'Journal', categorie: '' }]);
  assert.equal(moteur.reglages().sources[0].fluxComplet, null, 'contrôle en attente');
  assert.equal(moteur.reglages().sources[0].articleComplet, true, 'activé par défaut');
  await moteur.collecter();
  const [source] = moteur.reglages().sources;
  assert.equal(source.fluxComplet, false);
  const articles = moteur.lister({}).articles;
  const lire = (titre) => moteur.lire(articles.find((a) => a.titre === titre).id);
  const un = lire('Article 1');
  assert.match(texteDesBlocs(un.blocs), /Phrase fictive numéro 0/);
  assert.ok(un.blocs.some((b) => /^[a-f0-9]{24}$/.test(b.image ?? '')), 'image servie par le relais');
  assert.ok(!JSON.stringify(un).includes('cdn.example'), 'aucune adresse d’image envoyée au navigateur');
  assert.equal(lire('Article 2').blocs, undefined);
  assert.equal(lire('Article 2').texte, 'Résumé deux');
  assert.equal(lire('Article 3').completIndisponible, true, 'page sans contenu : mention discrète');
  assert.equal(lire('Article 2').completIndisponible, undefined, 'échec réseau : nouvelle tentative au cycle suivant');
  const avant = demandes.length;
  await moteur.collecter();
  assert.deepEqual(demandes.slice(avant), ['https://journal.example/a2'], 'la page lue n’est pas retéléchargée');
  assert.equal(lire('Article 2').completIndisponible, true);
  await moteur.collecter();
  assert.equal(demandes.length, avant + 1, 'deux essais au plus');
});

test('collecte : flux déjà complet, option grisée et aucune page téléchargée', async (t) => {
  const long = 'Texte complet fictif. '.repeat(120);
  const { moteur, demandes } = moteurFictif(t, {
    flux: () => `<rss version="2.0"><channel><title>J</title>${item(1, long)}${item(2, long)}${item(3, long)}</channel></rss>` });
  moteur.abonner([{ url: 'https://journal.example/rss', titre: 'Journal', categorie: '' }]);
  await moteur.collecter();
  assert.equal(moteur.reglages().sources[0].fluxComplet, true);
  assert.deepEqual(demandes, []);
});

test('réglage : désactivé par source, puis vérifié de nouveau à la demande', async (t) => {
  let texte = 'Résumé court';
  const { moteur, demandes } = moteurFictif(t, { pages: { 'https://journal.example/a1': ARTICLE_SIMPLE },
    flux: () => `<rss version="2.0"><channel><title>J</title>${item(1, texte)}</channel></rss>` });
  moteur.abonner([{ url: 'https://journal.example/rss', titre: 'Journal', categorie: '' }]);
  const [{ id }] = moteur.reglages().sources;
  moteur.configurer(id, { visible: true, articleComplet: false });
  assert.equal(moteur.reglages().sources[0].articleComplet, false);
  assert.throws(() => moteur.configurer(id, { visible: true, articleComplet: 'oui' }), (e) => e.statut === 400);
  await moteur.collecter();
  assert.ok(!demandes.includes('https://journal.example/a1') || demandes.length === 1, 'au plus la page témoin du contrôle');
  const avant = demandes.length;
  await moteur.collecter();
  assert.equal(demandes.length, avant, 'option désactivée : aucune extraction');
  texte = 'Texte complet fictif. '.repeat(120);
  const verifiee = await moteur.verifierSource(id);
  assert.equal(verifiee.fluxComplet, true);
  await assert.rejects(moteur.verifierSource(999), (e) => e.statut === 404);
});

test('mise à jour : une base existante relit ses flux en entier une fois pour contrôler chaque source', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const { ouvrirStockage } = await import('../modules/actualites/serveur/stockage.js');
  const { cheminsDonnees } = await import('../server/chemins-donnees.js');
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-complet-migration-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const base = ouvrirStockage(dossier, Date.now);
  base.abonner([{ url: 'https://journal.example/rss', titre: 'Journal', categorie: '' }]);
  const [source] = base.aCollecter();
  base.enregistrer(source, { url: source.url, etag: '"v1"', modifie: null }, []);
  // Simule une base d’avant #872 : colonnes absentes, ETag présent.
  const db = new DatabaseSync(cheminsDonnees(dossier).actualitesBase);
  for (const colonne of ['article_complet', 'flux_complet', 'verifie']) db.exec(`ALTER TABLE flux DROP COLUMN ${colonne}`);
  db.close();
  const relue = ouvrirStockage(dossier, Date.now);
  const [apres] = relue.aCollecter();
  assert.equal(apres.etag, null);
  assert.equal(apres.aControler, 1);
  assert.equal(relue.reglages().sources[0].articleComplet, true);
});
